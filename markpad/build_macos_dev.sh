#!/bin/sh
# Work build: build/Markpad.app without the certificate and without the installer. The release is build_macos.sh.
SIGN_ID=- exec "$(dirname "$0")/build_macos.sh" "$@"
