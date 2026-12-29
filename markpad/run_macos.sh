#!/bin/sh
# Runs the current sources, for looking at a change: no certificate, no installer, build/Markpad.app is left alone.
set -eu
cd "$(dirname "$0")"
running() { pgrep -f "^$PWD/build/.*Markpad.app/Contents/MacOS/Markpad" > /dev/null; }
# one Markpad at a time: two would share the settings and the unsaved documents
if running; then
    osascript -e 'tell application id "local.markpad" to quit' > /dev/null || true
    for i in 1 2 3 4 5; do running || break; sleep 1; done
    if running; then echo "Markpad is still open: quit it and run this again." >&2; exit 1; fi
fi
./build_macos_dev.sh
open -n build/dev/Markpad.app
