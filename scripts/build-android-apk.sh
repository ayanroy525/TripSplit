#!/usr/bin/env bash
# Build, align, sign and verify the TripSplit Android APK.
#
# The APK is a small WebView shell (android-shell/) that opens the live
# TripSplit site, so website updates need no reinstall. Rebuild the APK only
# when the shell itself changes (icon, label, permissions, server URL), and
# bump VERSION_CODE in android-shell/version.properties every time so the new
# APK installs over the previous one. See android-shell/README.md.
#
# Usage:
#   scripts/build-android-apk.sh --init-keystore   # once, creates the signing key
#   scripts/build-android-apk.sh                   # build dist-android/TripSplit-v<version>.apk
#   scripts/build-android-apk.sh --bump            # increment versionCode, then build an update APK
#   scripts/build-android-apk.sh --bump --aab      # build a signed Play Store App Bundle (.aab)
#
# Overrides (environment):
#   VERSION_CODE, VERSION_NAME      release version (default: version.properties)
#   TRIPSPLIT_SERVER_URL            live site URL baked into this build
#   TRIPSPLIT_ANDROID_DIR           source tree to build (default: android-shell/)
#   TRIPSPLIT_OUTPUT_NAME           output file stem (default: TripSplit-v<version>)
#   ANDROID_JAR                     path to a platform android.jar (API 36 for Play)
#
# Works on a PC with the Android SDK (build-tools + a platform) and in
# Termux on a phone (pkg install aapt2 apksigner d8 python-pillow unzip).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SHELL_DIR="${TRIPSPLIT_ANDROID_DIR:-$ROOT/android-shell}"
OUT_DIR="$ROOT/dist-android"
WORK_DIR="$OUT_DIR/.work"
# One permanent keystore shared by every source tree, so any build can update
# an install created by any earlier build.
KEYSTORE_DIR="$ROOT/android-shell/keystore"
KEYSTORE="$KEYSTORE_DIR/tripsplit.keystore"
KEYSTORE_PROPS="$KEYSTORE_DIR/keystore.properties"
SOURCE_ICON="$ROOT/public/pwa-maskable-512x512.png"
PLATFORM_URL="https://dl.google.com/android/repository/platform-36_r02.zip"
BUNDLETOOL_VERSION="1.18.3"
BUNDLETOOL_URL="https://github.com/google/bundletool/releases/download/${BUNDLETOOL_VERSION}/bundletool-all-${BUNDLETOOL_VERSION}.jar"
INIT_KEYSTORE=0
BUMP_VERSION=0
BUILD_AAB=0

usage() {
    sed -n '2,26p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

fail() {
    echo "ERROR: $*" >&2
    exit 1
}

need() {
    command -v "$1" >/dev/null 2>&1 || fail "Missing '$1'. Install it first (Termux: pkg install $2; PC: Android SDK / JDK 17+)."
}

for arg in "$@"; do
    case "$arg" in
        --init-keystore) INIT_KEYSTORE=1 ;;
        --bump) BUMP_VERSION=1 ;;
        --aab) BUILD_AAB=1 ;;
        -h|--help) usage; exit 0 ;;
        *) fail "Unknown argument: $arg (try --help)" ;;
    esac
done

need aapt2 aapt2
need javac openjdk-17
need keytool openjdk-17
need apksigner apksigner
need d8 d8
need python3 python
need curl curl
need unzip p7zip
if [ "$BUILD_AAB" = 1 ]; then
    need jarsigner openjdk-17
    need jar openjdk-17
fi

# ---------------------------------------------------------------- version ---
prop_value() { grep -E "^$1=" "$SHELL_DIR/version.properties" | head -n 1 | cut -d= -f2-; }
VERSION_CODE_FROM_ENV="${VERSION_CODE+x}"  # remember whether caller supplied a code, before defaults
VERSION_CODE="${VERSION_CODE:-$(prop_value VERSION_CODE)}"
VERSION_NAME="${VERSION_NAME:-$(prop_value VERSION_NAME)}"
if [ "$BUMP_VERSION" = 1 ] && [ -z "$VERSION_CODE_FROM_ENV" ]; then
    VERSION_CODE=$((VERSION_CODE + 1))
    python3 - "$SHELL_DIR/version.properties" "$VERSION_CODE" <<'PY'
