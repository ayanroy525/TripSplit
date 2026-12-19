package com.tripsplit.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;
import java.util.UUID;

/**
 * Native trips home screen (no WebView).
 *
 * <p>API map (from api/user-trips.ts and api/trips/[tripId].ts):
 * <ul>
 *   <li>GET /api/user-trips -> {"success":true,"trips":[...]} (embedded members/expenses/payments/activities). Optional ?limit=&offset=.</li>
 *   <li>POST /api/trips body = trip object. Required: id. Fields: id,title/name,location/destination,startDate/start_date,endDate/end_date,currency,status,ownerId,inviteCode. Response {"success":true,"tripId":"..."}.</li>
 *   <li>POST /api/trips/invite/join body {"inviteCode":"..."} -> {"success":true,"tripId":"...","trip":{...}}.</li>
 *   <li>GET/POST /api/trips/invite/lookup?code=... -> {"success":true,"trip":{"title","name","memberCount"}}.</li>
 * </ul>
 * CSRF header (X-Requested-With) is added centrally by Net.java for non-GET methods.
 * Errors use {"success":false,"error":"..."}; Net.Response.message() extracts it.
 */
public class MainActivity extends Activity {

    private static final int REQ_KEYGUARD_UNLOCK = 9101;
    private static final String SESSION_PREFS = "tripsplit_session";
    private static final String APP_LINK_HOST = "trip-split-tawny-nine.vercel.app";

    private Net net;

    // Root/content/lock layers.
    private FrameLayout root;
    private LinearLayout mainContent;
    private LinearLayout lockOverlay;

    // Tabs.
    private LinearLayout tripsPanel;
    private LinearLayout profilePanel;
    private Button tripsTabBtn;
    private Button profileTabBtn;

    // Trips UI.
    private LinearLayout tripListContainer;
    private TextView statusText;
    private Button refreshBtn;

    // Profile UI.
    private FrameLayout profileAvatarHost;
    private TextView profileNameText;
    private TextView profileEmailText;

    private boolean loadInFlight = false;
    private boolean openSettingsAfterUnlock = false;
    private String pendingDeepLinkTripId;
    private String pendingDeepLinkTripName;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        net = new Net(this);

        // Contract: no session -> LoginActivity.
        if (!net.hasSession()) {
            goToLogin();
            return;
        }

        buildUi();
        setContentView(root);

