package com.tripsplit.app;

/**
 * Live TripSplit web address opened by the Android shell.
 *
 * <p>This is the production Vercel deployment (the same address recorded as
 * the GitHub repository homepage). Because the shell loads this URL, website
 * updates appear in the app automatically after the next deploy — no APK
 * reinstall is needed for ordinary app updates.
 *
 * <p>The build script can override this value for one build with the
 * {@code TRIPSPLIT_SERVER_URL} environment variable; the committed value
 * here stays the production default.
 */
final class ServerConfig {

    static final String SERVER_URL = "https://trip-split-tawny-nine.vercel.app";

    private ServerConfig() {
    }
}