import re, sys
path, code = sys.argv[1], sys.argv[2]
lines = open(path).read().splitlines()
lines = [("VERSION_CODE=" + code if line.startswith("VERSION_CODE=") else line) for line in lines]
open(path, "w").write("\n".join(lines) + "\n")
PY
    echo "Bumped versionCode to $VERSION_CODE (saved in ${SHELL_DIR#"$ROOT"/}/version.properties)"
fi
case "$VERSION_CODE" in
    ''|*[!0-9]*) fail "VERSION_CODE must be a positive integer, got '$VERSION_CODE'" ;;
esac
[ "$VERSION_CODE" -ge 1 ] || fail "VERSION_CODE must be >= 1"
[ -n "$VERSION_NAME" ] || fail "VERSION_NAME is empty in ${SHELL_DIR}/version.properties"
OUTPUT_STEM="${TRIPSPLIT_OUTPUT_NAME:-TripSplit-v${VERSION_NAME}}"

SERVER_URL="${TRIPSPLIT_SERVER_URL:-}"
if [ -z "$SERVER_URL" ]; then
    SERVER_URL="$(grep -o 'https://[^"]*' "$SHELL_DIR/src/com/tripsplit/app/ServerConfig.java" | head -n 1)"
fi
case "$SERVER_URL" in
    https://*) ;;
    *) fail "Server URL must start with https:// (got '$SERVER_URL')" ;;
esac

# --------------------------------------------------------------- keystore ---
# Created exactly once. Losing it (or changing the package name) means no
# future APK can ever be installed over an existing TripSplit install.
if [ ! -f "$KEYSTORE" ]; then
    if [ "$INIT_KEYSTORE" != 1 ]; then
        fail "No signing keystore at $KEYSTORE. Run once: scripts/build-android-apk.sh --init-keystore"
    fi
    mkdir -p "$KEYSTORE_DIR"
    chmod 700 "$KEYSTORE_DIR"
    STORE_PASS="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
    keytool -genkeypair \
        -keystore "$KEYSTORE" -alias tripsplit \
        -keyalg RSA -keysize 4096 -validity 10000 \
        -dname "CN=TripSplit, O=TripSplit, C=IN" \
        -storepass "$STORE_PASS" -keypass "$STORE_PASS" \
        || fail "keytool failed to create the keystore"
    printf 'storePassword=%s\nkeyPassword=%s\nkeyAlias=tripsplit\n' \
        "$STORE_PASS" "$STORE_PASS" > "$KEYSTORE_PROPS"
    chmod 600 "$KEYSTORE" "$KEYSTORE_PROPS"
    echo "Created signing keystore: $KEYSTORE"
    echo "Passwords written to:     $KEYSTORE_PROPS  (gitignored — back both files up somewhere private!)"
    echo "Certificate fingerprint (record this; every update must match):"
    keytool -list -v -keystore "$KEYSTORE" -storepass "$STORE_PASS" -alias tripsplit \
        | grep -E 'SHA256|Owner' || true
fi

[ -f "$KEYSTORE_PROPS" ] || fail "$KEYSTORE exists but $KEYSTORE_PROPS is missing. Restore it from your backup — refusing to generate a new key, which would break all future updates."
STORE_PASS="$(grep -E '^storePassword=' "$KEYSTORE_PROPS" | head -n 1 | cut -d= -f2-)"
KEY_PASS="$(grep -E '^keyPassword=' "$KEYSTORE_PROPS" | head -n 1 | cut -d= -f2-)"
KEY_ALIAS="$(grep -E '^keyAlias=' "$KEYSTORE_PROPS" | head -n 1 | cut -d= -f2-)"
[ -n "$STORE_PASS" ] && [ -n "$KEY_PASS" ] && [ -n "$KEY_ALIAS" ] \
    || fail "Incomplete $KEYSTORE_PROPS (need storePassword, keyPassword, keyAlias)"

