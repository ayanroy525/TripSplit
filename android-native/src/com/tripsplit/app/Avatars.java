package com.tripsplit.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Shader;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Loads profile photos returned by the API ({@code avatar_url} / {@code avatarUrl}).
 *
 * <p>Web uploads are stored as small base64 data URLs; https URLs are also
 * supported. Decoded circular bitmaps are cached in memory so scrolling and
 * re-rendering member lists do not re-decode the photo.
 */
final class Avatars {

    private static final int MAX_DATA_URL_CHARS = 600_000;
    private static final int MAX_REMOTE_BYTES = 1_500_000;
    private static final int TARGET_PX = 192;

    private static final ExecutorService EXECUTORS = Executors.newFixedThreadPool(2);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final LruCache<String, Bitmap> CACHE = new LruCache<String, Bitmap>(32) {
        @Override
        protected int sizeOf(String key, Bitmap value) {
            return 1;
        }
    };

    private Avatars() {
    }

    /** Bind a photo if the URL is present; the initials view stays visible until/if it loads. */
    static void bind(final ImageView target, final String avatarUrl) {
        if (target == null) return;
        final String url = avatarUrl == null ? "" : avatarUrl.trim();
        if (url.isEmpty()) {
            target.setTag(null);
            target.setVisibility(ImageView.GONE);
            return;
        }
        final String key = cacheKey(url);
        target.setTag(key);
        target.setVisibility(ImageView.GONE);

        Bitmap cached = CACHE.get(key);
        if (cached != null) {
            target.setImageBitmap(cached);
            target.setVisibility(ImageView.VISIBLE);
            return;
        }

        EXECUTORS.execute(new Runnable() {
            @Override
            public void run() {
                final Bitmap bitmap;
                try {
                    bitmap = loadCircular(url);
                } catch (Throwable ignored) {
                    return;
                }
                if (bitmap == null) return;
                CACHE.put(key, bitmap);
                MAIN.post(new Runnable() {
                    @Override
                    public void run() {
                        // Guard against recycled rows now showing another member.
                        if (key.equals(target.getTag())) {
                            target.setImageBitmap(bitmap);
                            target.setVisibility(ImageView.VISIBLE);
                        }
                    }
                });
            }
        });
    }

    private static String cacheKey(String url) {
        // Avoid retaining a huge base64 string as the map key.
        return url.length() + ":" + url.hashCode();
    }

    private static Bitmap loadCircular(String url) {
        byte[] bytes;
        if (url.startsWith("data:image/")) {
            if (url.length() > MAX_DATA_URL_CHARS) return null;
            int comma = url.indexOf(',');
            if (comma < 0) return null;
            String header = url.substring(0, comma);
            if (!header.contains(";base64")) return null;
            bytes = Base64.decode(url.substring(comma + 1), Base64.DEFAULT);
        } else if (url.startsWith("https://")) {
            bytes = download(url);
        } else {
            return null;
        }
        if (bytes == null || bytes.length == 0) return null;

        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        int sample = 1;
        int longest = Math.max(bounds.outWidth, bounds.outHeight);
        while (longest / sample > TARGET_PX * 2) sample *= 2;

        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample;
        Bitmap decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        if (decoded == null) return null;
        return circleCrop(decoded);
    }

    private static byte[] download(String url) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("Accept", "image/*");
            if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) return null;
            try (InputStream in = conn.getInputStream();
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int read;
                int total = 0;
                while ((read = in.read(buffer)) > 0) {
                    total += read;
                    if (total > MAX_REMOTE_BYTES) return null;
                    out.write(buffer, 0, read);
                }
                return out.toByteArray();
            }
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static Bitmap circleCrop(Bitmap source) {
        int w = source.getWidth();
        int h = source.getHeight();
        if (w <= 0 || h <= 0) return null;
        int side = Math.min(w, h);
        int sx = (w - side) / 2;
        int sy = (h - side) / 2;

        Bitmap square = Bitmap.createBitmap(source, sx, sy, side, side);
        if (square != source) source.recycle();
        Bitmap scaled = Bitmap.createScaledBitmap(square, TARGET_PX, TARGET_PX, true);
        if (scaled != square) square.recycle();

        Bitmap output = Bitmap.createBitmap(TARGET_PX, TARGET_PX, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(output);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new BitmapShader(scaled, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
        float radius = TARGET_PX / 2f;
        canvas.drawCircle(radius, radius, radius, paint);
        scaled.recycle();
        return output;
    }
}
