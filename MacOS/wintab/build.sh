#!/bin/bash
# Builds build/WinTab.app; "./build.sh install" also copies it to ~/Applications.
set -euo pipefail
cd "$(dirname "$0")"
APP=build/WinTab.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
swiftc -O main.swift -o "$APP/Contents/MacOS/WinTab" -F /System/Library/PrivateFrameworks -framework SkyLight
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.wintab</string>
<key>CFBundleName</key><string>WinTab</string>
<key>CFBundleExecutable</key><string>WinTab</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
# A stable certificate keeps the permission grants across rebuilds; ad-hoc ("-") loses them every time.
ID="${SIGN_ID:-$(security find-identity -v -p codesigning | awk '$1 == "1)" {print $2}')}"
if [ -z "$ID" ]; then
    ID=-
    echo "warning: no signing identity, using ad-hoc; permissions will be lost on every rebuild" >&2
fi
codesign -s "$ID" -f "$APP"
"$APP/Contents/MacOS/WinTab" --selftest
if [ "${1:-}" = install ]; then
    mkdir -p "$HOME/Applications"
    rm -rf "$HOME/Applications/WinTab.app"
    cp -R "$APP" "$HOME/Applications/"
    echo "installed ~/Applications/WinTab.app"
fi
echo "built $APP"
