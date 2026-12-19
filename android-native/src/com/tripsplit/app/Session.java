package com.tripsplit.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONObject;

/**
 * Stores the non-sensitive user identity returned by the auth API.
 *
 * <p>Keys are intentionally simple ({@code id}, {@code email}, {@code name}) because
 * MainActivity reads them defensively. The actual auth credential is the HttpOnly
 * session cookie persisted by {@link Net}; this file only keeps display identity.
 *
 * <p>Never store passwords here.
 */
final class Session {

    static final String PREFS = "tripsplit_session";
    static final String KEY_ID = "id";
    static final String KEY_EMAIL = "email";
    static final String KEY_NAME = "name";
    static final String KEY_AVATAR_URL = "avatarUrl";
    static final String KEY_AVATAR_COLOR = "avatarColor";

    private Session() {
    }

    static void save(Context context, JSONObject user) {
        if (user == null) return;
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit()
                .putString(KEY_ID, opt(user, "id"))
                .putString(KEY_EMAIL, opt(user, "email"))
                .putString(KEY_NAME, opt(user, "name"))
                .putString(KEY_AVATAR_URL, optAny(user, "avatarUrl", "avatar_url"))
                .putString(KEY_AVATAR_COLOR, optAny(user, "avatarColor", "avatar_color"))
                .apply();
    }

    static void clear(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
    }

    static String id(Context context) {
        return get(context, KEY_ID);
    }

    static String email(Context context) {
        return get(context, KEY_EMAIL);
    }

    static String name(Context context) {
        return get(context, KEY_NAME);
    }

    static String avatarUrl(Context context) {
        return get(context, KEY_AVATAR_URL);
    }

    static String avatarColor(Context context) {
        return get(context, KEY_AVATAR_COLOR);
    }

    static boolean hasUser(Context context) {
        String id = id(context);
        String email = email(context);
        return (id != null && !id.isEmpty()) || (email != null && !email.isEmpty());
    }

    private static String get(Context context, String key) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(key, "");
    }

    private static String opt(JSONObject user, String key) {
        String value = user.optString(key, "");
        return value == null ? "" : value.trim();
    }

    private static String optAny(JSONObject user, String camelKey, String snakeKey) {
        String value = opt(user, camelKey);
        if (value.isEmpty()) value = opt(user, snakeKey);
        return value;
    }
}
