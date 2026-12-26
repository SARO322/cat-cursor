#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MACOS_DIR="$ROOT_DIR/macos"
WEB_DIR="$ROOT_DIR/web"
DIST_DIR="$ROOT_DIR/dist"
APP_NAME="CatCursor"
APP_BUNDLE="$DIST_DIR/${APP_NAME}.app"
DMG_PATH="$DIST_DIR/${APP_NAME}.dmg"

echo "==> Building universal macOS binary (arm64 + x86_64)..."
cd "$MACOS_DIR"
swift build -c release --arch arm64 --arch x86_64

BIN_PATH="$(swift build -c release --arch arm64 --arch x86_64 --show-bin-path)/${APP_NAME}"
if [[ ! -f "$BIN_PATH" ]]; then
  echo "Error: compiled binary not found at $BIN_PATH" >&2
  exit 1
fi

echo "==> Assembling ${APP_NAME}.app bundle..."
rm -rf "$DIST_DIR"
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources/web"

cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/${APP_NAME}"
chmod +x "$APP_BUNDLE/Contents/MacOS/${APP_NAME}"
cp "$MACOS_DIR/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
if [[ -f "$ROOT_DIR/VERSION" ]]; then
  APP_VER="$(tr -d '[:space:]' < "$ROOT_DIR/VERSION")"
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VER" "$APP_BUNDLE/Contents/Info.plist"
fi
cp -R "$WEB_DIR/"* "$APP_BUNDLE/Contents/Resources/web/"

echo "==> Generating AppIcon.icns..."
ICONSET_DIR="$DIST_DIR/AppIcon.iconset"
mkdir -p "$ICONSET_DIR"
ICON_PNG="$DIST_DIR/icon_1024.png"

swift - "$ICON_PNG" <<'SWIFT'
import AppKit
let outPath = CommandLine.arguments[1]
let size = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: size,
    pixelsHigh: size,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

// Rounded squircle paper background
let bg = NSBezierPath(roundedRect: NSRect(x: 48, y: 48, width: 928, height: 928), xRadius: 210, yRadius: 210)
NSColor(calibratedRed: 0.965, green: 0.965, blue: 0.953, alpha: 1.0).setFill()
bg.fill()
NSColor(calibratedRed: 0.84, green: 0.84, blue: 0.82, alpha: 1.0).setStroke()
bg.lineWidth = 14
bg.stroke()

// Cat silhouette
let cat = NSBezierPath()
cat.move(to: NSPoint(x: 240, y: 580))
cat.line(to: NSPoint(x: 255, y: 830))
cat.line(to: NSPoint(x: 430, y: 690))
cat.line(to: NSPoint(x: 594, y: 690))
cat.line(to: NSPoint(x: 769, y: 830))
cat.line(to: NSPoint(x: 784, y: 580))
cat.curve(to: NSPoint(x: 512, y: 200),
          controlPoint1: NSPoint(x: 845, y: 360),
          controlPoint2: NSPoint(x: 720, y: 200))
cat.curve(to: NSPoint(x: 240, y: 580),
          controlPoint1: NSPoint(x: 304, y: 200),
          controlPoint2: NSPoint(x: 179, y: 360))
cat.close()
NSColor(calibratedRed: 0.05, green: 0.05, blue: 0.05, alpha: 1.0).setFill()
cat.fill()

// Amber eyes
NSColor(calibratedRed: 0.914, green: 0.710, blue: 0.227, alpha: 1.0).setFill()
NSBezierPath(ovalIn: NSRect(x: 342, y: 420, width: 112, height: 112)).fill()
NSBezierPath(ovalIn: NSRect(x: 570, y: 420, width: 112, height: 112)).fill()

// Pupils
NSColor(calibratedRed: 0.04, green: 0.04, blue: 0.04, alpha: 1.0).setFill()
NSBezierPath(ovalIn: NSRect(x: 378, y: 436, width: 42, height: 80)).fill()
NSBezierPath(ovalIn: NSRect(x: 606, y: 436, width: 42, height: 80)).fill()

NSGraphicsContext.restoreGraphicsState()
let data = rep.representation(using: .png, properties: [:])!
try data.write(to: URL(fileURLWithPath: outPath))
SWIFT

for sz in 16 32 128 256 512; do
  sips -z "$sz" "$sz" "$ICON_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null
  sz2=$((sz * 2))
  sips -z "$sz2" "$sz2" "$ICON_PNG" --out "$ICONSET_DIR/icon_${sz}x${sz}@2x.png" >/dev/null
done

iconutil -c icns "$ICONSET_DIR" -o "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET_DIR" "$ICON_PNG"

echo "==> Ad-hoc signing ${APP_NAME}.app..."
codesign --force --deep --sign - "$APP_BUNDLE"

echo "==> Packaging ${DMG_PATH}..."
STAGING_DIR="$DIST_DIR/dmg-staging"
mkdir -p "$STAGING_DIR"
cp -R "$APP_BUNDLE" "$STAGING_DIR/"
ln -s /Applications "$STAGING_DIR/Applications"

hdiutil create -volname "Cat Cursor" \
  -srcfolder "$STAGING_DIR" \
  -ov -format UDZO \
  "$DMG_PATH"

rm -rf "$STAGING_DIR"

echo "==> Creating zip archive for easy sharing..."
ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$DIST_DIR/${APP_NAME}.app.zip"

echo ""
echo "Done!"
echo "  App: $APP_BUNDLE"
echo "  DMG: $DMG_PATH"
echo "  Zip: $DIST_DIR/${APP_NAME}.app.zip"
