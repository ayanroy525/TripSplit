#!/usr/bin/env bash
# Build the native Android client (android-native/) with the shared signing key.
#
# Usage:
#   scripts/build-android-native.sh            # signed APK
#   scripts/build-android-native.sh --aab      # signed Play App Bundle
#   scripts/build-android-native.sh --bump     # bump versionCode, then build
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NATIVE_DIR="$ROOT/android-native"
VERSION_NAME="$(grep -E '^VERSION_NAME=' "$NATIVE_DIR/version.properties" | head -n 1 | cut -d= -f2-)"

TRIPSPLIT_ANDROID_DIR="$NATIVE_DIR" \
TRIPSPLIT_OUTPUT_NAME="TripSplitNative-v${VERSION_NAME}" \
    exec bash "$ROOT/scripts/build-android-apk.sh" "$@"
