# Hogs

Menu bar app that shows what is slowing the Mac down: load average, swap use and the processes eating the most memory or CPU, with a **Kill** button.

The menu bar shows `⚡︎<load>  ⇄<swap %>`. Click it for the list:

- top 15 processes, sorted by **Memory** or **CPU**; memory is the real footprint (as in Activity Monitor), swapped-out memory included;
- identical siblings (same name, same parent) collapse into one row, e.g. `python ×13` with summed CPU, so a parallel test run shows up as one big hog;
- each row shows the parent process and a **Claude Code** tag when a Claude Code session started it;
- **Kill** asks first, then sends TERM to the process and all its children and KILL to whatever is still alive 3 s later.

It refreshes every 5 s. It cannot kill root/system processes (no admin rights) and says so.

## Build and run

```sh
./build.sh                    # builds ~/Applications/Hogs.app, signs it, runs a self-check
open ~/Applications/Hogs.app
```

Signs with "Developer ID Application" (hardened runtime) if that certificate is in the keychain, otherwise ad-hoc. Another certificate: `SIGN_ID="…" ./build.sh`. It needs no extra permissions.

Terminal check without the UI:

```sh
~/Applications/Hogs.app/Contents/MacOS/Hogs --dump   # swap and top 10 by memory
```

Quit: open the list → **Quit**.

## Uninstall

```sh
pkill -x Hogs
rm -rf ~/Applications/Hogs.app
```
