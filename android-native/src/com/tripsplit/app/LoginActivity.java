package com.tripsplit.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/**
 * Native email/password auth screen.
 *
 * <p>Auth API (same-origin, cookie session):
 * <ul>
 *   <li>POST /api/auth/login  body: {"emailOrPhone","password"}</li>
 *   <li>POST /api/auth/signup body: {"email","name","phone?","password","avatarColor?","bio?"}</li>
 *   <li>POST /api/auth/logout (no body) - used for local sign-out cleanup</li>
 * </ul>
 *
 * Success returns {"success":true,"user":{id,name,email,...}} and sets the
 * HttpOnly {@code tripsplit_session} cookie (persisted by {@link Net}).
 * Errors return {"success":false,"error":"..."}; 429 includes retryAfterSec.
 *
 * <p>CSRF: Net.java adds X-Requested-With for non-GET requests centrally.
 */
public final class LoginActivity extends Activity {

    private static final String PATH_LOGIN = "/api/auth/login";
    private static final String PATH_SIGNUP = "/api/auth/signup";
    private static final String PATH_LOGOUT = "/api/auth/logout";

    private Net net;
    private boolean signupMode;
    private boolean busy;

    private TextView titleView;
    private TextView subtitleView;
    private EditText nameInput;
    private EditText emailInput;
    private EditText phoneInput;
    private EditText passwordInput;
    private Button submitButton;
    private Button toggleButton;
    private TextView statusView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        net = new Net(this);

        // Session cookie is the real credential; if present, skip the form.
        if (net.hasSession()) {
            openMain();
            return;
        }

