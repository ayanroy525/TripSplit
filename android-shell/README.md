# TripSplit Android shell

A small WebView shell that opens the **live** TripSplit site
(`ServerConfig.SERVER_URL`, currently the production Vercel deployment from
the GitHub repo homepage). There is no second copy of the React app to keep
in sync — the site is the app.

Why this design:

- **Website updates are automatic.** Every Vercel deploy is picked up the
  next time the app loads; you do **not** need a new APK when app code,
  styles, or data change.
- **Login works unchanged.** Pages and `/api` share one origin, so the
  HttpOnly session cookie, CSRF checks and PWA service worker behave exactly
  as they do in a browser.
- **Shell-only features are handled here:** external links open in the
  browser, a friendly offline/retry page shows when the first load fails,
  profile-photo `<input type="file">` works via the system picker, and
  blob-based exports (PDF, XLSX, CSV, JSON backup) are saved to Downloads.

## Install / update — the answer to "can I install an updated version every time?"

Yes, as long as **both** of these stay unchanged:

1. Package name: `com.tripsplit.app` (`AndroidManifest.xml`)
2. Signing key: `android-shell/keystore/tripsplit.keystore` + its
   `keystore.properties` password file

With the same package and the same signing key, Android treats a new APK as
an **update**: it installs over the old one and keeps the app's data. If
either changes, the install fails with "app not installed" / signature
conflict and you would have to uninstall first (losing local data).

Every APK must also have a **higher versionCode** than the one installed.
Use `--bump`; it increments it for you:

```bash
# First time only (creates the permanent signing key):
scripts/build-android-apk.sh --init-keystore

# Normal build:
scripts/build-android-apk.sh

# UPDATE build (use this every time you rebuild a new APK):
scripts/build-android-apk.sh --bump
```

Then install:

- On the phone: tap the APK in your file manager and choose "Update" /
  "Install"; or
- From a computer with the phone connected:
  `adb install -r dist-android/TripSplit-v<version>.apk`

If you only deploy new website code, do **none** of the above — the Android
app pulls the new version from the web automatically.

## Google Play (App Bundle)

New Play Console apps must be uploaded as a signed **Android App Bundle (.aab)**,
not an APK, and must target **Android 16 / API 36** (required since 31 Aug 2026).
Build one with:

```bash
# Bump once more if you already shipped versionCode 2 as a sideloaded APK:
scripts/build-android-apk.sh --bump --aab
# Or rebuild the current versionCode without bumping:
VERSION_CODE=3 VERSION_NAME=1.0.0 scripts/build-android-apk.sh --aab
```

Output: `dist-android/TripSplit-v<version>.aab`. The script signs the bundle with
`jarsigner` (the permanent keystore) and verifies that Play can generate a
correctly signed, API 36 APK from it.

Play Console setup notes:

- Enroll in **Play App Signing** (mandatory for new apps). When asked, choose to
  use your **existing** `tripsplit.keystore` as the app signing key if you want
  the Play release to update the sideloaded APK on the same device. If Google
  generates a different app signing key, those users must uninstall first.
- `public/.well-known/assetlinks.json` declares ownership of the live domain.
  Its fingerprint is the current keystore's SHA-256. **If Play generates a new
  app signing key, replace that fingerprint with the one shown in Play Console**
  (Play App Signing → App signing key certificate).
- You still need a privacy policy URL, data-safety form, content rating, app
  access/test credentials, and store listing. Because this is a WebView shell,
  expect extra scrutiny under Play's "limited functionality" / "webview spam"
  policies; see the repo notes on adding native app value.

## Native features

- **App lock** (opt-in): requires the device PIN/pattern/biometrics when the app
  opens or after a minute in the background. Verification is delegated to
  Android Keyguard/BiometricPrompt, so TripSplit never handles the secret.
  Enable it from the long-press launcher shortcut "App lock", or call
  `TripSplitAndroid.openAppLockSettings()` from the site.
- **Verified App Links** for `https://trip-split-tawny-nine.vercel.app`, backed
  by `public/.well-known/assetlinks.json`.
- Exports/download files are written to the user's Downloads folder; web
  updates ship from `public/privacy.html` without an APK rebuild.

## Version history

- `versionCode 4` — Play hardening: origin-guarded JS bridge, host allowlist for
  downloads, unknown-scheme blocking, third-party cookies off, WebView debugging
  off, verified App Links, native device-credential app lock, published privacy
  policy, and launcher shortcut.
- `versionCode 3` — first Play Store App Bundle: target SDK 36, proto-format
  resources for bundletool, AAB signing/verification, and asset links.
- `versionCode 2` — fix Android 15 edge-to-edge: WebView now reserves status-bar
  and navigation-bar space, so the clock/carrier/battery icons no longer
  overlap the app header; status-bar icons are forced light on the dark bar.
- `versionCode 1` — first signed release.

## Protect the signing key

`keystore/` is gitignored on purpose. **Back up these two files privately**:

- `android-shell/keystore/tripsplit.keystore`
- `android-shell/keystore/keystore.properties`

Current signer SHA-256 (record it; every future APK must match):

```
309ec8800cb0631eb73941ce445d122b4c079da60087317ee6386de495a6db56
```

The build script refuses to silently generate a new key if the keystore is
missing but the passwords file exists, precisely to avoid an "unupdatable"
APK being produced by mistake.

## Where outputs live

- `dist-android/TripSplit-v<version>.apk` — final signed, zipaligned APK
- `dist-android/.work/` — intermediate files (safe to delete)
- `android-shell/.sdk/android-35/android.jar` — cached compile-only Android
  platform (downloaded automatically; gitignored)

## Requirements

- On a PC: Android SDK platform 36 + build-tools (`aapt2`, `d8`,
  `apksigner`, `zipalign` optional), JDK 17+, Python 3 with Pillow, curl,
  unzip.
- In Termux: `pkg install aapt2 apksigner d8 openjdk-17 python-pillow curl unzip`.
  The build script downloads `android.jar` (API 36) and `bundletool`, and uses a
  pure-Python zipalign because Google publishes no aarch64 `zipalign` binary.
  When verifying an AAB locally, `bundletool build-apks` is called with
  `--aapt2` pointing at the Termux `aapt2` because bundletool's bundled binary
  is x86_64 only.

## Changing the live URL

Set it once in `android-shell/src/com/tripsplit/app/ServerConfig.java`, or
override one build with:

```bash
TRIPSPLIT_SERVER_URL=https://your-new-url.vercel.app scripts/build-android-apk.sh --bump
```

Only rebuild the APK when the shell itself changes; the website URL can also
be changed in the committed default without touching your users' data.
