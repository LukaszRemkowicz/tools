#!/bin/sh
# Builds seestar-sky-map.app (universal) in a temporary folder and, with NOTARY_PROFILE, ~/Downloads/seestar-sky-map-VERSION.pkg
# for GitHub Releases. Nothing is written into the project. Env: SIGN_ID (default "Developer ID Application", "-" = ad-hoc), NOTARY_PROFILE.
set -e
cd "$(dirname "$0")"
VERSION="$(sed -n 's/^let appVersion = "\(.*\)".*/\1/p' ../seestar-sky-map.swift)"   # single source: the Swift file
[ -n "$VERSION" ] || { echo "no version in seestar-sky-map.swift" >&2; exit 1; }
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
APP="$TMP/seestar-sky-map.app"
for arch in arm64 x86_64; do
    swiftc -O -target "$arch-apple-macos13.0" ../seestar-sky-map.swift -o "$TMP/$arch"
done
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
lipo -create "$TMP/arm64" "$TMP/x86_64" -output "$APP/Contents/MacOS/seestar-sky-map"
cp AppIcon.icns "$APP/Contents/Resources/"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.seestar.skymap</string>
<key>CFBundleName</key><string>seestar-sky-map</string>
<key>CFBundleDisplayName</key><string>seestar-sky-map</string>
<key>CFBundleExecutable</key><string>seestar-sky-map</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$VERSION</string>
<key>CFBundleVersion</key><string>$VERSION</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
ID="${SIGN_ID:-Developer ID Application}"
if [ "$ID" != "-" ] && security find-identity -v -p codesigning | grep -q "$ID"; then
    codesign --force --options runtime --timestamp -s "$ID" "$APP"
else
    echo "warning: no signing identity '$ID', signing ad-hoc" >&2
    codesign --force -s - "$APP"
fi
if [ -n "$NOTARY_PROFILE" ]; then
    ditto -c -k --keepParent "$APP" "$TMP/app.zip"
    xcrun notarytool submit "$TMP/app.zip" --keychain-profile "$NOTARY_PROFILE" --wait | tee "$TMP/notary.txt"
    grep -q 'status: Accepted' "$TMP/notary.txt" || { echo "notarization not accepted; see xcrun notarytool log <id>" >&2; exit 1; }
    for i in 1 2 3 4 5; do   # the ticket can take a while to appear
        xcrun stapler staple "$APP" && break
        [ "$i" = 5 ] && exit 1
        sleep 30
    done
    xcrun stapler validate "$APP"
    spctl -a -vv -t exec "$APP"
    # installer for GitHub Releases, as in ../image_download: installs the app into /Applications
    PKG="$HOME/Downloads/seestar-sky-map-$VERSION.pkg"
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
else
    echo "not notarized: set NOTARY_PROFILE"
fi
"$APP/Contents/MacOS/seestar-sky-map" --selftest
lipo -archs "$APP/Contents/MacOS/seestar-sky-map"
echo "app built and checked; it goes away with the temporary folder"
