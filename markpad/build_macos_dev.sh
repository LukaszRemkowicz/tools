#!/bin/sh
# Work build: build/dev/Markpad.app without the certificate and without the installer. run_macos.sh also opens it; the release is build_macos.sh.
APP=build/dev/Markpad.app SIGN_ID=- exec "$(dirname "$0")/build_macos.sh" "$@"
