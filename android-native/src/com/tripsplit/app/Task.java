package com.tripsplit.app;

import android.os.Handler;
import android.os.Looper;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Runs network/database work off the UI thread and posts results back. */
final class Task {

    interface Work<T> {
        T run() throws Exception;
    }

    interface Done<T> {
        void onResult(T value);

        void onError(String message);
    }

    private Task() {
    }

    static <T> void run(final Work<T> work, final Done<T> done) {
        final ExecutorService executor = Executors.newSingleThreadExecutor();
        final Handler handler = new Handler(Looper.getMainLooper());
        executor.execute(() -> {
            try {
                final T value = work.run();
                handler.post(() -> done.onResult(value));
            } catch (final Exception error) {
                handler.post(() -> done.onError(
                        error.getMessage() == null ? error.getClass().getSimpleName()
                                : error.getMessage()));
            } finally {
                executor.shutdown();
            }
        });
    }
}