        handleIntent(getIntent());
        showTripsTab();
        loadTrips();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // singleTop: reuse this activity and handle the new deep link.
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Contract: on resume, require unlock when app lock is enabled and timed out.
        if (AppLock.needsUnlock(this)) {
            showLockOverlay();
        } else {
            hideLockOverlay();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_KEYGUARD_UNLOCK) {
            if (resultCode == RESULT_OK) {
                onUnlocked();
            } else {
                // Keep overlay visible; user can retry or open app lock settings.
                UI.toast(this, "Unlock required to continue");
                showLockOverlay();
            }
        }
    }

    // ---------------------------------------------------------------------
    // UI construction
    // ---------------------------------------------------------------------

    private void buildUi() {
        root = new FrameLayout(this);
        root.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        mainContent = UI.column(this);
        mainContent.setBackgroundColor(UI.BG);
        int pad = UI.dp(this, 16);
        mainContent.setPadding(pad, UI.dp(this, 20), pad, pad);
        mainContent.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        // Header.
        mainContent.addView(UI.heading(this, "TripSplit"));
        TextView tagline = UI.label(this, "Your trips, split fairly.");
        mainContent.addView(tagline);
        mainContent.addView(UI.gap(this, 12));

        // Top nav: Trips | Profile.
        LinearLayout nav = UI.row(this);
        tripsTabBtn = UI.secondaryButton(this, "Trips");
        profileTabBtn = UI.secondaryButton(this, "Profile");
        LinearLayout.LayoutParams navLp = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        navLp.setMarginEnd(UI.dp(this, 8));
        tripsTabBtn.setLayoutParams(navLp);
        profileTabBtn.setLayoutParams(new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        tripsTabBtn.setOnClickListener(v -> showTripsTab());
        profileTabBtn.setOnClickListener(v -> showProfileTab());
        nav.addView(tripsTabBtn);
        nav.addView(profileTabBtn);
        mainContent.addView(nav);
        mainContent.addView(UI.gap(this, 12));

        buildTripsPanel();
        buildProfilePanel();
        mainContent.addView(tripsPanel);
        mainContent.addView(profilePanel);

        root.addView(mainContent);
        buildLockOverlay();
        root.addView(lockOverlay);
    }

    private void buildTripsPanel() {
        tripsPanel = UI.column(this);
        tripsPanel.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.MATCH_PARENT));

        // Actions row: Refresh + Create + Join.
        LinearLayout actions = UI.row(this);
        refreshBtn = UI.secondaryButton(this, "Refresh");
        Button createBtn = UI.button(this, "Create trip");
        Button joinBtn = UI.secondaryButton(this, "Join");

        LinearLayout.LayoutParams a1 = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        a1.setMarginEnd(UI.dp(this, 6));
        LinearLayout.LayoutParams a2 = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        a2.setMarginEnd(UI.dp(this, 6));
        LinearLayout.LayoutParams a3 = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        refreshBtn.setLayoutParams(a1);
        createBtn.setLayoutParams(a2);
        joinBtn.setLayoutParams(a3);

        refreshBtn.setOnClickListener(v -> loadTrips());
        createBtn.setOnClickListener(v -> showCreateTripDialog());
        joinBtn.setOnClickListener(v -> showJoinTripDialog());
        actions.addView(refreshBtn);
        actions.addView(createBtn);
        actions.addView(joinBtn);
        tripsPanel.addView(actions);
        tripsPanel.addView(UI.gap(this, 10));

        statusText = UI.label(this, "");
        statusText.setVisibility(View.GONE);
        tripsPanel.addView(statusText);
        tripsPanel.addView(UI.gap(this, 6));

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        tripListContainer = UI.column(this);
        scroll.addView(tripListContainer);
        tripsPanel.addView(scroll);
    }

    private void buildProfilePanel() {
        profilePanel = UI.column(this);
        profilePanel.setVisibility(View.GONE);

        LinearLayout card = UI.card(this);
        card.addView(UI.subheading(this, "Profile"));
        card.addView(UI.gap(this, 8));
        LinearLayout identity = UI.row(this);
        profileAvatarHost = new FrameLayout(this);
        identity.addView(profileAvatarHost);
        LinearLayout identityText = UI.column(this);
        identityText.addView(UI.label(this, "Signed in as"));
        profileNameText = UI.text(this, "", 16, UI.TEXT);
        profileNameText.setTypeface(null, Typeface.BOLD);
        profileEmailText = UI.text(this, "", 14, UI.MUTED);
        identityText.addView(profileNameText);
        identityText.addView(profileEmailText);
        LinearLayout.LayoutParams identityTextLp = new LinearLayout.LayoutParams(
                0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        identityTextLp.leftMargin = UI.dp(this, 12);
        identity.addView(identityText, identityTextLp);
        card.addView(identity);
        profilePanel.addView(card);

        LinearLayout securityCard = UI.card(this);
        securityCard.addView(UI.subheading(this, "Security"));
        securityCard.addView(UI.gap(this, 6));
        securityCard.addView(UI.label(this, "Use device screen lock to protect TripSplit."));
        securityCard.addView(UI.gap(this, 10));
        Button lockSettingsBtn = UI.secondaryButton(this, "App lock settings");
        lockSettingsBtn.setOnClickListener(v ->
                startActivity(new Intent(MainActivity.this, AppLockActivity.class)));
        securityCard.addView(lockSettingsBtn);
        profilePanel.addView(securityCard);

        Button logoutBtn = UI.button(this, "Log out");
        logoutBtn.setOnClickListener(v -> logout());
        profilePanel.addView(logoutBtn);
    }

    private void buildLockOverlay() {
        lockOverlay = UI.column(this);
        lockOverlay.setBackgroundColor(UI.BG);
        lockOverlay.setGravity(Gravity.CENTER);
        int pad = UI.dp(this, 32);
        lockOverlay.setPadding(pad, pad, pad, pad);
        lockOverlay.setLayoutParams(new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        lockOverlay.setClickable(true); // block touches to content behind

        TextView icon = UI.text(this, "🔒", 40, UI.TEXT);
        icon.setGravity(Gravity.CENTER_HORIZONTAL);
        TextView title = UI.heading(this, "TripSplit is locked");
        title.setGravity(Gravity.CENTER_HORIZONTAL);
        TextView msg = UI.label(this, "Unlock with your device credential to continue.");
        msg.setGravity(Gravity.CENTER_HORIZONTAL);

        Button unlockBtn = UI.button(this, "Unlock");
        unlockBtn.setOnClickListener(v -> requestUnlock());

        Button lockSettingsBtn = UI.secondaryButton(this, "App lock settings");
        // Never open settings straight from the lock screen: that would let
        // anyone disable the lock without knowing the device credential.
        lockSettingsBtn.setOnClickListener(v -> {
            openSettingsAfterUnlock = true;
            requestUnlock();
        });

        lockOverlay.addView(icon);
        lockOverlay.addView(UI.gap(this, 12));
        lockOverlay.addView(title);
        lockOverlay.addView(UI.gap(this, 8));
        lockOverlay.addView(msg);
        lockOverlay.addView(UI.gap(this, 20));
        lockOverlay.addView(unlockBtn);
        lockOverlay.addView(UI.gap(this, 10));
        lockOverlay.addView(lockSettingsBtn);
        lockOverlay.setVisibility(View.GONE);
    }

    private void showLockOverlay() {
        if (lockOverlay != null) lockOverlay.setVisibility(View.VISIBLE);
        if (mainContent != null) mainContent.setVisibility(View.INVISIBLE);
    }

    private void hideLockOverlay() {
        if (lockOverlay != null) lockOverlay.setVisibility(View.GONE);
        if (mainContent != null) mainContent.setVisibility(View.VISIBLE);
    }

    private void onUnlocked() {
        AppLock.markUnlocked(this);
        hideLockOverlay();
        // If an App Link arrived while locked, open it now.
        openPendingDeepLink();
        if (openSettingsAfterUnlock) {
            openSettingsAfterUnlock = false;
            startActivity(new Intent(this, AppLockActivity.class));
        }
    }

    private void requestUnlock() {
        // API < 28: use KeyguardManager confirm-credential intent.
        // API >= 28: use BiometricPrompt (supports device credential via setDeviceCredentialAllowed on 28/29;
        // for simplicity and no-AndroidX constraint we use BiometricPrompt on 28+ with device credential allowed
        // via the builder flag available in framework API 28+).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            requestUnlockBiometric();
        } else {
            requestUnlockKeyguard();
        }
    }

    private void requestUnlockKeyguard() {
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (km == null) {
            onUnlocked();
            return;
        }
        Intent intent = km.createConfirmDeviceCredentialIntent("Unlock TripSplit",
                "Confirm your device credential to continue");
        if (intent == null) {
            // No device credential enrolled; treat as unlocked.
            onUnlocked();
            return;
        }
        startActivityForResult(intent, REQ_KEYGUARD_UNLOCK);
    }

    private void requestUnlockBiometric() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            requestUnlockKeyguard();
            return;
        }
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (km != null && !km.isDeviceSecure()) {
            onUnlocked();
            return;
        }
        try {
            BiometricPrompt.Builder builder = new BiometricPrompt.Builder(this)
                    .setTitle("Unlock TripSplit")
                    .setSubtitle("Confirm your device credential to continue");
            // API 29 added setDeviceCredentialAllowed; API 30 deprecated it in favor of
            // setAllowedAuthenticators but we compile against 36 and run min 24. Use the
            // 29+ method when available; on API 28 fall back to keyguard intent.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                builder.setDeviceCredentialAllowed(true);
            } else {
                // API 28 BiometricPrompt doesn't support device-credential fallback cleanly
                // without a negative button wired to Keyguard; use Keyguard intent instead.
                requestUnlockKeyguard();
                return;
            }
            BiometricPrompt prompt = builder.build();
            CancellationSignal cancel = new CancellationSignal();
            prompt.authenticate(cancel, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    onUnlocked();
                }

                @Override
                public void onAuthenticationError(int errorCode, CharSequence errString) {
                    // User cancelled or hardware issue; keep overlay. They can retry.
                    if (lockOverlay != null) lockOverlay.setVisibility(View.VISIBLE);
                }

                @Override
                public void onAuthenticationFailed() {
                    UI.toast(MainActivity.this, "Not recognized. Try again.");
                }
            });
        } catch (Throwable t) {
            // Any OEM/runtime issue: fall back to keyguard intent.
            requestUnlockKeyguard();
        }
    }

    // ---------------------------------------------------------------------
    // Navigation / tabs
    // ---------------------------------------------------------------------

    private void showTripsTab() {
        tripsPanel.setVisibility(View.VISIBLE);
        profilePanel.setVisibility(View.GONE);
        styleTabButton(tripsTabBtn, true);
        styleTabButton(profileTabBtn, false);
    }

    private void showProfileTab() {
        bindProfile();
        tripsPanel.setVisibility(View.GONE);
        profilePanel.setVisibility(View.VISIBLE);
        styleTabButton(tripsTabBtn, false);
        styleTabButton(profileTabBtn, true);
    }

    private void styleTabButton(Button btn, boolean active) {
        // Keep using the existing UI button styles: primary for active, secondary for inactive.
        btn.setTextColor(active ? 0xFFFFFFFF : UI.ACCENT);
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setColor(active ? UI.ACCENT : UI.SURFACE_2);
        bg.setCornerRadius(UI.dp(this, 10));
        btn.setBackground(bg);
    }

    private void bindProfile() {
        // Defensive: Session.java may be created by another agent. Read SharedPreferences directly.
        SharedPreferences sp = getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE);
        String name = sp.getString("name", "");
        String email = sp.getString("email", "");
        String avatarUrl = sp.getString("avatarUrl", "");
        if (avatarUrl == null || avatarUrl.trim().isEmpty()) {
            avatarUrl = sp.getString("avatar_url", "");
        }
        String avatarColor = sp.getString("avatarColor", "");
        if (avatarColor == null || avatarColor.trim().isEmpty()) {
            avatarColor = sp.getString("avatar_color", "");
        }
        if (name == null || name.trim().isEmpty()) name = "Traveler";
        if (email == null || email.trim().isEmpty()) email = "Not available";
        profileNameText.setText(name);
        profileEmailText.setText(email);
        if (profileAvatarHost != null) {
            profileAvatarHost.removeAllViews();
            profileAvatarHost.addView(UI.avatar(this, name, avatarColor, avatarUrl, 56));
        }
    }

    private void goToLogin() {
        Intent i = new Intent(this, LoginActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(i);
        finish();
    }

    private void logout() {
        // Best-effort server-side revocation (bumps tokenVersion and expires the
        // cookie) before dropping the local copy, so a stolen cookie dies too.
        Task.run(() -> {
            try {
                net.post("/api/auth/logout", new JSONObject());
            } catch (Exception ignored) {
                // Offline logout still clears the local session below.
            }
            return null;
        }, new Task.Done<Object>() {
            @Override
            public void onResult(Object value) {
                finishLogout();
            }

            @Override
            public void onError(String message) {
                finishLogout();
            }
        });
    }

    private void finishLogout() {
        net.clearSession();
        // Also clear cached session identity defensively.
        try {
            getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        } catch (Throwable ignored) {
        }
        UI.toast(this, "Logged out");
        goToLogin();
    }

    // ---------------------------------------------------------------------
    // Deep links (App Links)
    // ---------------------------------------------------------------------

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        if (!Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri uri = intent.getData();
        if (uri == null) return;
        String host = uri.getHost();
        if (host == null || !APP_LINK_HOST.equalsIgnoreCase(host)) {
            // Not our link; just show list.
            return;
        }

        // Accept trip id from query param `tripId` or from a path segment like /trips/<id> or /trip/<id>.
        String tripId = uri.getQueryParameter("tripId");
        String tripName = uri.getQueryParameter("tripName");
        if (tripId == null || tripId.trim().isEmpty()) {
            tripId = extractTripIdFromPath(uri);
        }
        if (tripId != null) tripId = tripId.trim();
        if (tripId != null && tripId.isEmpty()) tripId = null;

        if (tripId != null) {
            // If we are locked, defer opening until after unlock.
            pendingDeepLinkTripId = tripId;
            pendingDeepLinkTripName = (tripName == null || tripName.trim().isEmpty()) ? "Trip" : tripName.trim();
            if (!AppLock.needsUnlock(this)) {
                openPendingDeepLink();
            }
        }
        // Otherwise fall through to the list (default).
    }

    private String extractTripIdFromPath(Uri uri) {
        // Look for /trips/<id> or /trip/<id> or a last path segment that looks like an id.
        try {
            java.util.List<String> segments = uri.getPathSegments();
            if (segments == null || segments.isEmpty()) return null;
            for (int i = 0; i < segments.size(); i++) {
                String seg = segments.get(i);
                if ("trips".equalsIgnoreCase(seg) || "trip".equalsIgnoreCase(seg)) {
                    if (i + 1 < segments.size()) {
                        String candidate = segments.get(i + 1);
                        if (candidate != null && !candidate.isEmpty()
                                && !"invite-lookup".equals(candidate)
                                && !"invite-join".equals(candidate)
                                && !"link-members".equals(candidate)) {
                            return candidate;
                        }
                    }
                }
            }
            // Fallback: if there's exactly one segment and it's not a known root, treat as trip id.
            if (segments.size() == 1) {
                String only = segments.get(0);
                if (only != null && !only.isEmpty() && !"api".equalsIgnoreCase(only)) {
                    return only;
                }
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private void openPendingDeepLink() {
        if (pendingDeepLinkTripId == null) return;
        String tripId = pendingDeepLinkTripId;
        String tripName = pendingDeepLinkTripName == null ? "Trip" : pendingDeepLinkTripName;
        pendingDeepLinkTripId = null;
        pendingDeepLinkTripName = null;
        openTrip(tripId, tripName);
    }

    // ---------------------------------------------------------------------
    // Data loading
    // ---------------------------------------------------------------------

    private void loadTrips() {
        if (loadInFlight) return;
        loadInFlight = true;
        setStatus("Loading trips...", false);
        refreshBtn.setEnabled(false);

        Task.run(() -> {
            Net.Response res = net.get("/api/user-trips");
            if (res.status == 401) {
                return new Result(res, null, true);
            }
            if (!res.ok()) {
                return new Result(res, null, false);
            }
            JSONObject body = res.json();
            if (!body.optBoolean("success", false)) {
                return new Result(res, null, false);
            }
            JSONArray trips = body.optJSONArray("trips");
            if (trips == null) trips = new JSONArray();
            return new Result(res, trips, false);
        }, new Task.Done<Result>() {
            @Override
            public void onResult(Result value) {
                loadInFlight = false;
                refreshBtn.setEnabled(true);
                if (value == null) {
                    setStatus("Failed to load trips.", true);
                    return;
                }
                if (value.unauthorized) {
                    handleUnauthorized();
                    return;
                }
                if (!value.response.ok() || value.trips == null) {
                    String msg = value.response != null ? value.response.message() : "Failed to load trips";
                    setStatus(msg, true);
                    UI.toast(MainActivity.this, msg);
                    renderTrips(new JSONArray());
                    return;
                }
                setStatus("", false);
                renderTrips(value.trips);
                // If a deep link arrived while locked/loading, open it now.
                if (!AppLock.needsUnlock(MainActivity.this)) {
                    openPendingDeepLink();
                }
            }

            @Override
            public void onError(String message) {
                loadInFlight = false;
                refreshBtn.setEnabled(true);
                setStatus(message == null ? "Failed to load trips" : message, true);
                UI.toast(MainActivity.this, message);
            }
        });
    }

    private void setStatus(String message, boolean isError) {
        if (message == null || message.trim().isEmpty()) {
            statusText.setVisibility(View.GONE);
            return;
        }
        statusText.setText(message);
        statusText.setTextColor(isError ? UI.DANGER : UI.MUTED);
        statusText.setVisibility(View.VISIBLE);
    }

    private void handleUnauthorized() {
        net.clearSession();
        try {
            getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE).edit().clear().apply();
        } catch (Throwable ignored) {
        }
        UI.toast(this, "Session expired. Please log in again.");
        goToLogin();
    }

    private static final class Result {
        final Net.Response response;
        final JSONArray trips;
        final boolean unauthorized;
        Result(Net.Response response, JSONArray trips, boolean unauthorized) {
            this.response = response;
            this.trips = trips;
            this.unauthorized = unauthorized;
        }
    }

    // ---------------------------------------------------------------------
    // Trip list rendering
    // ---------------------------------------------------------------------

    private void renderTrips(JSONArray trips) {
        tripListContainer.removeAllViews();
        if (trips == null || trips.length() == 0) {
            LinearLayout empty = UI.card(this);
            empty.addView(UI.subheading(this, "No trips yet"));
            empty.addView(UI.gap(this, 6));
            TextView hint = UI.label(this, "Create a trip or join one with an invite code.");
            empty.addView(hint);
            tripListContainer.addView(empty);
            return;
        }

        for (int i = 0; i < trips.length(); i++) {
            JSONObject trip = trips.optJSONObject(i);
            if (trip == null) continue;
            tripListContainer.addView(buildTripCard(trip));
        }
    }

    private View buildTripCard(final JSONObject trip) {
        final String tripId = optStringAny(trip, "", "id", "tripId", "trip_id");
        final String title = optStringAny(trip, "Untitled trip", "title", "name");
        final String location = optStringAny(trip, "", "location", "destination");
        final String start = optStringAny(trip, "", "startDate", "start_date");
        final String end = optStringAny(trip, "", "endDate", "end_date");
        final String currency = optStringAny(trip, "INR", "currency");
        final String status = optStringAny(trip, "ACTIVE", "status");

        JSONArray members = trip.optJSONArray("members");
        JSONArray expenses = trip.optJSONArray("expenses");
        JSONArray payments = trip.optJSONArray("payments");
        int memberCount = members != null ? members.length() : 0;
        int expenseCount = expenses != null ? expenses.length() : 0;

        LinearLayout card = UI.card(this);

        // Title + status.
        LinearLayout top = UI.row(this);
        TextView titleView = UI.subheading(this, title);
        titleView.setLayoutParams(new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        top.addView(titleView);
        TextView statusPill = UI.text(this, status.toUpperCase(Locale.US), 11, UI.ACCENT);
        statusPill.setTypeface(null, Typeface.BOLD);
        top.addView(statusPill);
        card.addView(top);

        if (!location.isEmpty()) {
            card.addView(UI.gap(this, 4));
            card.addView(UI.label(this, location));
        }

        String dateRange = formatDateRange(start, end);
        if (!dateRange.isEmpty()) {
            card.addView(UI.gap(this, 4));
            card.addView(UI.label(this, dateRange));
        }

        card.addView(UI.gap(this, 8));
        String meta = memberCount + " member" + (memberCount == 1 ? "" : "s")
                + " • " + expenseCount + " expense" + (expenseCount == 1 ? "" : "s");
        card.addView(UI.text(this, meta, 13, UI.MUTED));

        // Compact balance summary (best-effort from embedded data).
        String balanceSummary = buildBalanceSummary(members, expenses, payments, currency);
        if (balanceSummary != null && !balanceSummary.isEmpty()) {
            card.addView(UI.gap(this, 6));
            TextView bal = UI.text(this, balanceSummary, 13, UI.TEXT);
            card.addView(bal);
        }

        card.addView(UI.gap(this, 10));
        Button openBtn = UI.button(this, "Open");
        openBtn.setOnClickListener(v -> openTrip(tripId, title));
        card.addView(openBtn);

        // Make whole card tappable too.
        card.setOnClickListener(v -> openTrip(tripId, title));
        return card;
    }

    private void openTrip(String tripId, String tripName) {
        if (tripId == null || tripId.trim().isEmpty()) {
            UI.toast(this, "Missing trip id");
            return;
        }
        // Contract: launch TripActivity with extras tripId/tripName.
        Intent i = new Intent(this, TripActivity.class);
        i.putExtra("tripId", tripId);
        i.putExtra("tripName", tripName == null ? "Trip" : tripName);
        startActivity(i);
    }

    private static String formatDateRange(String start, String end) {
        String s = safeDate(start);
        String e = safeDate(end);
        if (s.isEmpty() && e.isEmpty()) return "";
        if (s.isEmpty()) return "Until " + e;
        if (e.isEmpty() || s.equals(e)) return s;
        return s + " - " + e;
    }

    private static String safeDate(String raw) {
        if (raw == null) return "";
        String t = raw.trim();
        if (t.isEmpty() || "null".equalsIgnoreCase(t)) return "";
        // API stores ISO dates; show the date portion for compactness.
        if (t.length() >= 10 && t.charAt(4) == '-' && t.charAt(7) == '-') {
            return t.substring(0, 10);
        }
        return t;
    }

    /**
     * Best-effort compact balance summary from embedded trip payload.
     * Uses net per member (paid + received - share - sent) to report who is owed / owes most.
     * This is intentionally conservative: if payload is incomplete, we return empty.
     */
    private String buildBalanceSummary(JSONArray members, JSONArray expenses, JSONArray payments, String currency) {
        try {
            if (members == null || members.length() == 0) return "";

            // Map member id -> name and balance.
            java.util.LinkedHashMap<String, Double> balance = new java.util.LinkedHashMap<String, Double>();
            java.util.LinkedHashMap<String, String> names = new java.util.LinkedHashMap<String, String>();
            for (int i = 0; i < members.length(); i++) {
                JSONObject m = members.optJSONObject(i);
                if (m == null) continue;
                String id = optStringAny(m, "", "id", "user_id", "userId");
                if (id.isEmpty()) continue;
                String name = optStringAny(m, "Member", "name", "displayName");
                names.put(id, name);
                balance.put(id, 0.0);
            }
            if (balance.isEmpty()) return "";

            // Expenses: credit payer, debit participants.
            if (expenses != null) {
                for (int i = 0; i < expenses.length(); i++) {
                    JSONObject e = expenses.optJSONObject(i);
                    if (e == null) continue;
                    if (e.optBoolean("deleted", false)) continue;
                    double amount = optDoubleAny(e, 0.0, "amount");
                    if (amount <= 0) continue;
                    String payer = optStringAny(e, "", "paidBy", "paid_by");
                    if (!payer.isEmpty() && balance.containsKey(payer)) {
                        balance.put(payer, balance.get(payer) + amount);
                    }

                    // Determine participants.
                    java.util.ArrayList<String> participants = new java.util.ArrayList<String>();
                    JSONArray pArr = e.optJSONArray("participants");
                    if (pArr != null && pArr.length() > 0) {
                        for (int j = 0; j < pArr.length(); j++) {
                            String pid = pArr.optString(j, "").trim();
                            if (!pid.isEmpty() && balance.containsKey(pid)) participants.add(pid);
                        }
                    }
                    if (participants.isEmpty()) {
                        // Fallback: all known members.
                        java.util.Iterator<String> bit = balance.keySet().iterator();
                        while (bit.hasNext()) participants.add(bit.next());
                    }
                    if (participants.isEmpty()) continue;

                    // Splits: respect explicit splits map when present (equal/unequal/percentage stored as amounts).
                    JSONObject splits = e.optJSONObject("splits");
                    if (splits != null && splits.length() > 0) {
                        boolean any = false;
                        java.util.Iterator<String> it = splits.keys();
                        while (it.hasNext()) {
                            String pid = it.next();
                            if (pid == null) continue;
                            if (!balance.containsKey(pid)) continue;
                            double share = splits.optDouble(pid, 0.0);
                            if (share != 0.0) {
                                balance.put(pid, balance.get(pid) - share);
                                any = true;
                            }
                        }
                        if (any) continue;
                        // If splits object existed but yielded nothing usable, fall back to equal.
                    }

                    double share = amount / participants.size();
                    for (int j = 0; j < participants.size(); j++) {
                        String pid = participants.get(j);
                        balance.put(pid, balance.get(pid) - share);
                    }
                }
            }

            // Payments: from pays to (confirmed/settled count as settled money).
            if (payments != null) {
                for (int i = 0; i < payments.length(); i++) {
                    JSONObject p = payments.optJSONObject(i);
                    if (p == null) continue;
                    String st = optStringAny(p, "", "status").toLowerCase(Locale.US);
                    // Count payments that are confirmed/completed/settled; ignore pending/cancelled.
                    if (!(st.equals("confirmed") || st.equals("completed") || st.equals("settled") || st.equals("paid"))) {
                        continue;
                    }
                    double amount = optDoubleAny(p, 0.0, "amount");
                    if (amount <= 0) continue;
                    String from = optStringAny(p, "", "from", "from_member_id", "fromMemberId", "fromUserId");
                    String to = optStringAny(p, "", "to", "to_member_id", "toMemberId", "toUserId");
                    if (!from.isEmpty() && balance.containsKey(from)) {
                        balance.put(from, balance.get(from) + amount);
                    }
                    if (!to.isEmpty() && balance.containsKey(to)) {
                        balance.put(to, balance.get(to) - amount);
                    }
                }
            }

            // Summarize: max owed and max owes.
            String owedName = null; double owedAmt = 0.0;
            String owesName = null; double owesAmt = 0.0;
            double totalOutstanding = 0.0;
            for (java.util.Map.Entry<String, Double> entry : balance.entrySet()) {
                double v = entry.getValue();
                if (v > 0.01) {
                    totalOutstanding += v;
                    if (v > owedAmt) { owedAmt = v; owedName = names.get(entry.getKey()); }
                } else if (v < -0.01) {
                    double abs = -v;
                    if (abs > owesAmt) { owesAmt = abs; owesName = names.get(entry.getKey()); }
                }
            }

            if (totalOutstanding <= 0.01) {
                return "All settled up";
            }
            String cur = (currency == null || currency.trim().isEmpty()) ? "" : (currency.trim().toUpperCase(Locale.US) + " ");
            StringBuilder sb = new StringBuilder();
            if (owedName != null) {
                sb.append(shortName(owedName)).append(" gets ").append(cur).append(formatAmount(owedAmt));
            }
            if (owesName != null) {
                if (sb.length() > 0) sb.append(" • ");
                sb.append(shortName(owesName)).append(" owes ").append(cur).append(formatAmount(owesAmt));
            }
            return sb.length() == 0 ? "" : sb.toString();
        } catch (Throwable t) {
            // Never crash rendering because of unexpected payload shape.
            return "";
        }
    }

    private static String shortName(String name) {
        if (name == null) return "Member";
        String t = name.trim();
        if (t.isEmpty()) return "Member";
        int space = t.indexOf(' ');
        return space > 0 ? t.substring(0, space) : t;
    }

    private static String formatAmount(double v) {
        if (Math.abs(v - Math.round(v)) < 0.01) return String.valueOf(Math.round(v));
        return String.format(Locale.US, "%.2f", v);
    }

    // ---------------------------------------------------------------------
    // Create trip
    // ---------------------------------------------------------------------

    private void showCreateTripDialog() {
        final Context ctx = this;
        LinearLayout form = UI.column(ctx);
        int pad = UI.dp(ctx, 16);
        form.setPadding(pad, UI.dp(ctx, 8), pad, 0);

        final EditText nameInput = UI.input(ctx, "Trip name (required)", false, false);
        final EditText locationInput = UI.input(ctx, "Location (optional)", false, false);
        final EditText startInput = UI.input(ctx, "Start date YYYY-MM-DD (optional)", false, false);
        startInput.setInputType(InputType.TYPE_CLASS_DATETIME | InputType.TYPE_CLASS_TEXT);
        final EditText endInput = UI.input(ctx, "End date YYYY-MM-DD (optional)", false, false);
        endInput.setInputType(InputType.TYPE_CLASS_DATETIME | InputType.TYPE_CLASS_TEXT);
        final EditText currencyInput = UI.input(ctx, "Currency (e.g. INR)", false, false);
        currencyInput.setText("INR");

        form.addView(UI.label(ctx, "Trip name"));
        form.addView(nameInput);
        form.addView(UI.gap(ctx, 8));
        form.addView(UI.label(ctx, "Location"));
        form.addView(locationInput);
        form.addView(UI.gap(ctx, 8));
        form.addView(UI.label(ctx, "Start date"));
        form.addView(startInput);
        form.addView(UI.gap(ctx, 8));
        form.addView(UI.label(ctx, "End date"));
        form.addView(endInput);
        form.addView(UI.gap(ctx, 8));
        form.addView(UI.label(ctx, "Currency"));
        form.addView(currencyInput);

        AlertDialog dialog = new AlertDialog.Builder(ctx)
                .setTitle("Create trip")
                .setView(form)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Create", null)
                .create();

        dialog.setOnShowListener(d -> {
            Button positive = dialog.getButton(DialogInterface.BUTTON_POSITIVE);
            positive.setOnClickListener(v -> {
                String name = nameInput.getText().toString().trim();
                String location = locationInput.getText().toString().trim();
                String start = startInput.getText().toString().trim();
                String end = endInput.getText().toString().trim();
                String currency = currencyInput.getText().toString().trim().toUpperCase(Locale.US);

                if (name.isEmpty()) {
                    UI.toast(ctx, "Trip name is required");
                    return;
                }
                if (name.length() > 160) {
                    UI.toast(ctx, "Trip name is too long");
                    return;
                }
                if (!currency.isEmpty() && !currency.matches("[A-Z]{3}")) {
                    UI.toast(ctx, "Currency must be a 3-letter code (e.g. INR)");
                    return;
                }
                if (!start.isEmpty() && !isIsoDate(start)) {
                    UI.toast(ctx, "Start date must be YYYY-MM-DD");
                    return;
                }
                if (!end.isEmpty() && !isIsoDate(end)) {
                    UI.toast(ctx, "End date must be YYYY-MM-DD");
                    return;
                }

                positive.setEnabled(false);
                createTrip(name, location, start, end, currency.isEmpty() ? "INR" : currency, dialog, positive);
            });
        });
        dialog.show();
    }

    private void createTrip(final String name, final String location, final String start,
                            final String end, final String currency,
                            final AlertDialog dialog, final Button positiveBtn) {
        final String tripId = "trip_" + UUID.randomUUID().toString();
        final String ownerId = getSessionUserId();

        Task.run(() -> {
            JSONObject trip = new JSONObject();
            trip.put("id", tripId);
            trip.put("title", name);
            trip.put("name", name); // some server code paths accept name; harmless extra
            trip.put("location", location);
            trip.put("destination", location);
            if (!start.isEmpty()) {
                trip.put("startDate", start);
                trip.put("start_date", start);
            }
            if (!end.isEmpty()) {
                trip.put("endDate", end);
                trip.put("end_date", end);
            }
            trip.put("currency", currency);
            trip.put("status", "ACTIVE");
            if (ownerId != null && !ownerId.isEmpty()) {
                trip.put("ownerId", ownerId);
            }

            // API accepts POST /api/trips with trip payload; Net adds CSRF header.
            Net.Response res = net.post("/api/trips", trip);
            return res;
        }, new Task.Done<Net.Response>() {
            @Override
            public void onResult(Net.Response res) {
                if (res == null) {
                    if (positiveBtn != null) positiveBtn.setEnabled(true);
                    UI.toast(MainActivity.this, "Failed to create trip");
                    return;
                }
                if (res.status == 401) {
                    if (dialog != null) dialog.dismiss();
                    handleUnauthorized();
                    return;
                }
                if (!res.ok()) {
                    if (positiveBtn != null) positiveBtn.setEnabled(true);
                    UI.toast(MainActivity.this, res.message());
                    return;
                }
                try {
                    JSONObject body = res.json();
                    if (!body.optBoolean("success", false)) {
                        if (positiveBtn != null) positiveBtn.setEnabled(true);
                        UI.toast(MainActivity.this, body.optString("error", "Failed to create trip"));
                        return;
                    }
                } catch (Exception e) {
                    // If response wasn't JSON but was 2xx, treat as success.
                }
                UI.toast(MainActivity.this, "Trip created");
                if (dialog != null) dialog.dismiss();
                loadTrips();
            }

            @Override
            public void onError(String message) {
                if (positiveBtn != null) positiveBtn.setEnabled(true);
                UI.toast(MainActivity.this, message == null ? "Failed to create trip" : message);
            }
        });
    }

    private static boolean isIsoDate(String s) {
        if (s == null) return false;
        // Minimal YYYY-MM-DD validation (keeps it framework-only).
        if (!s.matches("\\d{4}-\\d{2}-\\d{2}")) return false;
        try {
            int month = Integer.parseInt(s.substring(5, 7));
            int day = Integer.parseInt(s.substring(8, 10));
            return month >= 1 && month <= 12 && day >= 1 && day <= 31;
        } catch (Throwable t) {
            return false;
        }
    }

    // ---------------------------------------------------------------------
    // Join trip by invite code
    // ---------------------------------------------------------------------

    private void showJoinTripDialog() {
        final Context ctx = this;
        LinearLayout form = UI.column(ctx);
        int pad = UI.dp(ctx, 16);
        form.setPadding(pad, UI.dp(ctx, 8), pad, 0);
        final EditText codeInput = UI.input(ctx, "Invite code", false, false);
        form.addView(UI.label(ctx, "Enter invite code"));
        form.addView(codeInput);

        AlertDialog dialog = new AlertDialog.Builder(ctx)
                .setTitle("Join a trip")
                .setView(form)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Join", null)
                .create();
        dialog.setOnShowListener(d -> {
            Button positive = dialog.getButton(DialogInterface.BUTTON_POSITIVE);
            positive.setOnClickListener(v -> {
                String code = codeInput.getText().toString().trim();
                if (code.isEmpty()) {
                    UI.toast(ctx, "Invite code is required");
                    return;
                }
                positive.setEnabled(false);
                joinTrip(code, dialog, positive);
            });
        });
        dialog.show();
    }

    private void joinTrip(final String code, final AlertDialog dialog, final Button positiveBtn) {
        Task.run(() -> {
            JSONObject body = new JSONObject();
            body.put("inviteCode", code);
            // POST /api/trips/invite/join (see vercel.json rewrite + handler).
            return net.post("/api/trips/invite/join", body);
        }, new Task.Done<Net.Response>() {
            @Override
            public void onResult(Net.Response res) {
                if (res == null) {
                    if (positiveBtn != null) positiveBtn.setEnabled(true);
                    UI.toast(MainActivity.this, "Failed to join trip");
                    return;
                }
                if (res.status == 401) {
                    if (dialog != null) dialog.dismiss();
                    handleUnauthorized();
                    return;
                }
                if (!res.ok()) {
                    if (positiveBtn != null) positiveBtn.setEnabled(true);
                    UI.toast(MainActivity.this, res.message());
                    return;
                }
                try {
                    JSONObject body = res.json();
                    if (!body.optBoolean("success", false)) {
                        if (positiveBtn != null) positiveBtn.setEnabled(true);
                        UI.toast(MainActivity.this, body.optString("error", "Failed to join trip"));
                        return;
                    }
                    UI.toast(MainActivity.this, "Joined trip");
                    if (dialog != null) dialog.dismiss();
                    // Optionally open the joined trip directly.
                    String tripId = body.optString("tripId", "");
                    JSONObject tripObj = body.optJSONObject("trip");
                    String tripName = "Trip";
                    if (tripObj != null) {
                        tripName = optStringAny(tripObj, "Trip", "title", "name");
                    }
                    loadTrips();
                    if (tripId != null && !tripId.trim().isEmpty()) {
                        openTrip(tripId, tripName);
                    }
                } catch (Exception e) {
                    if (positiveBtn != null) positiveBtn.setEnabled(true);
                    UI.toast(MainActivity.this, "Joined, but could not read response");
                    loadTrips();
                }
            }

            @Override
            public void onError(String message) {
                if (positiveBtn != null) positiveBtn.setEnabled(true);
                UI.toast(MainActivity.this, message == null ? "Failed to join trip" : message);
            }
        });
    }

    // ---------------------------------------------------------------------
    // JSON / session helpers (defensive: no JSONObject.get* / no JSONObject.keySet())
    // ---------------------------------------------------------------------

    private String getSessionUserId() {
        try {
            SharedPreferences sp = getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE);
            String id = sp.getString("id", "");
            return id == null ? "" : id.trim();
        } catch (Throwable t) {
            return "";
        }
    }

    private static String optStringAny(JSONObject obj, String fallback, String... keys) {
        if (obj == null || keys == null) return fallback;
        for (int i = 0; i < keys.length; i++) {
            String k = keys[i];
            if (k == null) continue;
            if (!obj.has(k) || obj.isNull(k)) continue;
            String v = obj.optString(k, null);
            if (v == null) continue;
            v = v.trim();
            if (v.isEmpty() || "null".equalsIgnoreCase(v)) continue;
            return v;
        }
        return fallback;
    }

    private static double optDoubleAny(JSONObject obj, double fallback, String... keys) {
        if (obj == null || keys == null) return fallback;
        for (int i = 0; i < keys.length; i++) {
            String k = keys[i];
            if (k == null) continue;
            if (!obj.has(k) || obj.isNull(k)) continue;
            try {
                Object v = obj.opt(k);
                if (v instanceof Number) return ((Number) v).doubleValue();
                if (v instanceof String) {
                    String s = ((String) v).trim();
                    if (s.isEmpty()) continue;
                    return Double.parseDouble(s);
                }
            } catch (Throwable ignored) {
            }
        }
        return fallback;
    }
}
