#!/bin/sh
# Builds desktop/dist/Markpad-VERSION-linux-x64.deb, unsigned. Run on Linux x64. `./build_linux.sh 0.2.0` sets that version first.
set -eu
cd "$(dirname "$0")"
[ $# -eq 0 ] || (cd web && npm version "$1" --no-git-tag-version --allow-same-version)
VERSION=$(node -p 'require("./web/package.json").version')   # single source: package.json
[ -d web/node_modules ] || (cd web && npm ci --ignore-scripts --legacy-peer-deps)
(cd web && node build.mjs)
[ -d desktop/node_modules ] || (cd desktop && npm ci)
cd desktop
node --test
rm -rf dist
npx --no-install electron-builder --linux --x64 --publish never "-c.extraMetadata.version=$VERSION"
PKG="$PWD/dist/Markpad-$VERSION-linux-x64.deb"
[ -f "$PKG" ]
echo "Gotowe: $PKG"
