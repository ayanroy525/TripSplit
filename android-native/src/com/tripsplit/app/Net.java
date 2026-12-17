package com.tripsplit.app;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Small dependency-free REST client. It keeps the same cookie-based session
 * the website uses, persisting it in private app storage so a native screen
 * survives process restarts without shipping WebView.
 */
final class Net {

    static final class Response {
        final int status;
        final String body;

        Response(int status, String body) {
            this.status = status;
            this.body = body == null ? "" : body;
        }

        boolean ok() {
            return status >= 200 && status < 300;
        }

        JSONObject json() throws JSONException {
            return new JSONObject(body);
        }

        JSONArray array() throws JSONException {
            return new JSONArray(body);
        }

        String message() {
            try {
                JSONObject obj = new JSONObject(body);
                for (String key : new String[]{"error", "message", "detail"}) {
                    if (obj.has(key)) return String.valueOf(obj.get(key));
                }
            } catch (JSONException ignored) {
            }
            return body.isEmpty() ? "Request failed (" + status + ")" : body;
        }
    }

    private static final String PREFS = "tripsplit_net";
    private static final String COOKIE_KEY = "cookie";
    private static final String USER_AGENT = "TripSplitAndroid/1.0 (native)";

    private final SharedPreferences prefs;
    private final Map<String, String> cookies = new LinkedHashMap<>();

    Net(Context context) {
        prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        for (String part : prefs.getString(COOKIE_KEY, "").split(";")) {
            int eq = part.indexOf('=');
            if (eq > 0) cookies.put(part.substring(0, eq).trim(), part.substring(eq + 1).trim());
        }
    }

    boolean hasSession() {
        return !cookies.isEmpty();
    }

    void clearSession() {
        cookies.clear();
        prefs.edit().remove(COOKIE_KEY).apply();
    }

    Response get(String path) throws IOException {
        return request("GET", path, null);
    }

    Response post(String path, JSONObject body) throws IOException {
        return request("POST", path, body == null ? null : body.toString());
    }

    Response put(String path, JSONObject body) throws IOException {
        return request("PUT", path, body == null ? null : body.toString());
    }

    Response delete(String path) throws IOException {
        return request("DELETE", path, null);
    }

    Response request(String method, String path, String payload) throws IOException {
        HttpURLConnection connection = null;
        try {
            URL url = new URL(ServerConfig.SERVER_URL + path);
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod(method);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(20000);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("User-Agent", USER_AGENT);
            // The API's CSRF guard rejects every state-changing call without
            // this header (GET/HEAD/OPTIONS are exempt).
            if (!"GET".equals(method) && !"HEAD".equals(method) && !"OPTIONS".equals(method)) {
                connection.setRequestProperty("X-Requested-With", "XMLHttpRequest");
            }
            if (!cookies.isEmpty()) {
                StringBuilder header = new StringBuilder();
                for (Map.Entry<String, String> entry : cookies.entrySet()) {
                    if (header.length() > 0) header.append("; ");
                    header.append(entry.getKey()).append('=').append(entry.getValue());
                }
                connection.setRequestProperty("Cookie", header.toString());
            }
            if (payload != null) {
                byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(bytes);
                }
            }
            int status = connection.getResponseCode();
            storeCookies(connection.getHeaderFields());
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            return new Response(status, read(stream));
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void storeCookies(Map<String, List<String>> headers) {
        boolean changed = false;
        for (Map.Entry<String, List<String>> header : headers.entrySet()) {
            if (header.getKey() == null
                    || !"Set-Cookie".equalsIgnoreCase(header.getKey())
                    || header.getValue() == null) {
                continue;
            }
            for (String raw : header.getValue()) {
                String[] parts = raw.split(";");
                if (parts.length == 0) continue;
                int eq = parts[0].indexOf('=');
                if (eq <= 0) continue;
                String name = parts[0].substring(0, eq).trim();
                String value = parts[0].substring(eq + 1).trim();
                boolean expired = false;
                for (int i = 1; i < parts.length; i++) {
                    String attr = parts[i].trim();
                    if (attr.equalsIgnoreCase("Max-Age=0")
                            || attr.toLowerCase().startsWith("max-age=-")
                            || attr.equalsIgnoreCase("Expires=Thu, 01 Jan 1970 00:00:00 GMT")) {
                        expired = true;
                    }
                }
                if (expired) {
                    changed |= cookies.remove(name) != null;
                } else if (!value.isEmpty()) {
                    changed |= !value.equals(cookies.put(name, value));
                }
            }
        }
        if (changed) {
            StringBuilder joined = new StringBuilder();
            for (Map.Entry<String, String> entry : cookies.entrySet()) {
                if (joined.length() > 0) joined.append("; ");
                joined.append(entry.getKey()).append('=').append(entry.getValue());
            }
            prefs.edit().putString(COOKIE_KEY, joined.toString()).apply();
        }
    }

    private static String read(InputStream stream) throws IOException {
        if (stream == null) return "";
        StringBuilder text = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) text.append(line);
        }
        return text.toString();
    }
}
