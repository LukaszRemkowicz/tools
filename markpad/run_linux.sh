#!/bin/sh
# Runs the current sources without building a package. Files to open may follow.
set -eu
DIR=$(cd "$(dirname "$0")" && pwd)
[ -d "$DIR/web/node_modules" ] || (cd "$DIR/web" && npm ci --ignore-scripts --legacy-peer-deps)
[ -d "$DIR/desktop/node_modules" ] || (cd "$DIR/desktop" && npm ci)
(cd "$DIR/web" && node build.mjs)
exec "$DIR/desktop/node_modules/.bin/electron" "$DIR/desktop" "$@"
