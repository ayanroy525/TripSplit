package com.tripsplit.app;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.SharedPreferences;

/**
 * Native, device-credential app lock for the TripSplit shell.
 *
 * <p>No PIN is stored by this app: verification is delegated to Android's
 * Keyguard/BiometricPrompt, so the secret never leaves the secure hardware.
 * Only a boolean preference and the timestamp of the last successful unlock
 * are kept locally.
 */
final class AppLock {

    static final int SETTINGS_REQUEST = 1003;

    /** Re-prompt when the app returns after more than a minute in background. */
    private static final long IDLE_TIMEOUT_MS = 60_000L;

    private static final String PREFS = "tripsplit_applock";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_LAST_UNLOCK = "last_unlock";

    private AppLock() {
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Opt-in: existing installs keep their current behaviour until enabled. */
    static boolean isEnabled(Context context) {
        return prefs(context).getBoolean(KEY_ENABLED, false);
    }

    static void setEnabled(Context context, boolean enabled) {
        SharedPreferences.Editor editor = prefs(context).edit();
        editor.putBoolean(KEY_ENABLED, enabled);
        if (!enabled) {
            editor.putLong(KEY_LAST_UNLOCK, System.currentTimeMillis());
        }
        editor.apply();
    }

    static boolean needsUnlock(Context context) {
        if (!isEnabled(context)) {
            return false;
        }
        long lastUnlock = prefs(context).getLong(KEY_LAST_UNLOCK, 0L);
        return System.currentTimeMillis() - lastUnlock > IDLE_TIMEOUT_MS;
    }

    static void markUnlocked(Context context) {
        prefs(context).edit().putLong(KEY_LAST_UNLOCK, System.currentTimeMillis()).apply();
    }

    static boolean deviceHasCredential(Context context) {
        KeyguardManager keyguard =
                (KeyguardManager) context.getSystemService(Context.KEYGUARD_SERVICE);
        return keyguard != null && keyguard.isKeyguardSecure();
    }
}