        buildUi();
    }

    private void buildUi() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(UI.BG);

        LinearLayout root = UI.column(this);
        int pad = UI.dp(this, 20);
        root.setPadding(pad, UI.dp(this, 36), pad, UI.dp(this, 24));
        root.setGravity(Gravity.CENTER_HORIZONTAL);

        TextView brand = UI.text(this, "TripSplit", 30, UI.TEXT);
        brand.setTypeface(null, Typeface.BOLD);
        brand.setGravity(Gravity.CENTER_HORIZONTAL);
        root.addView(brand);

        TextView tagline = UI.text(this, "Split trips, not friendships.", 14, UI.MUTED);
        tagline.setGravity(Gravity.CENTER_HORIZONTAL);
        root.addView(tagline);
        root.addView(UI.gap(this, 24));

        LinearLayout card = UI.card(this);

        titleView = UI.heading(this, "Welcome back");
        card.addView(titleView);
        card.addView(UI.gap(this, 4));
        subtitleView = UI.text(this, "Sign in with your email or phone.", 14, UI.MUTED);
        card.addView(subtitleView);
        card.addView(UI.gap(this, 16));

        card.addView(UI.label(this, "Full name (sign up only)"));
        nameInput = UI.input(this, "Your name", false, false);
        nameInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PERSON_NAME);
        nameInput.setVisibility(View.GONE);
        card.addView(nameInput);
        card.addView(UI.gap(this, 10));

        card.addView(UI.label(this, "Email or phone"));
        emailInput = UI.input(this, "you@example.com or phone", false, false);
        emailInput.setInputType(InputType.TYPE_CLASS_TEXT
                | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        card.addView(emailInput);
        card.addView(UI.gap(this, 10));

        card.addView(UI.label(this, "Phone (optional, sign up)"));
        phoneInput = UI.input(this, "+1 555 000 0000", false, false);
        phoneInput.setInputType(InputType.TYPE_CLASS_PHONE);
        phoneInput.setVisibility(View.GONE);
        card.addView(phoneInput);
        card.addView(UI.gap(this, 10));

        card.addView(UI.label(this, "Password"));
        passwordInput = UI.input(this, "Password", true, false);
        passwordInput.setImeOptions(EditorInfo.IME_ACTION_DONE);
        passwordInput.setOnEditorActionListener((TextView v, int actionId, KeyEvent event) -> {
            boolean enter = event != null
                    && event.getKeyCode() == KeyEvent.KEYCODE_ENTER
                    && event.getAction() == KeyEvent.ACTION_DOWN;
            if (actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_GO || enter) {
                submit();
                return true;
            }
            return false;
        });
        card.addView(passwordInput);
        card.addView(UI.gap(this, 16));

        submitButton = UI.button(this, "Sign in");
        submitButton.setOnClickListener(v -> submit());
        card.addView(submitButton);
        card.addView(UI.gap(this, 10));

        toggleButton = UI.secondaryButton(this, "Create an account");
        toggleButton.setOnClickListener(v -> toggleMode());
        card.addView(toggleButton);

        root.addView(card);

        statusView = UI.text(this, "", 12, UI.MUTED);
        statusView.setGravity(Gravity.CENTER_HORIZONTAL);
        root.addView(statusView);

        TextView security = UI.text(this,
                "Uses your TripSplit account over HTTPS. Passwords are never stored on this device.",
                12, UI.MUTED);
        security.setGravity(Gravity.CENTER_HORIZONTAL);
        root.addView(UI.gap(this, 8));
        root.addView(security);

        scroll.addView(root);
        setContentView(scroll);

        applyMode();
    }

    private void toggleMode() {
        if (busy) return;
        signupMode = !signupMode;
        statusView.setText("");
        applyMode();
    }

    private void applyMode() {
        titleView.setText(signupMode ? "Create account" : "Welcome back");
        subtitleView.setText(signupMode
                ? "Use an email and a password (8+ characters)."
                : "Sign in with your email or phone.");
        nameInput.setVisibility(signupMode ? View.VISIBLE : View.GONE);
        phoneInput.setVisibility(signupMode ? View.VISIBLE : View.GONE);
        submitButton.setText(signupMode ? "Create account" : "Sign in");
        toggleButton.setText(signupMode ? "I already have an account" : "Create an account");
        // Login accepts email or phone; signup requires an email.
        emailInput.setHint(signupMode ? "you@example.com" : "you@example.com or phone");
    }

    private void submit() {
        if (busy) return;
        String identifier = text(emailInput);
        String password = raw(passwordInput);
        String name = text(nameInput);
        String phone = text(phoneInput);

        if (signupMode) {
            if (name.isEmpty()) {
                UI.toast(this, "Please enter your full name.");
                return;
            }
            if (!identifier.contains("@")) {
                UI.toast(this, "Please enter a valid email address.");
                return;
            }
            if (password.length() < 8) {
                UI.toast(this, "Password must be at least 8 characters.");
                return;
            }
        } else {
            if (identifier.isEmpty()) {
                UI.toast(this, "Please enter your email or phone number.");
                return;
            }
            if (password.isEmpty()) {
                UI.toast(this, "Please enter your password.");
                return;
            }
        }

        // Never log passwords or include them in UI state beyond the input.
        final String fIdentifier = identifier;
        final String fPassword = password;
        final String fName = name;
        final String fPhone = phone;
        final boolean fSignup = signupMode;

        setBusy(true, fSignup ? "Creating account..." : "Signing in...");
        Task.run(() -> {
            JSONObject body = new JSONObject();
            if (fSignup) {
                body.put("email", fIdentifier);
                body.put("name", fName);
                body.put("password", fPassword);
                if (!fPhone.isEmpty()) body.put("phone", fPhone);
                // avatarColor/bio are optional; server defaults them.
            } else {
                body.put("emailOrPhone", fIdentifier);
                body.put("password", fPassword);
            }
            Net.Response res = net.post(fSignup ? PATH_SIGNUP : PATH_LOGIN, body);
            return res;
        }, new Task.Done<Net.Response>() {
            @Override
            public void onResult(Net.Response res) {
                setBusy(false, "");
                handleAuthResponse(res, fSignup);
            }

            @Override
            public void onError(String message) {
                setBusy(false, "");
                showError("Network error", safeMessage(message));
            }
        });
    }

    private void handleAuthResponse(Net.Response res, boolean wasSignup) {
        if (res == null) {
            showError("Sign in failed", "Empty response from server.");
            return;
        }
        if (res.ok()) {
            JSONObject json = null;
            try {
                json = res.json();
            } catch (Exception ignored) {
                // A 2xx with unexpected body is still not a usable login.
            }
            JSONObject user = json == null ? null : json.optJSONObject("user");
            if (json != null && json.optBoolean("success", false) && user != null) {
                Session.save(LoginActivity.this, user);
                // Clear sensitive field from memory-backed widget.
                passwordInput.setText("");
                UI.toast(LoginActivity.this, wasSignup ? "Account created." : "Signed in.");
                openMain();
                return;
            }
            showError("Sign in failed", "Server returned an unexpected response.");
            return;
        }

        // Show server-provided message (Net.message() reads error/message/detail).
        String message = res.message();
        if (res.status == 429) {
            // Surface retryAfterSec when present so the user knows how long to wait.
            try {
                JSONObject err = res.json();
                int retry = err.optInt("retryAfterSec", 0);
                if (retry > 0 && !message.toLowerCase().contains("second")) {
                    int minutes = Math.max(1, (retry + 59) / 60);
                    message = message + " (Try again in about " + minutes + " min.)";
                }
            } catch (Exception ignored) {
            }
        }
        showError(wasSignup ? "Could not create account" : "Could not sign in", message);
    }

    private void showError(String title, String message) {
        statusView.setText(message == null ? "" : message);
        statusView.setTextColor(UI.DANGER);
        UI.alert(this, title, message);
    }

    private void setBusy(boolean value, String status) {
        busy = value;
        submitButton.setEnabled(!value);
        toggleButton.setEnabled(!value);
        nameInput.setEnabled(!value);
        emailInput.setEnabled(!value);
        phoneInput.setEnabled(!value);
        passwordInput.setEnabled(!value);
        submitButton.setAlpha(value ? 0.6f : 1f);
        statusView.setTextColor(UI.MUTED);
        statusView.setText(status == null ? "" : status);
    }

    private void openMain() {
        // Use explicit class name to avoid compile-time dependency on MainActivity
        // (MainActivity is owned by another agent in this parallel build).
        Intent intent = new Intent();
        intent.setClassName(this, "com.tripsplit.app.MainActivity");
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(intent);
        finish();
    }

    /**
     * Local sign-out helper. Useful when a stale cookie exists but the user wants
     * to switch accounts. Clears cookie jar + stored identity; best-effort server
     * logout runs off the UI thread.
     */
    private void signOutAndStay() {
        final Net n = net;
        Task.run(() -> {
            try {
                n.post(PATH_LOGOUT, new JSONObject());
            } catch (Exception ignored) {
                // Local clear is still authoritative for this device.
            }
            return Boolean.TRUE;
        }, new Task.Done<Boolean>() {
            @Override
            public void onResult(Boolean value) {
                // no-op; UI already reset locally
            }

            @Override
            public void onError(String message) {
                // no-op
            }
        });
        net.clearSession();
        Session.clear(this);
        passwordInput.setText("");
        statusView.setTextColor(UI.MUTED);
        statusView.setText("Signed out on this device.");
        UI.toast(this, "Signed out.");
    }

    private static String text(EditText field) {
        return field == null || field.getText() == null ? "" : field.getText().toString().trim();
    }

    private static String raw(EditText field) {
        return field == null || field.getText() == null ? "" : field.getText().toString();
    }

    private static String safeMessage(String message) {
        if (message == null || message.trim().isEmpty()) return "Something went wrong. Please try again.";
        return message;
    }
}
