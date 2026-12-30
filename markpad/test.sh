#!/bin/sh
# All tests, one after another: never two copies of the app at once. Nothing shows up on screen. `./test.sh --corpus` also reads the .md files in ~/Projects.
set -u
cd "$(dirname "$0")"
APP="$PWD/build/dev/Markpad.app/Contents/MacOS/Markpad"
# never rebuild an app that exists: it may be the one in use
[ -x "$APP" ] || ./build_macos_dev.sh || exit 1
# a build older than its safeguards must not run
[ "$APP" -nt app/TestGuard.swift ] || { echo "The app is older than app/TestGuard.swift: quit Markpad, then ./build_macos_dev.sh"; exit 1; }
OUT=$(mktemp -d "${TMPDIR:-/tmp}/markpad-test.XXXXXX") || exit 1
# TMPDIR ends with "/", and a "//" in the path once took the whole Mac down (see app/TestGuard.swift)
OUT=$(cd "$OUT" && pwd -P) || exit 1
export MARKPAD_TMP="$OUT"

# macOS has no `timeout`; the alarm survives exec
limit() { perl -e 'alarm shift; exec @ARGV or die "$!\n"' "$@"; }

ui() {
    mkdir -p "$OUT/$1/snap" "$OUT/$1/export"
    cp testdata/* "$OUT/$1/"
    MARKPAD_SNAPSHOTS="$OUT/$1/snap" MARKPAD_EXPORTS="$OUT/$1/export" \
        limit 140 "$APP" --selftest-ui "$OUT/$1/sample.md" $2 -AppleLanguages "(pl)"
}

# other work on this Mac goes first: wait up to 20 minutes in all for free memory
patience=1200
calm() {
    quiet=0
    while [ $quiet -lt 3 ] && [ $patience -gt 0 ]; do
        if [ "$(sysctl -n kern.memorystatus_vm_pressure_level)" = 1 ]; then quiet=$((quiet + 1)); else quiet=0; fi
        patience=$((patience - 1))
        sleep 1
    done
}

failed=0
run() {
    name=$1
    shift
    while :; do
        calm
        "$@" > "$OUT/$name.log" 2>&1
        status=$?
        grep -q '^FAIL guard: the Mac is short of memory' "$OUT/$name.log" && [ $patience -gt 0 ] || break
        rm -rf "${OUT:?}/$name"
    done
    [ $status -eq 0 ] || failed=1
    echo "$name: exit $status, $(grep -c '^ok' "$OUT/$name.log") ok"
    grep -E '^FAIL|AssertionError|Fatal error' "$OUT/$name.log"
}
npm_test() { (cd web && limit 300 npm test -- "$@"); }

run npm npm_test "$@"
run selftest limit 110 "$APP" --selftest
run ui ui ui ""
run repairs ui repairs --repairs
run themes ui themes --themes
run options ui options --options
echo "logs and snapshots: $OUT"
exit $failed