# -------------------------------------------------------------- android.jar ---
find_android_jar() {
    local candidates=(
        "${ANDROID_JAR:-}"
        "${ANDROID_SDK_ROOT:-}/platforms/android-36/android.jar"
        "${ANDROID_HOME:-}/platforms/android-36/android.jar"
        "$HOME/Android/Sdk/platforms/android-36/android.jar"
        "$SHELL_DIR/.sdk/android-36/android.jar"
    )
    local cand
    for cand in "${candidates[@]}"; do
        if [ -n "$cand" ] && [ -f "$cand" ]; then
            echo "$cand"
            return 0
        fi
    done
    return 1
}

resolve_android_jar() {
    local found
    if found="$(find_android_jar)"; then
        echo "$found"
        return 0
    fi
    echo "Downloading Android 16 (API 36) platform android.jar (compile/link only)..." >&2
    mkdir -p "$SHELL_DIR/.sdk"
    local tmpzip="$SHELL_DIR/.sdk/platform-36.zip"
    curl -fsSL -o "$tmpzip" "$PLATFORM_URL" || fail "Download failed: $PLATFORM_URL"
    python3 - "$tmpzip" "$SHELL_DIR/.sdk/android-36/android.jar" <<'PY'
import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(src) as z:
    entry = next(n for n in z.namelist() if n.endswith("/android.jar"))
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with open(dst, "wb") as fh:
        fh.write(z.read(entry))
print(f"extracted {entry} -> {dst}", file=sys.stderr)
PY
    rm -f "$tmpzip"
    echo "$SHELL_DIR/.sdk/android-36/android.jar"
}

resolve_bundletool() {
    local jar="$SHELL_DIR/.sdk/bundletool-all-${BUNDLETOOL_VERSION}.jar"
    if [ -f "$jar" ]; then
        echo "$jar"
        return 0
    fi
    echo "Downloading bundletool ${BUNDLETOOL_VERSION}..." >&2
    mkdir -p "$SHELL_DIR/.sdk"
    curl -fsSL --retry 2 -o "$jar" "$BUNDLETOOL_URL" || fail "Download failed: $BUNDLETOOL_URL"
    echo "$jar"
}

ANDROID_JAR_RESOLVED="$(resolve_android_jar)"
BUNDLETOOL_JAR=""
if [ "$BUILD_AAB" = 1 ]; then
    BUNDLETOOL_JAR="$(resolve_bundletool)"
fi
[ -f "$SOURCE_ICON" ] || fail "Launcher icon source not found: $SOURCE_ICON"

# ------------------------------------------------------------------- build ---
echo "TripSplit Android build"
echo "  versionCode : $VERSION_CODE"
echo "  versionName : $VERSION_NAME"
echo "  server URL  : $SERVER_URL"
echo "  android.jar : $ANDROID_JAR_RESOLVED"
echo "  keystore    : $KEYSTORE (alias $KEY_ALIAS)"

rm -rf "$WORK_DIR"
mkdir -p "$WORK_DIR/res" "$WORK_DIR/src" "$WORK_DIR/classes" "$WORK_DIR/dex" "$OUT_DIR"

cp -R "$SHELL_DIR/res/." "$WORK_DIR/res/"
python3 "$ROOT/scripts/make-icons.py" "$SOURCE_ICON" "$WORK_DIR/res"
cp "$SHELL_DIR/AndroidManifest.xml" "$WORK_DIR/AndroidManifest.xml"
cp -R "$SHELL_DIR/src/." "$WORK_DIR/src/"

# Bake this build's server URL into the work copy (committed default unchanged).
python3 - "$WORK_DIR/src/com/tripsplit/app/ServerConfig.java" "$SERVER_URL" <<'PY'
import re, sys
path, url = sys.argv[1], sys.argv[2]
text = open(path).read()
updated = re.sub(r'SERVER_URL\s*=\s*"[^"]*"', 'SERVER_URL = "%s"' % url, text, count=1)
assert url in updated, "failed to set SERVER_URL"
open(path, "w").write(updated)
PY

