# TripSplit native Android client

A real native Android app (Java, framework-only) that calls the existing
TripSplit HTTP API. It replaces the earlier `android-shell/` WebView wrapper:
there is no WebView and no bundled website, which removes the "thin wrapper"
policy risk on Google Play.

## Design

- **Package:** `com.tripsplit.app` (permanent). Same keystore as the shell, so
  `versionCode 5` installs as an update over any earlier build.
- **Dependencies:** none. `HttpURLConnection` + `org.json` + framework views.
  No AndroidX, no Firebase, no Kotlin stdlib — keeps the AAB small and the
  build reproducible with aapt2/d8/javac.
- **Session:** the cookie issued by `/api/auth/login` is stored in private
  `SharedPreferences` and replayed on every request (`Net.java`).
- **Threading:** all network work runs off the UI thread via `Task.java`.
- **Screens:** `LoginActivity` → `MainActivity` (trips + profile) →
  `TripActivity` (members, expenses, balances, settle up).
- **Native value:** device-credential app lock, verified App Links, launcher
  shortcut, and share intents.

## Screens

- **LoginActivity** — sign in (`POST /api/auth/login`) or create an account
  (`POST /api/auth/signup`); identity cached via `Session.java`.
- **MainActivity** — trip list (`GET /api/user-trips`), create trip
  (`POST /api/trips`), join by invite code, profile tab with app-lock
  settings and logout, App Links handling.
- **TripActivity** — one canonical fetch (`GET /api/trips/:id`) drives three
  tabs: balances + suggested settlements (computed on device by
  `Balances.java`, ported from `src/utils/calculations.ts`), members
  (add / role change / remove), expenses (add / delete) and payment
  recording. Session expiry (401) returns to sign-in.

## Version history

- `versionCode 6` — first native release: real native screens replacing the
  WebView shell, on-device balance engine, app lock, App Links.
- `versionCode 7` — security hardening: fail-closed checks and restricted
  WebView/shell cleanup.
- `versionCode 8` — optimistic expense save (instant UI, background POST with
  rollback on failure, silent refresh without a loading screen).
- `versionCode 9` — profile photos: member lists, balances, expense payer rows
  and the profile tab render each linked member's uploaded photo (base64 data
  URL or https), with initials fallback when absent.

## Build

```bash
TRIPSPLIT_ANDROID_DIR=android-native \
TRIPSPLIT_OUTPUT_NAME=TripSplitNative-v1.0.0 \
bash scripts/build-android-apk.sh --aab
```

`--bump` works too; it edits `android-native/version.properties`.

## Privacy

App lock uses Android Keyguard/BiometricPrompt — TripSplit never sees the
PIN or fingerprint. Privacy policy: `https://trip-split-tawny-nine.vercel.app/privacy.html`.
