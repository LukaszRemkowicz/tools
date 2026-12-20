#!/bin/sh
# Builds Hogs.app (universal) into ~/Applications, signed with $SIGN_ID (default "Developer ID Application"; "-" = ad-hoc),
# and runs a self-check. With NOTARY_PROFILE it also notarizes the app and leaves ~/Downloads/Hogs-VERSION.pkg for GitHub Releases.
set -e
cd "$(dirname "$0")"
VERSION=0.1
APP="$HOME/Applications/Hogs.app"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
# -swift-version 5: lenient concurrency checks; the app is a single small file.
for arch in arm64 x86_64; do
    swiftc -O -parse-as-library -swift-version 5 -target "$arch-apple-macos13.0" main.swift -o "$TMP/$arch"
done
lipo -create "$TMP/arm64" "$TMP/x86_64" -output "$APP/Contents/MacOS/Hogs"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.hogs</string>
<key>CFBundleName</key><string>Hogs</string>
<key>CFBundleExecutable</key><string>Hogs</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$VERSION</string>
<key>CFBundleVersion</key><string>$VERSION</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
ID="${SIGN_ID:-Developer ID Application}"
if [ "$ID" != "-" ] && security find-identity -v -p codesigning | grep -q "$ID"; then
    codesign --force --options runtime --timestamp -s "$ID" "$APP"
else
    echo "warning: no signing identity '$ID', signing ad-hoc" >&2
    codesign --force -s - "$APP"
fi
codesign --verify --strict "$APP"
"$APP/Contents/MacOS/Hogs" --dump >/dev/null
if [ -n "$NOTARY_PROFILE" ]; then
    ditto -c -k --keepParent "$APP" "$TMP/app.zip"
    xcrun notarytool submit "$TMP/app.zip" --keychain-profile "$NOTARY_PROFILE" --wait | tee "$TMP/notary.txt"
    grep -q 'status: Accepted' "$TMP/notary.txt" || { echo "notarization not accepted; see xcrun notarytool log <id>" >&2; exit 1; }
    for i in 1 2 3 4 5; do   # the ticket can take a while to appear
        xcrun stapler staple "$APP" && break
        [ "$i" = 5 ] && exit 1
        sleep 30
    done
    spctl -a -vv -t exec "$APP"
    # installer for GitHub Releases: installs the app into /Applications
    PKG="$HOME/Downloads/Hogs-$VERSION.pkg"
    PKG_ID="${SIGN_PKG:-$(security find-identity -v | sed -n 's/.*"\(Developer ID Installer[^"]*\)".*/\1/p' | head -1)}"
    [ -n "$PKG_ID" ] || { echo "no Developer ID Installer certificate" >&2; exit 1; }
    productbuild --component "$APP" /Applications --sign "$PKG_ID" --timestamp "$PKG"
    xcrun notarytool submit "$PKG" --keychain-profile "$NOTARY_PROFILE" --wait | tee "$TMP/notary.txt"
    grep -q 'status: Accepted' "$TMP/notary.txt" || { echo "pkg notarization not accepted" >&2; exit 1; }
    for i in 1 2 3 4 5; do
        xcrun stapler staple "$PKG" && break
        [ "$i" = 5 ] && exit 1
        sleep 30
    done
    spctl -a -vv -t install "$PKG"
    echo "built $PKG"
fi
lipo -archs "$APP/Contents/MacOS/Hogs"
echo "built $APP"