aapt2 compile --dir "$WORK_DIR/res" -o "$WORK_DIR/res.zip"

# AAB needs the manifest/resource table in protobuf format; an APK needs the
# regular binary format. Same source, two link outputs.
PROTO_FLAG=""
LINK_OUT="$WORK_DIR/unsigned.apk"
if [ "$BUILD_AAB" = 1 ]; then
    PROTO_FLAG="--proto-format"
    LINK_OUT="$WORK_DIR/proto.apk"
fi
ASSETS_FLAG=()
if [ -d "$SHELL_DIR/assets" ]; then
    ASSETS_FLAG=(-A "$SHELL_DIR/assets")
fi
aapt2 link $PROTO_FLAG \
    -o "$LINK_OUT" \
    -I "$ANDROID_JAR_RESOLVED" \
    --manifest "$WORK_DIR/AndroidManifest.xml" \
    ${ASSETS_FLAG[@]+"${ASSETS_FLAG[@]}"} \
    --min-sdk-version 24 \
    --target-sdk-version 36 \
    --version-code "$VERSION_CODE" \
    --version-name "$VERSION_NAME" \
    "$WORK_DIR/res.zip"

mapfile -t JAVA_SOURCES < <(find "$WORK_DIR/src" -name '*.java' -type f | sort)
javac -cp "$ANDROID_JAR_RESOLVED" -d "$WORK_DIR/classes" "${JAVA_SOURCES[@]}"
# d8 (Termux package) only accepts files/jars, not class directories.
jar --create --file "$WORK_DIR/classes.jar" -C "$WORK_DIR/classes" .
d8 --min-api 24 --lib "$ANDROID_JAR_RESOLVED" --output "$WORK_DIR/dex" "$WORK_DIR/classes.jar"

# ------------------------------------------------------------- package: APK ---
if [ "$BUILD_AAB" = 0 ]; then
    python3 - "$WORK_DIR/unsigned.apk" "$WORK_DIR/with-dex.apk" "$WORK_DIR/dex/classes.dex" <<'PY'
import shutil, sys, zipfile
shutil.copyfile(sys.argv[1], sys.argv[2])
with zipfile.ZipFile(sys.argv[2], "a", zipfile.ZIP_DEFLATED) as z:
    z.write(sys.argv[3], "classes.dex")
PY

    python3 "$ROOT/scripts/zipalign.py" "$WORK_DIR/with-dex.apk" "$WORK_DIR/aligned.apk"

    OUT_APK="$OUT_DIR/${OUTPUT_STEM}.apk"
    TRIPSPLIT_STORE_PASS="$STORE_PASS" TRIPSPLIT_KEY_PASS="$KEY_PASS" \
        apksigner sign \
        --ks "$KEYSTORE" \
        --ks-pass env:TRIPSPLIT_STORE_PASS \
        --key-pass env:TRIPSPLIT_KEY_PASS \
        --ks-key-alias "$KEY_ALIAS" \
        --v1-signing-enabled true \
        --v2-signing-enabled true \
        --min-sdk-version 24 \
        --out "$OUT_APK" \
        "$WORK_DIR/aligned.apk"

    echo "--- verify ---"
    apksigner verify --verbose "$OUT_APK"
    # sed reads to EOF (unlike head), so pipefail cannot SIGPIPE here.
    SIGNER_SHA256="$(apksigner verify --print-certs "$OUT_APK" | grep -i 'SHA-256 digest' | sed -n '1p' | sed 's/.*: //')"
    BADGING="$(aapt2 dump badging "$OUT_APK" | sed -n '1p')"
    echo "badging: $BADGING"
    echo "signer SHA-256: $SIGNER_SHA256"
    case "$BADGING" in
        *"name='com.tripsplit.app'"*"versionCode='$VERSION_CODE'"*"versionName='$VERSION_NAME'"*) ;;
        *) fail "Unexpected badging (package/version mismatch): $BADGING" ;;
    esac

    echo "Built: $OUT_APK"
    echo "Install (first time, or over any older TripSplit): tap the APK, or 'adb install -r $OUT_APK'"
    exit 0
