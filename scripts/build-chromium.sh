#!/usr/bin/env bash
set -euo pipefail

export PATH="${DEPOT_TOOLS_DIR:-/Volumes/MyPassport/depot_tools}:$PATH"
CHROMIUM_SRC="${CHROMIUM_SRC:-/Volumes/MyPassport/chromium/src}"
OUT_DIR="${OUT_DIR:-out/Release}"

cd "$CHROMIUM_SRC"

echo "==> [1/2] Generating Ninja files ($OUT_DIR)..."
gn gen "$OUT_DIR"

echo "==> [2/2] Compiling StealthBrowser (Chromium arm64 Release, 16GB RAM optimized)..."
caffeinate -i autoninja -C "$OUT_DIR" -j 8 chrome

APP_BUNDLE="$CHROMIUM_SRC/$OUT_DIR/StealthBrowser.app"
if [ ! -d "$APP_BUNDLE" ]; then
  APP_BUNDLE="$CHROMIUM_SRC/$OUT_DIR/Chromium.app"
fi

# Clean up any leftover legacy bundled extension directory
rm -rf "$APP_BUNDLE/Contents/Resources/stealth-extension"

echo "✅ Done! Built app: $APP_BUNDLE"
