#!/usr/bin/env bash
set -euo pipefail

# 打包 Chromium 内核版 StealthBrowser（不上架 App Store，不做 Developer ID
# 签名/公证）。把已编译的 .app 包成带自定义背景和图标排布的 DMG。
#
# 可用环境变量覆盖：
#   CHROMIUM_APP  已编译的 .app 路径
#   VERSION       产品版本（默认 2.0.0，与内置更新检查保持一致）
#   OUT_DIR       输出目录（默认项目下 release/）

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_SRC="${CHROMIUM_APP:-/Volumes/MyPassport/chromium/src/out/Release/StealthBrowser.app}"
VERSION="${VERSION:-2.0.0}"
OUT_DIR="${OUT_DIR:-$ROOT_DIR/release}"
BACKGROUND="$ROOT_DIR/assets/dmg/background.png"
VOLUME_ICON="$ROOT_DIR/assets/icon.icns"
DMG_PYTHON="${DMG_PYTHON:-python3}"
DMGBUILD_PATH="${DMGBUILD_PATH:-/tmp/stealthbrowser-dmgbuild}"

if [ ! -d "$APP_SRC" ]; then
  echo "Error: app bundle not found at $APP_SRC" >&2
  echo "Build it first with: bash scripts/build-chromium.sh" >&2
  exit 1
fi

if ! PYTHONPATH="$DMGBUILD_PATH${PYTHONPATH:+:$PYTHONPATH}" \
    "$DMG_PYTHON" -c "import dmgbuild" >/dev/null 2>&1; then
  echo "==> Installing dmgbuild layout helper into $DMGBUILD_PATH"
  "$DMG_PYTHON" -m pip install --quiet --target "$DMGBUILD_PATH" dmgbuild
fi

ARCH="$(lipo -archs "$APP_SRC/Contents/MacOS/StealthBrowser" | awk '{print $1}')"
DMG="$OUT_DIR/StealthBrowser-${VERSION}-${ARCH}.dmg"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/stealthbrowser-dmg.XXXXXX")"
trap 'rm -rf "$STAGE" "${MOUNT_DIR:-}"' EXIT

ditto "$APP_SRC" "$STAGE/StealthBrowser.app"

# 安装包里的 .app 只展示产品版本；Chromium 内核版本仍在 chrome://version 查看。
PLIST="$STAGE/StealthBrowser.app/Contents/Info.plist"
for KEY in CFBundleShortVersionString CFBundleVersion; do
  /usr/libexec/PlistBuddy -c "Set :$KEY $VERSION" "$PLIST" 2>/dev/null || \
    /usr/libexec/PlistBuddy -c "Add :$KEY string $VERSION" "$PLIST"
done

mkdir -p "$OUT_DIR"
rm -f "$DMG"
echo "==> Creating styled DMG: $DMG"
PYTHONPATH="$DMGBUILD_PATH${PYTHONPATH:+:$PYTHONPATH}" \
  "$DMG_PYTHON" "$ROOT_DIR/scripts/build-dmg.py" \
  --app "$STAGE/StealthBrowser.app" \
  --background "$BACKGROUND" \
  --icon "$VOLUME_ICON" \
  --dmg "$DMG" \
  --volume-name "StealthBrowser $VERSION" >/dev/null
hdiutil verify "$DMG" >/dev/null

echo "✅ Done! Installer: $DMG"
ls -lh "$DMG"