fi

# ------------------------------------------------------------- package: AAB ---
echo "Assembling proto-format base module..."
mkdir -p "$WORK_DIR/proto" \
         "$WORK_DIR/bundle/manifest" \
         "$WORK_DIR/bundle/dex" \
         "$WORK_DIR/bundle/res" \
         "$WORK_DIR/bundle/assets"
unzip -q "$WORK_DIR/proto.apk" -d "$WORK_DIR/proto"
cp "$WORK_DIR/proto/AndroidManifest.xml" "$WORK_DIR/bundle/manifest/AndroidManifest.xml"
cp "$WORK_DIR/proto/resources.pb" "$WORK_DIR/bundle/resources.pb"
cp -R "$WORK_DIR/proto/res/." "$WORK_DIR/bundle/res/"
if [ -d "$WORK_DIR/proto/assets" ]; then
    cp -R "$WORK_DIR/proto/assets/." "$WORK_DIR/bundle/assets/"
fi
cp "$WORK_DIR/dex/classes.dex" "$WORK_DIR/bundle/dex/classes.dex"
(cd "$WORK_DIR/bundle" && zip -q -r "$WORK_DIR/base.zip" .)

UNSIGNED_AAB="$WORK_DIR/unsigned.aab"
java -jar "$BUNDLETOOL_JAR" build-bundle --modules="$WORK_DIR/base.zip" --output="$UNSIGNED_AAB"

OUT_AAB="$OUT_DIR/${OUTPUT_STEM}.aab"
# AABs are JAR-signed; apksigner is for APKs and cannot sign a bundle.
TRIPSPLIT_STORE_PASS="$STORE_PASS" TRIPSPLIT_KEY_PASS="$KEY_PASS" \
    jarsigner \
    -keystore "$KEYSTORE" \
    -storepass:env TRIPSPLIT_STORE_PASS \
    -keypass:env TRIPSPLIT_KEY_PASS \
    -sigalg SHA256withRSA -digestalg SHA-256 \
    -signedjar "$OUT_AAB" "$UNSIGNED_AAB" "$KEY_ALIAS" >/dev/null

echo "--- verify ---"
java -jar "$BUNDLETOOL_JAR" validate --bundle="$OUT_AAB"
# Confirm Play can generate a correctly signed, API 36 APK from our bundle.
# --aapt2 is needed in Termux because bundletool's bundled aapt2 is x86_64.
java -jar "$BUNDLETOOL_JAR" build-apks \
    --bundle="$OUT_AAB" \
    --output="$WORK_DIR/verify.apks" \
    --overwrite \
    --aapt2="$(command -v aapt2)" \
    --ks="$KEYSTORE" \
    --ks-pass="pass:$STORE_PASS" \
    --ks-key-alias="$KEY_ALIAS" \
    --mode=universal
unzip -o -q "$WORK_DIR/verify.apks" -d "$WORK_DIR/verify-apks"
BADGING="$(aapt2 dump badging "$WORK_DIR/verify-apks/universal.apk" | sed -n '1,3p')"
SIGNER_SHA256="$(apksigner verify --print-certs "$WORK_DIR/verify-apks/universal.apk" | grep -i 'SHA-256 digest' | sed -n '1p' | sed 's/.*: //')"
echo "badging: $BADGING"
echo "signer SHA-256: $SIGNER_SHA256"
case "$BADGING" in
    *"name='com.tripsplit.app'"*"versionCode='$VERSION_CODE'"*"versionName='$VERSION_NAME'"*"targetSdkVersion:'36'"*) ;;
    *) fail "Unexpected badging (package/version/target mismatch): $BADGING" ;;
esac

echo "Built: $OUT_AAB"
echo "Upload this .aab to Google Play Console (new apps require AAB + Play App Signing)."
