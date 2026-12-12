#!/bin/bash
# Builds build/StampShot.app. Run on a Mac with Xcode or the Swift toolchain.
# Set SIGN_IDENTITY to a stable code-signing identity so the Screen Recording
# permission survives rebuilds; the default ad-hoc signature changes every build.
set -euo pipefail
cd "$(dirname "$0")"

swift build -c release

APP=build/StampShot.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp .build/release/StampShot "$APP/Contents/MacOS/StampShot"
cp bundle/Info.plist "$APP/Contents/Info.plist"
cp bundle/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
codesign --force --sign "${SIGN_IDENTITY:--}" "$APP"

echo "Built $APP"
echo "Run it with: open $APP"
