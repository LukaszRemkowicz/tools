#!/bin/sh
# Runs the current sources without building a package. Files to open may follow.
set -eu
DIR=$(cd "$(dirname "$0")" && pwd)
[ "$DIR/web/node_modules/.package-lock.json" -nt "$DIR/web/package-lock.json" ] || (cd "$DIR/web" && npm ci --ignore-scripts --legacy-peer-deps)
[ "$DIR/desktop/node_modules/.package-lock.json" -nt "$DIR/desktop/package-lock.json" ] || (cd "$DIR/desktop" && npm ci)
(cd "$DIR/web" && node build.mjs)
exec "$DIR/desktop/node_modules/.bin/electron" "$DIR/desktop" "$@"
