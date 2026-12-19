package com.tripsplit.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Native trip detail screen. Uses only framework views + org.json.
 *
 * API (see vercel.json rewrites + api/trips/[tripId].ts):
 *  - GET  /api/trips/:tripId  -> {success, trip:{..., members:[], expenses:[], payments:[], activities:[]}}
 *    (sub-resource GETs return 405; this single fetch is the only read)
 *  - POST/PUT /api/trips/:tripId/expenses[/:id]  body {expense:{id,title,amount,category,date,paidBy,participants,splits,splitType,currency,notes,...}}
 *  - DELETE /api/trips/:tripId/expenses/:id      (soft delete)
 *  - POST/PUT /api/trips/:tripId/payments[/:id]  body {payment:{id,from,to,amount,status,method,note,...}}
 *    (only creditor/admin may confirm)
 *  - POST/PUT /api/trips/:tripId/members[/:id]   body {member:{id,name,role,status,email,phone,userId,...}}
 *  - DELETE /api/trips/:tripId/members/:id       (admin only)
 *  - POST /api/trips/invite/join                 body {inviteCode}
 *
 * Auth is cookie-based (Net.java). No "acting as" / identity switching: the
 * signed-in user always acts as their own account; server enforces ownership.
 */
public class TripActivity extends Activity {

    // Allowed role strings from api/trips/[tripId].ts validateMemberPayload.
    private static final String[] ROLES = new String[]{
            "admin", "member", "participant", "editor", "viewer"
    };
    // Payment statuses accepted by API (lowercased server-side).
    private static final String[] PAYMENT_STATUSES = new String[]{
            "pending", "confirmed", "completed", "settled", "cancelled"
    };
    // Split types accepted by API.
    private static final String[] SPLIT_TYPES = new String[]{
            "equal", "exact", "percentage", "shares"
    };

    /** Marker thrown from background work when the session cookie is no longer valid. */
    private static final String UNAUTHORIZED = "__unauthorized__";

    private Net net;
    private String tripId;
    private String tripName = "Trip";

    private TextView titleView;
    private TextView subtitleView;
    private LinearLayout contentHost;
    private Button tabBalances;
    private Button tabMembers;
    private Button tabExpenses;

    private int activeTab = 0; // 0 balances, 1 members, 2 expenses

    // Last fetched trip payload (kept in memory; no sub-resource GETs exist).
    private JSONObject tripObj;
    private JSONArray members = new JSONArray();
    private JSONArray expenses = new JSONArray();
    private JSONArray payments = new JSONArray();
    private int pendingExpenseSaves = 0;

    @Override
    protected void onResume() {
        super.onResume();
        // App lock: MainActivity sits below this screen and owns the lock
        // overlay, so hand control back to it when the idle timeout expired.
        if (AppLock.needsUnlock(this)) {
            finish();
        }
    }

