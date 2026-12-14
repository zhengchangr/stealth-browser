#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="StealthBrowser"
DIST_DIR="$ROOT_DIR/dist"
APP_BUNDLE="$DIST_DIR/${APP_NAME}.app"
ELECTRON_APP="$ROOT_DIR/node_modules/electron/dist/Electron.app"

if [ ! -d "$ELECTRON_APP" ]; then
  echo "Error: Electron.app not found at $ELECTRON_APP" >&2
  exit 1
fi

rm -rf "$APP_BUNDLE"
mkdir -p "$DIST_DIR"

# Copy Electron.app preserving all macOS symlinks and permissions
cp -a "$ELECTRON_APP" "$APP_BUNDLE"

# Remove default Electron app archive and copy our application sources
rm -rf "$APP_BUNDLE/Contents/Resources/default_app.asar"
mkdir -p "$APP_BUNDLE/Contents/Resources/app"
cp "$ROOT_DIR/package.json" "$APP_BUNDLE/Contents/Resources/app/"
cp -R "$ROOT_DIR/src" "$APP_BUNDLE/Contents/Resources/app/"
if [ -d "$ROOT_DIR/assets" ]; then
  cp -R "$ROOT_DIR/assets" "$APP_BUNDLE/Contents/Resources/app/"
fi

# Install custom macOS app icon
PLIST="$APP_BUNDLE/Contents/Info.plist"
if [ -f "$ROOT_DIR/assets/icon.icns" ]; then
  rm -f "$APP_BUNDLE/Contents/Resources/electron.icns"
  cp "$ROOT_DIR/assets/icon.icns" "$APP_BUNDLE/Contents/Resources/app.icns"
  /usr/libexec/PlistBuddy -c "Set :CFBundleIconFile app.icns" "$PLIST" 2>/dev/null || \
    /usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string app.icns" "$PLIST"
fi

# Update Info.plist metadata
/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName StealthBrowser" "$PLIST" 2>/dev/null || \
  /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string StealthBrowser" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleName StealthBrowser" "$PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.stealth.privacybrowser" "$PLIST" 2>/dev/null || true

# Ad-hoc sign the bundle and refresh Finder icon cache
codesign --force --deep --sign - "$APP_BUNDLE" >/dev/null 2>&1 || true
touch "$APP_BUNDLE"

echo "Built standalone macOS app: $APP_BUNDLE"
