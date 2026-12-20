#!/bin/sh
# Builds Hogs.app into ~/Applications, signed with $SIGN_ID (default "Developer ID Application"; "-" = ad-hoc), and runs a self-check.
set -e
cd "$(dirname "$0")"
APP="$HOME/Applications/Hogs.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
# -swift-version 5: lenient concurrency checks; the app is a single small file.
swiftc -O -parse-as-library -swift-version 5 -target arm64-apple-macos13.0 main.swift -o "$APP/Contents/MacOS/Hogs"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.hogs</string>
<key>CFBundleName</key><string>Hogs</string>
<key>CFBundleExecutable</key><string>Hogs</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1</string>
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
echo "built $APP"