    /** Session expired or revoked: drop local session and return to sign-in. */
    private void handleUnauthorized() {
        new Net(this).clearSession();
        Session.clear(this);
        UI.toast(this, "Session expired. Please sign in again.");
        startActivity(new Intent(this, LoginActivity.class));
        finish();
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        net = new Net(this);

        tripId = getIntent() == null ? null : getIntent().getStringExtra("tripId");
        String nameExtra = getIntent() == null ? null : getIntent().getStringExtra("tripName");
        if (nameExtra != null && nameExtra.trim().length() > 0) tripName = nameExtra.trim();
        if (tripId == null || tripId.trim().isEmpty()) {
            UI.toast(this, "Missing trip id");
            finish();
            return;
        }

        LinearLayout root = UI.column(this);
        root.setBackgroundColor(UI.BG);
        int pad = UI.dp(this, 16);
        root.setPadding(pad, pad, pad, pad);

        // Header row: back + title + refresh.
        LinearLayout header = UI.row(this);
        Button back = UI.secondaryButton(this, "Back");
        back.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { finish(); }
        });
        header.addView(back, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        LinearLayout titleCol = UI.column(this);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        titleLp.leftMargin = UI.dp(this, 12);
        titleLp.rightMargin = UI.dp(this, 12);
        titleView = UI.heading(this, tripName);
        subtitleView = UI.label(this, "Loading trip...");
        titleCol.addView(titleView);
        titleCol.addView(subtitleView);
        header.addView(titleCol, titleLp);

        Button refresh = UI.secondaryButton(this, "Refresh");
        refresh.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { loadTrip(); }
        });
        header.addView(refresh, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        root.addView(header);

        root.addView(UI.gap(this, 12));

        // Tabs.
        LinearLayout tabs = UI.row(this);
        tabBalances = UI.secondaryButton(this, "Balances");
        tabMembers = UI.secondaryButton(this, "Members");
        tabExpenses = UI.secondaryButton(this, "Expenses");
        LinearLayout.LayoutParams tabLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        tabLp.rightMargin = UI.dp(this, 6);
        LinearLayout.LayoutParams tabLpLast = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        tabs.addView(tabBalances, tabLp);
        tabs.addView(tabMembers, tabLp);
        tabs.addView(tabExpenses, tabLpLast);
        root.addView(tabs);

        tabBalances.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { setTab(0); }
        });
        tabMembers.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { setTab(1); }
        });
        tabExpenses.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { setTab(2); }
        });

        root.addView(UI.gap(this, 12));

        // Scrollable content.
        contentHost = UI.column(this);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(contentHost, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        root.addView(scroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.MATCH_PARENT));

        setContentView(root);
        styleTabs();
        renderLoading("Loading trip...");
        loadTrip();
    }

    // ------------------------------------------------------------------ lifecycle/load

    private void styleTabs() {
        styleTabButton(tabBalances, activeTab == 0);
        styleTabButton(tabMembers, activeTab == 1);
        styleTabButton(tabExpenses, activeTab == 2);
    }

    private void styleTabButton(Button b, boolean active) {
        // Use text prefix as a simple selected indicator; keeps framework-only styling.
        String label = b.getText().toString();
        if (label.startsWith("[") && label.endsWith("]")) label = label.substring(1, label.length() - 1);
        b.setText(active ? "[" + label + "]" : label);
        b.setTextColor(active ? 0xFFFFFFFF : UI.ACCENT);
    }

    private void setTab(int tab) {
        activeTab = tab;
        styleTabs();
        renderActiveTab();
    }

    private void renderLoading(String msg) {
        contentHost.removeAllViews();
        contentHost.addView(UI.label(this, msg));
    }

    private void loadTrip() {
        loadTrip(true);
    }

    private void updateTripSummary() {
        subtitleView.setText(members.length() + " members · " + expenses.length() + " expenses · " + currency());
    }

    private void loadTrip(final boolean showLoading) {
        if (showLoading) {
            subtitleView.setText("Loading...");
            renderLoading("Loading trip...");
        }
        Task.run(new Task.Work<JSONObject>() {
            @Override public JSONObject run() throws Exception {
                Net.Response res = net.get("/api/trips/" + encode(tripId));
                if (res.status == 401) throw new RuntimeException(UNAUTHORIZED);
                if (!res.ok()) throw new RuntimeException(res.message());
                JSONObject body = res.json();
                if (!body.optBoolean("success", false)) {
                    throw new RuntimeException(body.optString("error", res.message()));
                }
                JSONObject trip = body.optJSONObject("trip");
                if (trip == null) throw new RuntimeException("Trip payload missing");
                return trip;
            }
        }, new Task.Done<JSONObject>() {
            @Override public void onResult(JSONObject trip) {
                tripObj = trip;
                members = trip.optJSONArray("members");
                if (members == null) members = new JSONArray();
                expenses = trip.optJSONArray("expenses");
                if (expenses == null) expenses = new JSONArray();
                payments = trip.optJSONArray("payments");
                if (payments == null) payments = new JSONArray();
                tripName = firstNonEmpty(trip.optString("title", null), trip.optString("name", null), tripName);
                titleView.setText(tripName);
                updateTripSummary();
                renderActiveTab();
            }
            @Override public void onError(String message) {
                if (UNAUTHORIZED.equals(message)) { handleUnauthorized(); return; }
                if (!showLoading) {
                    // Background refresh after an optimistic save: keep the
                    // current screen instead of wiping it with an error page.
                    return;
                }
                subtitleView.setText("Could not load trip");
                contentHost.removeAllViews();
                contentHost.addView(UI.label(TripActivity.this, "Error: " + message));
                Button retry = UI.button(TripActivity.this, "Retry");
                retry.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { loadTrip(); }
                });
                contentHost.addView(UI.gap(TripActivity.this, 8));
                contentHost.addView(retry);
            }
        });
    }

    private void renderActiveTab() {
        if (tripObj == null) {
            renderLoading("Loading trip...");
            return;
        }
        switch (activeTab) {
            case 1: renderMembers(); break;
            case 2: renderExpenses(); break;
            case 0:
            default: renderBalances(); break;
        }
    }

    private String currency() {
        return tripObj == null ? "INR" : tripObj.optString("currency", "INR");
    }

    // ------------------------------------------------------------------ balances tab

    private void renderBalances() {
        contentHost.removeAllViews();
        contentHost.addView(UI.subheading(this, "Balances"));
        contentHost.addView(UI.label(this, "Net balance per member (positive = owed to them)."));
        contentHost.addView(UI.gap(this, 8));

        if (members.length() == 0) {
            contentHost.addView(emptyCard("No members yet. Add members to track balances."));
        } else {
            // Use Balances.java (faithful port of src/utils/calculations.ts).
            Map<String, Long> nets = Balances.netCents(tripObj);
            // Render each member row.
            for (int i = 0; i < members.length(); i++) {
                JSONObject m = members.optJSONObject(i);
                if (m == null) continue;
                String id = m.optString("id", "");
                String name = m.optString("name", "Member");
                Long net = nets.get(id);
                if (net == null) {
                    // try userId alias
                    String uid = m.optString("userId", m.optString("user_id", ""));
                    net = nets.get(uid);
                }
                if (net == null) net = 0L;
                LinearLayout card = UI.card(this);
                LinearLayout row = UI.row(this);
                LinearLayout.LayoutParams avatarLp = new LinearLayout.LayoutParams(
                        UI.dp(this, 36), UI.dp(this, 36));
                avatarLp.rightMargin = UI.dp(this, 10);
                row.addView(UI.avatar(this, name, memberAvatarColor(m), memberAvatarUrl(m), 36), avatarLp);
                TextView nameTv = UI.text(this, name, 15, UI.TEXT);
                LinearLayout.LayoutParams nameLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
                row.addView(nameTv, nameLp);
                String amt = Balances.money(Math.abs(net.longValue()), currency());
                String label;
                int color;
                if (net.longValue() > 1) { label = "gets " + amt; color = UI.ACCENT; }
                else if (net.longValue() < -1) { label = "owes " + amt; color = UI.DANGER; }
                else { label = "settled"; color = UI.MUTED; }
                TextView amtTv = UI.text(this, label, 14, color);
                row.addView(amtTv);
                card.addView(row);
                // role/status small line
                String role = m.optString("role", "member");
                String status = m.optString("status", "");
                String meta = "Role: " + role + (status.isEmpty() ? "" : " · " + status);
                card.addView(UI.label(this, meta));
                contentHost.addView(card);
            }

            // Suggested settlements (simplified debts) with a settle action.
            contentHost.addView(UI.gap(this, 8));
            contentHost.addView(UI.subheading(this, "Suggested settlements"));
            List<Balances.Txn> txns = Balances.simplify(nets, members);
            if (txns.isEmpty()) {
                contentHost.addView(emptyCard("Everyone is settled up."));
            } else {
                for (int t = 0; t < txns.size(); t++) {
                    final Balances.Txn txn = txns.get(t);
                    LinearLayout card = UI.card(this);
                    String fromName = Balances.memberName(members, txn.from);
                    String toName = Balances.memberName(members, txn.to);
                    card.addView(UI.text(this, fromName + " -> " + toName, 15, UI.TEXT));
                    card.addView(UI.label(this, Balances.money(txn.amountCents, currency())));
                    contentHost.addView(UI.gap(this, 4));
                    Button settle = UI.button(this, "Record payment");
                    settle.setOnClickListener(new View.OnClickListener() {
                        @Override public void onClick(View v) { showSettleDialog(txn); }
                    });
                    card.addView(settle);
                    contentHost.addView(card);
                }
            }
        }

        contentHost.addView(UI.gap(this, 8));
        Button manual = UI.secondaryButton(this, "Record a manual payment");
        manual.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { showSettleDialog(null); }
        });
        contentHost.addView(manual);
    }

    private void showSettleDialog(final Balances.Txn prefill) {
        if (members.length() < 2) {
            UI.toast(this, "Need at least 2 members to record a payment");
            return;
        }
        final List<String> ids = memberIds();
        final String[] names = memberNames(ids);

        LinearLayout form = UI.column(this);
        int pad = UI.dp(this, 16);
        form.setPadding(pad, pad / 2, pad, 0);

        form.addView(UI.label(this, "From (payer)"));
        final Spinner fromSpin = spinner(form, names, indexOfId(ids, prefill == null ? null : prefill.from));
        form.addView(UI.gap(this, 8));
        form.addView(UI.label(this, "To (receiver)"));
        int toDefault = indexOfId(ids, prefill == null ? null : prefill.to);
        if (toDefault == 0 && ids.size() > 1) toDefault = 1;
        final Spinner toSpin = spinner(form, names, toDefault);
        form.addView(UI.gap(this, 8));
        form.addView(UI.label(this, "Amount"));
        final EditText amountInput = UI.input(this, "0.00", false, false);
        amountInput.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        if (prefill != null) amountInput.setText(String.format(Locale.US, "%.2f", prefill.amountCents / 100.0));
        form.addView(amountInput);
        form.addView(UI.gap(this, 8));
        form.addView(UI.label(this, "Status"));
        final Spinner statusSpin = spinner(form, PAYMENT_STATUSES, 0); // pending by default
        form.addView(UI.gap(this, 8));
        form.addView(UI.label(this, "Method (optional)"));
        final EditText methodInput = UI.input(this, "cash / upi / bank", false, false);
        form.addView(methodInput);
        form.addView(UI.gap(this, 8));
        form.addView(UI.label(this, "Note (optional)"));
        final EditText noteInput = UI.input(this, "Note", false, false);
        form.addView(noteInput);

        new AlertDialog.Builder(this)
                .setTitle("Record payment")
                .setView(form)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface dialog, int which) {
                        int fromIdx = fromSpin.getSelectedItemPosition();
                        int toIdx = toSpin.getSelectedItemPosition();
                        if (fromIdx < 0 || toIdx < 0 || fromIdx >= ids.size() || toIdx >= ids.size()) {
                            UI.toast(TripActivity.this, "Select payer and receiver");
                            return;
                        }
                        String from = ids.get(fromIdx);
                        String to = ids.get(toIdx);
                        if (from.equals(to)) {
                            UI.toast(TripActivity.this, "Payer and receiver must differ");
                            return;
                        }
                        double amount = parseDouble(amountInput.getText().toString().trim(), -1);
                        if (amount <= 0) {
                            UI.toast(TripActivity.this, "Enter a valid amount");
                            return;
                        }
                        String status = PAYMENT_STATUSES[Math.max(0, statusSpin.getSelectedItemPosition())];
                        String method = methodInput.getText().toString().trim();
                        String note = noteInput.getText().toString().trim();
                        submitPayment(from, to, amount, status, method, note);
                    }
                })
                .show();
    }

    private void submitPayment(final String from, final String to, final double amount,
                               final String status, final String method, final String note) {
        subtitleView.setText("Saving payment...");
        Task.run(new Task.Work<Void>() {
            @Override public Void run() throws Exception {
                // API expects body.payment.id required. from/to/amount/status/method/note accepted.
                // Only the creditor (receiver) or admin can mark confirmed/completed/settled.
                JSONObject payment = new JSONObject();
                String payId = "pay_" + UUID.randomUUID().toString();
                payment.put("id", payId);
                payment.put("from", from);
                payment.put("to", to);
                payment.put("amount", amount);
                payment.put("status", status);
                if (method.length() > 0) payment.put("method", method);
                if (note.length() > 0) payment.put("note", note);
                JSONObject body = new JSONObject();
                body.put("payment", payment);
                Net.Response res = net.post("/api/trips/" + encode(tripId) + "/payments", body);
                if (!res.ok()) throw new RuntimeException(res.message());
                JSONObject r = res.json();
                if (!r.optBoolean("success", false)) throw new RuntimeException(r.optString("error", res.message()));
                return null;
            }
        }, new Task.Done<Void>() {
            @Override public void onResult(Void value) {
                UI.toast(TripActivity.this, "Payment recorded");
                loadTrip();
            }
            @Override public void onError(String message) {
                subtitleView.setText("Payment failed");
                UI.toast(TripActivity.this, "Payment failed: " + message);
            }
        });
    }

    // ------------------------------------------------------------------ members tab

    private void renderMembers() {
        contentHost.removeAllViews();
        contentHost.addView(UI.subheading(this, "Members"));
        contentHost.addView(UI.label(this, "Signed-in user acts as themselves (no identity switching)."));
        contentHost.addView(UI.gap(this, 8));

        Button add = UI.button(this, "Add member");
        add.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { showAddMemberDialog(); }
        });
        contentHost.addView(add);
        contentHost.addView(UI.gap(this, 10));

        if (members.length() == 0) {
            contentHost.addView(emptyCard("No members yet."));
            return;
        }

        for (int i = 0; i < members.length(); i++) {
            final JSONObject m = members.optJSONObject(i);
            if (m == null) continue;
            final String memberId = m.optString("id", "");
            final String name = m.optString("name", "Member");
            final String role = m.optString("role", "member");
            final String status = m.optString("status", "");
            final String email = m.optString("email", "");
            final String phone = m.optString("phone", "");
            final String userId = m.optString("userId", m.optString("user_id", ""));

            LinearLayout card = UI.card(this);
            LinearLayout headerRow = UI.row(this);
            LinearLayout.LayoutParams memberAvatarLp = new LinearLayout.LayoutParams(
                    UI.dp(this, 44), UI.dp(this, 44));
            memberAvatarLp.rightMargin = UI.dp(this, 12);
            headerRow.addView(
                    UI.avatar(this, name, memberAvatarColor(m), memberAvatarUrl(m), 44),
                    memberAvatarLp);
            TextView memberName = UI.text(this, name, 16, UI.TEXT);
            memberName.setTypeface(null, android.graphics.Typeface.BOLD);
            headerRow.addView(memberName, new LinearLayout.LayoutParams(
                    0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
            card.addView(headerRow);
            card.addView(UI.gap(this, 6));
            card.addView(UI.label(this, "Role: " + role + (status.isEmpty() ? "" : " · " + status)));
            if (!email.isEmpty()) card.addView(UI.label(this, "Email: " + email));
            if (!phone.isEmpty()) card.addView(UI.label(this, "Phone: " + phone));
            if (!userId.isEmpty() && !userId.equals(memberId)) card.addView(UI.label(this, "userId: " + userId));

            contentHost.addView(UI.gap(this, 4));
            LinearLayout actions = UI.row(this);

            Button editRole = UI.secondaryButton(this, "Change role");
            editRole.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { showChangeRoleDialog(m); }
            });
            LinearLayout.LayoutParams aLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
            aLp.rightMargin = UI.dp(this, 6);
            actions.addView(editRole, aLp);

            Button remove = UI.secondaryButton(this, "Remove");
            remove.setTextColor(UI.DANGER);
            remove.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { confirmRemoveMember(memberId, name); }
            });
            LinearLayout.LayoutParams bLp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
            actions.addView(remove, bLp);

            card.addView(UI.gap(this, 8));
            card.addView(actions);
            contentHost.addView(card);
        }
    }

    private void showAddMemberDialog() {
        LinearLayout form = UI.column(this);
        int pad = UI.dp(this, 16);
        form.setPadding(pad, pad / 2, pad, 0);

        form.addView(UI.label(this, "Name"));
        final EditText nameInput = UI.input(this, "Member name", false, false);
        form.addView(nameInput);
        form.addView(UI.gap(this, 8));
        form.addView(UI.label(this, "Role"));
        final Spinner roleSpin = spinner(form, ROLES, indexOfRole("participant"));
        form.addView(UI.gap(this, 8));
        form.addView(UI.label(this, "Email (optional)"));
        final EditText emailInput = UI.input(this, "email@example.com", false, false);
        emailInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        form.addView(emailInput);
        form.addView(UI.gap(this, 8));
        form.addView(UI.label(this, "Phone (optional)"));
        final EditText phoneInput = UI.input(this, "Phone", false, false);
        phoneInput.setInputType(InputType.TYPE_CLASS_PHONE);
        form.addView(phoneInput);

        new AlertDialog.Builder(this)
                .setTitle("Add member")
                .setView(form)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Add", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface dialog, int which) {
                        String name = nameInput.getText().toString().trim();
                        if (name.isEmpty()) { UI.toast(TripActivity.this, "Name is required"); return; }
                        String role = ROLES[Math.max(0, roleSpin.getSelectedItemPosition())];
                        String email = emailInput.getText().toString().trim();
                        String phone = phoneInput.getText().toString().trim();
                        submitMember(null, name, role, email, phone, null, true);
                    }
                })
                .show();
    }

    private void showChangeRoleDialog(final JSONObject member) {
        final String memberId = member.optString("id", "");
        final String name = member.optString("name", "Member");
        final String currentRole = member.optString("role", "member");
        final Spinner roleSpin = new Spinner(this);
        ArrayAdapter<String> adapter = new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, ROLES);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        roleSpin.setAdapter(adapter);
        roleSpin.setSelection(indexOfRole(currentRole));
        LinearLayout wrap = UI.column(this);
        int pad = UI.dp(this, 16);
        wrap.setPadding(pad, pad / 2, pad, 0);
        wrap.addView(UI.label(this, "New role for " + name));
        wrap.addView(roleSpin);

        new AlertDialog.Builder(this)
                .setTitle("Change role")
                .setView(wrap)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface dialog, int which) {
                        String newRole = ROLES[Math.max(0, roleSpin.getSelectedItemPosition())];
                        submitMember(member, name, newRole,
                                member.optString("email", ""), member.optString("phone", ""),
                                member.optString("userId", member.optString("user_id", "")), false);
                    }
                })
                .show();
    }

    private void submitMember(final JSONObject existing, final String name, final String role,
                              final String email, final String phone, final String userId,
                              final boolean isNew) {
        subtitleView.setText("Saving member...");
        Task.run(new Task.Work<Void>() {
            @Override public Void run() throws Exception {
                // POST/PUT /api/trips/:tripId/members[/:id] body.member.id required.
                // Fields: name, role, status, email, phone, userId. Admin required to add/remove/promote.
                JSONObject member = new JSONObject();
                String id = (existing == null) ? ("mem_" + UUID.randomUUID().toString()) : existing.optString("id", "mem_" + UUID.randomUUID().toString());
                member.put("id", id);
                member.put("name", name);
                member.put("role", role);
                member.put("status", existing == null ? "active" : existing.optString("status", "active"));
                if (email != null && email.length() > 0) member.put("email", email);
                if (phone != null && phone.length() > 0) member.put("phone", phone);
                // Preserve userId on edits; on new manual members omit it (server may resolve by email/phone).
                if (!isNew && userId != null && userId.length() > 0) member.put("userId", userId);
                // Preserve avatarColor if present.
                if (existing != null && existing.has("avatarColor")) member.put("avatarColor", existing.optString("avatarColor"));

                JSONObject body = new JSONObject();
                body.put("member", member);
                Net.Response res = net.post("/api/trips/" + encode(tripId) + "/members/" + encode(id), body);
                if (!res.ok()) throw new RuntimeException(res.message());
                JSONObject r = res.json();
                if (!r.optBoolean("success", false)) throw new RuntimeException(r.optString("error", res.message()));
                return null;
            }
        }, new Task.Done<Void>() {
            @Override public void onResult(Void value) {
                UI.toast(TripActivity.this, isNew ? "Member added" : "Member updated");
                loadTrip();
            }
            @Override public void onError(String message) {
                subtitleView.setText("Member save failed");
                UI.toast(TripActivity.this, "Member save failed: " + message);
            }
        });
    }

    private void confirmRemoveMember(final String memberId, String name) {
        if (memberId == null || memberId.trim().isEmpty()) {
            UI.toast(this, "Missing member id");
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Remove member")
                .setMessage("Remove " + name + " from this trip? (Admin only; server enforces.)")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Remove", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface dialog, int which) {
                        doRemoveMember(memberId);
                    }
                })
                .show();
    }

    private void doRemoveMember(final String memberId) {
        subtitleView.setText("Removing member...");
        Task.run(new Task.Work<Void>() {
            @Override public Void run() throws Exception {
                // DELETE /api/trips/:tripId/members/:memberId (admin only)
                Net.Response res = net.delete("/api/trips/" + encode(tripId) + "/members/" + encode(memberId));
                if (!res.ok()) throw new RuntimeException(res.message());
                JSONObject r = res.json();
                if (!r.optBoolean("success", false)) throw new RuntimeException(r.optString("error", res.message()));
                return null;
            }
        }, new Task.Done<Void>() {
            @Override public void onResult(Void value) {
                UI.toast(TripActivity.this, "Member removed");
                loadTrip();
            }
            @Override public void onError(String message) {
                subtitleView.setText("Remove failed");
                UI.toast(TripActivity.this, "Remove failed: " + message);
            }
        });
    }

    // ------------------------------------------------------------------ expenses tab

    private void renderExpenses() {
        contentHost.removeAllViews();
        contentHost.addView(UI.subheading(this, "Expenses"));
        contentHost.addView(UI.label(this, "Amounts in " + currency() + "."));
        contentHost.addView(UI.gap(this, 8));

        Button add = UI.button(this, "Add expense");
        add.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { showAddExpenseDialog(); }
        });
        contentHost.addView(add);
        contentHost.addView(UI.gap(this, 10));

        // Render newest first (API already orders DESC, but be safe).
        List<JSONObject> list = new ArrayList<JSONObject>();
        for (int i = 0; i < expenses.length(); i++) {
            JSONObject e = expenses.optJSONObject(i);
            if (e != null) list.add(e);
        }
        if (list.isEmpty()) {
            contentHost.addView(emptyCard("No expenses yet."));
            return;
        }

        for (int i = 0; i < list.size(); i++) {
            final JSONObject e = list.get(i);
            final String expenseId = e.optString("id", "");
            String title = e.optString("title", "(untitled)");
            double amount = parseDouble(String.valueOf(e.opt("amount")), 0);
            String expCurrency = e.optString("currency", currency());
            String paidBy = e.optString("paidBy", e.optString("paid_by", ""));
            String paidByName = Balances.memberName(members, paidBy);
            String date = e.optString("date", e.optString("created_at", ""));
            String category = e.optString("category", "");
            String splitType = e.optString("splitType", e.optString("split_type", e.optString("method", "equal")));

            LinearLayout card = UI.card(this);
            card.addView(UI.text(this, title, 16, UI.TEXT));
            card.addView(UI.label(this, Balances.money(Math.round(amount * 100), expCurrency) + (category.isEmpty() ? "" : " · " + category)));
            LinearLayout paidRow = UI.row(this);
            JSONObject payer = findMember(paidBy);
            if (payer != null) {
                String payerName = safeString(payer, "name");
                if (payerName.isEmpty()) payerName = paidByName;
                LinearLayout.LayoutParams payerAvatarLp = new LinearLayout.LayoutParams(
                        UI.dp(this, 24), UI.dp(this, 24));
                payerAvatarLp.rightMargin = UI.dp(this, 6);
                paidRow.addView(
                        UI.avatar(this, payerName, memberAvatarColor(payer), memberAvatarUrl(payer), 24),
                        payerAvatarLp);
            }
            paidRow.addView(UI.label(this, "Paid by " + paidByName + (date.isEmpty() ? "" : " · " + shortDate(date))));
            card.addView(paidRow);
            card.addView(UI.label(this, "Split: " + splitType + " · " + summarizeSplit(e)));

            contentHost.addView(UI.gap(this, 4));
            LinearLayout actions = UI.row(this);
            Button del = UI.secondaryButton(this, "Delete");
            del.setTextColor(UI.DANGER);
            del.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { confirmDeleteExpense(expenseId, title); }
            });
            actions.addView(del, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));
            card.addView(UI.gap(this, 8));
            card.addView(actions);
            contentHost.addView(card);
        }
    }

    private String summarizeSplit(JSONObject expense) {
        // Show participant count and any per-person split amounts if present.
        JSONArray participants = expense.optJSONArray("participants");
        JSONObject splits = expense.optJSONObject("splits");
        int count = participants == null ? 0 : participants.length();
        if (count == 0 && splits != null) {
            // count keys via iterator (Android org.json has no keySet())
            Iterator<String> it = splits.keys();
            while (it.hasNext()) { it.next(); count++; }
        }
        if (splits != null && splits.length() > 0) {
            // show up to 3 entries
            StringBuilder sb = new StringBuilder();
            Iterator<String> it = splits.keys();
            int shown = 0;
            while (it.hasNext() && shown < 3) {
                String k = it.next();
                if (shown > 0) sb.append(", ");
                sb.append(Balances.memberName(members, k)).append(": ");
                sb.append(formatAmount(parseDouble(String.valueOf(splits.opt(k)), 0)));
                shown++;
            }
            if (it.hasNext()) sb.append(", …");
            return (count > 0 ? count + " people" : "split") + (sb.length() > 0 ? " (" + sb + ")" : "");
        }
        return count > 0 ? count + " people" : "all/unspecified";
    }

    private void showAddExpenseDialog() {
        if (members.length() == 0) {
            UI.toast(this, "Add a member first");
            return;
        }
        final List<String> ids = memberIds();
        final String[] names = memberNames(ids);

        LinearLayout form = UI.column(this);
        int pad = UI.dp(this, 16);
        form.setPadding(pad, pad / 2, pad, 0);

        form.addView(UI.label(this, "Title"));
        final EditText titleInput = UI.input(this, "e.g. Dinner", false, false);
        form.addView(titleInput);
        form.addView(UI.gap(this, 8));

        form.addView(UI.label(this, "Amount (" + currency() + ")"));
        final EditText amountInput = UI.input(this, "0.00", false, false);
        amountInput.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        form.addView(amountInput);
        form.addView(UI.gap(this, 8));

        form.addView(UI.label(this, "Category (optional)"));
        final EditText categoryInput = UI.input(this, "food / transport / ...", false, false);
        form.addView(categoryInput);
        form.addView(UI.gap(this, 8));

        form.addView(UI.label(this, "Date (YYYY-MM-DD, optional)"));
        final EditText dateInput = UI.input(this, "2026-12-17", false, false);
        form.addView(dateInput);
        form.addView(UI.gap(this, 8));

        form.addView(UI.label(this, "Paid by"));
        final Spinner payerSpin = spinner(form, names, 0);
        form.addView(UI.gap(this, 8));

        form.addView(UI.label(this, "Split type"));
        final Spinner splitSpin = spinner(form, SPLIT_TYPES, 0); // equal
        form.addView(UI.gap(this, 8));

        form.addView(UI.label(this, "Participants (comma-separated names; blank = all members)"));
        final EditText participantsInput = UI.input(this, "Alice, Bob", false, false);
        form.addView(participantsInput);
        form.addView(UI.gap(this, 4));
        form.addView(UI.label(this, "Members: " + join(names)));
        form.addView(UI.gap(this, 8));

        form.addView(UI.label(this, "Notes (optional)"));
        final EditText notesInput = UI.input(this, "Notes", false, false);
        form.addView(notesInput);

        // Put form in a ScrollView so it fits on small screens.
        ScrollView scroll = new ScrollView(this);
        scroll.addView(form);

        new AlertDialog.Builder(this)
                .setTitle("Add expense")
                .setView(scroll)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Save", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface dialog, int which) {
                        String title = titleInput.getText().toString().trim();
                        double amount = parseDouble(amountInput.getText().toString().trim(), -1);
                        if (title.isEmpty()) { UI.toast(TripActivity.this, "Title is required"); return; }
                        if (amount <= 0) { UI.toast(TripActivity.this, "Enter a valid amount"); return; }
                        int payerIdx = payerSpin.getSelectedItemPosition();
                        if (payerIdx < 0 || payerIdx >= ids.size()) { UI.toast(TripActivity.this, "Select payer"); return; }
                        String paidBy = ids.get(payerIdx);
                        String splitType = SPLIT_TYPES[Math.max(0, splitSpin.getSelectedItemPosition())];
                        String category = categoryInput.getText().toString().trim();
                        String date = dateInput.getText().toString().trim();
                        String notes = notesInput.getText().toString().trim();
                        List<String> participantIds = resolveParticipantIds(participantsInput.getText().toString(), ids, names);
                        if (participantIds.isEmpty()) {
                            UI.toast(TripActivity.this, "No matching participants (use member names, comma-separated)");
                            return;
                        }
                        submitExpense(title, amount, category, date, paidBy, splitType, participantIds, notes);
                    }
                })
                .show();
    }

    private void submitExpense(final String title, final double amount, final String category,
                               final String date, final String paidBy, final String splitType,
                               final List<String> participantIds, final String notes) {
        final String expId = "exp_" + UUID.randomUUID().toString();
        final JSONObject expense = new JSONObject();
        try {
            // Fields per API: title, amount, category, date, paidBy, participants, splits,
            // splitType, method, currency, notes.
            expense.put("id", expId);
            expense.put("title", title);
            expense.put("amount", amount);
            if (category.length() > 0) expense.put("category", category);
            if (date.length() > 0) expense.put("date", date);
            expense.put("paidBy", paidBy);
            expense.put("splitType", splitType);
            expense.put("method", splitType); // server accepts method/splitType
            expense.put("currency", currency());
            if (notes.length() > 0) expense.put("notes", notes);

            JSONArray parts = new JSONArray();
            for (int i = 0; i < participantIds.size(); i++) parts.put(participantIds.get(i));
            expense.put("participants", parts);

            // Compute equal splits client-side (exact 2dp) so the API/balances see them.
            // For non-equal types we still send equal splits as a safe default (user can
            // edit on web for complex splits); amount/splitType are preserved.
            JSONObject splits = new JSONObject();
            double base = Math.floor((amount / participantIds.size()) * 100.0) / 100.0;
            double distributed = 0;
            for (int i = 0; i < participantIds.size(); i++) {
                double share = (i == participantIds.size() - 1)
                        ? Math.round((amount - distributed) * 100.0) / 100.0
                        : base;
                distributed += share;
                splits.put(participantIds.get(i), share);
            }
            expense.put("splits", splits);
        } catch (Exception e) {
            UI.toast(this, "Could not prepare expense: " + e.getMessage());
            return;
        }

        // Optimistic save: show the new expense and updated balances immediately,
        // then persist in the background. The dialog is already closed, so saving
        // never blocks the screen on a slow network.
        JSONArray optimistic = new JSONArray();
        optimistic.put(expense);
        for (int i = 0; i < expenses.length(); i++) {
            JSONObject existing = expenses.optJSONObject(i);
            if (existing == null || expId.equals(existing.optString("id", ""))) continue;
            optimistic.put(existing);
        }
        expenses = optimistic;
        pendingExpenseSaves++;
        updateTripSummary();
        renderActiveTab();

        Task.run(new Task.Work<Void>() {
            @Override public Void run() throws Exception {
                // POST /api/trips/:tripId/expenses (body.expense.id required).
                JSONObject body = new JSONObject();
                body.put("expense", expense);
                Net.Response res = net.post("/api/trips/" + encode(tripId) + "/expenses", body);
                if (res.status == 401) throw new RuntimeException(UNAUTHORIZED);
                if (!res.ok()) throw new RuntimeException(res.message());
                JSONObject r = res.json();
                if (!r.optBoolean("success", false)) throw new RuntimeException(r.optString("error", res.message()));
                return null;
            }
        }, new Task.Done<Void>() {
            @Override public void onResult(Void value) {
                pendingExpenseSaves = Math.max(0, pendingExpenseSaves - 1);
                UI.toast(TripActivity.this, "Expense added");
                // Silent refresh (no loading screen) once all in-flight saves finish.
                if (pendingExpenseSaves == 0) loadTrip(false);
            }
            @Override public void onError(String message) {
                pendingExpenseSaves = Math.max(0, pendingExpenseSaves - 1);
                if (UNAUTHORIZED.equals(message)) { handleUnauthorized(); return; }
                // Roll back the optimistic row so the list matches the server.
                JSONArray rolledBack = new JSONArray();
                for (int i = 0; i < expenses.length(); i++) {
                    JSONObject existing = expenses.optJSONObject(i);
                    if (existing == null || expId.equals(existing.optString("id", ""))) continue;
                    rolledBack.put(existing);
                }
                expenses = rolledBack;
                updateTripSummary();
                renderActiveTab();
                UI.toast(TripActivity.this, "Expense save failed: " + message);
            }
        });
    }

    private void confirmDeleteExpense(final String expenseId, String title) {
        if (expenseId == null || expenseId.trim().isEmpty()) {
            UI.toast(this, "Missing expense id");
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Delete expense")
                .setMessage("Delete \"" + title + "\"? (Server soft-deletes; only creator/admin may delete.)")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Delete", new DialogInterface.OnClickListener() {
                    @Override public void onClick(DialogInterface dialog, int which) { doDeleteExpense(expenseId); }
                })
                .show();
    }

    private void doDeleteExpense(final String expenseId) {
        subtitleView.setText("Deleting expense...");
        Task.run(new Task.Work<Void>() {
            @Override public Void run() throws Exception {
                // DELETE /api/trips/:tripId/expenses/:expenseId (soft delete)
                Net.Response res = net.delete("/api/trips/" + encode(tripId) + "/expenses/" + encode(expenseId));
                if (!res.ok()) throw new RuntimeException(res.message());
                JSONObject r = res.json();
                if (!r.optBoolean("success", false)) throw new RuntimeException(r.optString("error", res.message()));
                return null;
            }
        }, new Task.Done<Void>() {
            @Override public void onResult(Void value) {
                UI.toast(TripActivity.this, "Expense deleted");
                loadTrip();
            }
            @Override public void onError(String message) {
                subtitleView.setText("Delete failed");
                UI.toast(TripActivity.this, "Delete failed: " + message);
            }
        });
    }

    // ------------------------------------------------------------------ helpers

    private LinearLayout emptyCard(String message) {
        LinearLayout card = UI.card(this);
        card.addView(UI.label(this, message));
        return card;
    }

    private Spinner spinner(LinearLayout parent, String[] items, int selectedIndex) {
        Spinner sp = new Spinner(this);
        ArrayAdapter<String> adapter = new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, items);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        sp.setAdapter(adapter);
        if (selectedIndex >= 0 && selectedIndex < items.length) sp.setSelection(selectedIndex);
        parent.addView(sp);
        return sp;
    }

    private List<String> memberIds() {
        List<String> ids = new ArrayList<String>();
        for (int i = 0; i < members.length(); i++) {
            JSONObject m = members.optJSONObject(i);
            if (m == null) continue;
            String id = m.optString("id", "");
            if (!id.isEmpty()) ids.add(id);
        }
        return ids;
    }

    private String[] memberNames(List<String> ids) {
        String[] names = new String[ids.size()];
        for (int i = 0; i < ids.size(); i++) {
            names[i] = Balances.memberName(members, ids.get(i));
        }
        return names;
    }

    private int indexOfId(List<String> ids, String id) {
        if (id == null) return -1;
        for (int i = 0; i < ids.size(); i++) {
            if (id.equals(ids.get(i))) return i;
        }
        // try matching by userId
        for (int i = 0; i < members.length(); i++) {
            JSONObject m = members.optJSONObject(i);
            if (m == null) continue;
            String mid = m.optString("id", "");
            String uid = m.optString("userId", m.optString("user_id", ""));
            if (id.equals(uid) && !mid.isEmpty()) {
                return indexOfId(ids, mid);
            }
        }
        return -1;
    }

    private static int indexOfRole(String role) {
        if (role == null) return 0;
        String needle = role.trim().toLowerCase(Locale.US);
        for (int i = 0; i < ROLES.length; i++) {
            if (ROLES[i].equals(needle)) return i;
        }
        return 0;
    }

    private static double parseDouble(String s, double fallback) {
        if (s == null) return fallback;
        try {
            String t = s.trim();
            if (t.isEmpty()) return fallback;
            return Double.parseDouble(t);
        } catch (Exception e) {
            return fallback;
        }
    }

    private static String formatAmount(double amount) {
        if (Math.abs(amount - Math.round(amount)) < 0.005) return String.format(Locale.US, "%.0f", amount);
        return String.format(Locale.US, "%.2f", amount);
    }

    private static String shortDate(String raw) {
        if (raw == null) return "";
        String t = raw.trim();
        if (t.length() >= 10) return t.substring(0, 10);
        return t;
    }

    private static String join(String[] items) {
        if (items == null || items.length == 0) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < items.length; i++) {
            if (i > 0) sb.append(", ");
            sb.append(items[i]);
        }
        return sb.toString();
    }

    /**
     * Resolve comma-separated participant names (case-insensitive) to member ids.
     * Blank input means "all members".
     */
    private List<String> resolveParticipantIds(String input, List<String> ids, String[] names) {
        List<String> out = new ArrayList<String>();
        if (input == null || input.trim().isEmpty()) {
            out.addAll(ids);
            return out;
        }
        String[] parts = input.split(",");
        for (int p = 0; p < parts.length; p++) {
            String needle = parts[p].trim().toLowerCase(Locale.US);
            if (needle.isEmpty()) continue;
            for (int i = 0; i < names.length; i++) {
                if (names[i].toLowerCase(Locale.US).equals(needle) || names[i].toLowerCase(Locale.US).contains(needle)) {
                    String id = ids.get(i);
                    if (!out.contains(id)) out.add(id);
                    break;
                }
            }
        }
        // If nothing matched, fall back to empty (caller will show error) rather than silently adding all.
        return out;
    }

    private static String firstNonEmpty(String... values) {
        if (values == null) return "";
        for (int i = 0; i < values.length; i++) {
            if (values[i] != null && values[i].trim().length() > 0) return values[i].trim();
        }
        return "";
    }

    private static String safeString(JSONObject obj, String key) {
        if (obj == null || obj.isNull(key)) return "";
        String value = obj.optString(key, "");
        return value == null ? "" : value.trim();
    }

    private static String memberAvatarUrl(JSONObject member) {
        return firstNonEmpty(safeString(member, "avatarUrl"), safeString(member, "avatar_url"));
    }

    private static String memberAvatarColor(JSONObject member) {
        return firstNonEmpty(safeString(member, "avatarColor"), safeString(member, "avatar_color"));
    }

    private JSONObject findMember(String idOrName) {
        if (idOrName == null || idOrName.trim().isEmpty()) return null;
        String needle = idOrName.trim();
        for (int i = 0; i < members.length(); i++) {
            JSONObject m = members.optJSONObject(i);
            if (m == null) continue;
            if (needle.equals(safeString(m, "id"))
                    || needle.equals(safeString(m, "userId"))
                    || needle.equals(safeString(m, "user_id"))) {
                return m;
            }
        }
        for (int i = 0; i < members.length(); i++) {
            JSONObject m = members.optJSONObject(i);
            if (m != null && needle.equals(safeString(m, "name"))) return m;
        }
        return null;
    }

    /** URL-encode a path segment (minimal; preserves UUID-safe chars). */
    private static String encode(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
                    || c == '-' || c == '_' || c == '.') {
                sb.append(c);
            } else {
                byte[] bytes;
                try {
                    bytes = String.valueOf(c).getBytes("UTF-8");
                } catch (Exception e) {
                    bytes = new byte[]{(byte) c};
                }
                for (int b = 0; b < bytes.length; b++) {
                    sb.append('%');
                    String hex = Integer.toHexString(bytes[b] & 0xff).toUpperCase(Locale.US);
                    if (hex.length() == 1) sb.append('0');
                    sb.append(hex);
                }
            }
        }
        return sb.toString();
    }
}
