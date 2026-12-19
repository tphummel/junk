#!/bin/bash
# Builds build/StampShot.app. Run on a Mac with Xcode or the Swift toolchain.
# Set SIGN_IDENTITY to a stable code-signing identity so the Screen Recording
# permission survives rebuilds; the default ad-hoc signature changes every build.
# Set ARCHS="arm64 x86_64" for a universal binary (the release workflow does).
# A SIGN_IDENTITY starting with "Developer ID Application" also turns on the
# hardened runtime and a secure timestamp, which notarization requires.
set -euo pipefail
cd "$(dirname "$0")"

args=(-c release)
for arch in ${ARCHS:-}; do args+=(--arch "$arch"); done
swift build "${args[@]}"
BIN="$(swift build "${args[@]}" --show-bin-path)/StampShot"

APP=build/StampShot.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/StampShot"
cp bundle/Info.plist "$APP/Contents/Info.plist"
cp bundle/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
IDENTITY="${SIGN_IDENTITY:--}"
sign=(codesign --force --sign "$IDENTITY")
case "$IDENTITY" in
  "Developer ID Application"*)
    sign+=(--options runtime --timestamp --entitlements bundle/StampShot.entitlements) ;;
esac
"${sign[@]}" "$APP"
codesign --verify --strict "$APP"

echo "Built $APP"
echo "Run it with: open $APP"
