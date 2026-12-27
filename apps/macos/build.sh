#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
VERSION="${KARAKEEP_MACOS_VERSION:-1.17.0}"
BUILD="${KARAKEEP_MACOS_BUILD:-1}"
APP_NAME="Karakeep"
OUT_DIR="$SCRIPT_DIR/dist"
APP_DIR="$OUT_DIR/$APP_NAME.app"
SRC="$SCRIPT_DIR/Sources/KarakeepMac/main.swift"
ICON_SRC="$REPO_ROOT/apps/mobile/assets/icon.png"

rm -rf "$OUT_DIR"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources"

echo "Compiling $APP_NAME $VERSION ($BUILD)..."
ARM_BIN="$OUT_DIR/karakeep-arm64"
X64_BIN="$OUT_DIR/karakeep-x86_64"
xcrun swiftc -O -parse-as-library -swift-version 5 -target arm64-apple-macos13.0 -framework Cocoa -framework WebKit "$SRC" -o "$ARM_BIN"
if xcrun swiftc -O -parse-as-library -swift-version 5 -target x86_64-apple-macos13.0 -framework Cocoa -framework WebKit "$SRC" -o "$X64_BIN"; then
  lipo -create "$ARM_BIN" "$X64_BIN" -output "$APP_DIR/Contents/MacOS/$APP_NAME"
else
  echo "x86_64 macOS SDK unavailable; building arm64-only app."
  cp "$ARM_BIN" "$APP_DIR/Contents/MacOS/$APP_NAME"
fi
rm -f "$ARM_BIN" "$X64_BIN"
chmod +x "$APP_DIR/Contents/MacOS/$APP_NAME"

if [[ -f "$ICON_SRC" ]]; then
  ICONSET="$OUT_DIR/AppIcon.iconset"
  mkdir -p "$ICONSET"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$ICON_SRC" --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
    double=$((size * 2))
    sips -z "$double" "$double" "$ICON_SRC" --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$APP_DIR/Contents/Resources/AppIcon.icns"
  rm -rf "$ICONSET"
fi

sed -e "s/__VERSION__/$VERSION/g" -e "s/__BUILD__/$BUILD/g" "$SCRIPT_DIR/Info.plist" > "$APP_DIR/Contents/Info.plist"

codesign --force --deep --sign - "$APP_DIR" >/dev/null

STAGE="$OUT_DIR/dmg-root"
mkdir -p "$STAGE"
cp -R "$APP_DIR" "$STAGE/"
ln -s /Applications "$STAGE/Applications"

DMG="$OUT_DIR/karakeep-macos.dmg"
hdiutil create -volname "$APP_NAME" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null
rm -rf "$STAGE"
rm -rf "$APP_DIR"

echo "Built: $DMG"
