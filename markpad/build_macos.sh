#!/bin/sh
# Builds build/Markpad.app and its installer build/Markpad-VERSION.pkg, both signed. `./build_macos.sh 0.2.0` sets that version first.
# Env: SIGN_ID (default "Developer ID Application"; build_macos_dev.sh passes "-": ad-hoc, no installer), NOTARY_PROFILE (also has Apple notarize the .pkg).
set -eu
cd "$(dirname "$0")"
APP="${APP:-build/Markpad.app}"
if ps -axww -o comm= | grep -qxF "$PWD/$APP/Contents/MacOS/Markpad"; then echo "Markpad is open: quit it and run this again." >&2; exit 1; fi
[ $# -eq 0 ] || (cd web && npm version "$1" --no-git-tag-version --allow-same-version)
VERSION=$(node -p 'require("./web/package.json").version')   # single source: package.json
[ web/node_modules/.package-lock.json -nt web/package-lock.json ] || (cd web && npm ci --ignore-scripts --legacy-peer-deps)
(cd web && node build.mjs)
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp -R web/dist "$APP/Contents/Resources/web"
cp app/Info.plist "$APP/Contents/Info.plist"
mkdir "$APP/Contents/Resources/pl.lproj"   # Polish is in Info.plist and in the code
cp -R app/en.lproj "$APP/Contents/Resources/"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$APP/Contents/Info.plist"
plutil -replace CFBundleVersion -string "$VERSION" "$APP/Contents/Info.plist"
cp app/Markpad.icns "$APP/Contents/Resources/"
swiftc -O -swift-version 5 -target arm64-apple-macos15.0 app/*.swift -o "$APP/Contents/MacOS/Markpad"

ID="${SIGN_ID:-Developer ID Application}"
if [ "$ID" = "-" ]; then
    codesign --force -s - "$APP"
    echo "Done: $PWD/$APP $VERSION (development build, no certificate, no installer)"
    exit 0
fi
codesign --force --options runtime --timestamp -s "$ID" "$APP"
codesign --verify --strict "$APP"

# the installer, as for Starligner: into /Applications, never over a copy found elsewhere, refused while Markpad runs
PKG="build/Markpad-$VERSION.pkg"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/root"
ditto "$APP" "$TMP/root/Markpad.app"
pkgbuild --quiet --analyze --root "$TMP/root" "$TMP/component.plist"
plutil -replace 0.BundleIsRelocatable -bool NO "$TMP/component.plist"
pkgbuild --quiet --root "$TMP/root" --component-plist "$TMP/component.plist" --install-location /Applications \
    --identifier local.markpad --version "$VERSION" "$TMP/component.pkg"
sed "s|@VERSION@|$VERSION|g" app/distribution.xml > "$TMP/distribution.xml"
productbuild --quiet --distribution "$TMP/distribution.xml" --package-path "$TMP" \
    --sign "${SIGN_PKG:-Developer ID Installer}" --timestamp "$PKG"

if [ -n "${NOTARY_PROFILE:-}" ]; then
    xcrun notarytool submit "$PKG" --keychain-profile "$NOTARY_PROFILE" --wait | tee "$TMP/notary.txt"
    grep -q 'status: Accepted' "$TMP/notary.txt" || { echo "notarization not accepted; see xcrun notarytool log <id>" >&2; exit 1; }
    for i in 1 2 3 4 5; do   # the ticket can take a while to appear
        xcrun stapler staple "$PKG" && break
        [ "$i" = 5 ] && exit 1
        sleep 30
    done
fi
echo "Done: $PWD/$APP $VERSION and $PWD/$PKG"
