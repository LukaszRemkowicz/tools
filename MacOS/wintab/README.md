# WinTab

Windows-style Alt-Tab for macOS: hold ⌥, press Tab, see all windows with thumbnails, release ⌥ to switch. It lists minimized and hidden windows and windows on other Spaces. It does not change any system shortcut or setting; ⌘Tab stays as it is.

## Keys

| Shortcut | Action |
|---|---|
| ⌥Tab / ⌥⇧Tab | next / previous window |
| ⌥` / ⌥⇧` | the same, only windows of the current app |

While holding ⌥ with the switcher open:

| Key | Action |
|---|---|
| ← → / ↑ ↓ | previous, next / row up, row down |
| Return or click | switch to the window |
| Esc | cancel |
| W | close the window |
| M | minimize / restore |
| H | hide / show the app |
| Q | quit the app |

The selected tile and the tile under the pointer have buttons too: red closes the window, orange minimizes it, gray quits the app.

## Build and install

    ./build.sh           # builds build/WinTab.app and runs the self-test
    ./build.sh install   # also copies it to ~/Applications

Needs the Command Line Tools (`xcode-select --install`). The app is signed with the first code signing identity in your keychain. Without one it is ad-hoc signed, and macOS forgets the permissions after every rebuild.

Quit other switchers that use ⌥Tab (e.g. AltTab) first. To load a new build, quit WinTab and open it again.

## Permissions (System Settings → Privacy & Security)

- **Accessibility**: listing, focusing, closing and minimizing windows.
- **Screen & System Audio Recording**: thumbnails only. Without it you see app icons.

Restart WinTab after granting them.

WinTab adds itself to Login Items on its first start. Turn it off in the menu of its menu bar icon; it will not add itself again. If you removed the icon from the menu bar, open the app again to bring it back.

## Limits

- It uses private macOS APIs, so a major macOS update can break it.
- Holding Tab does not repeat; press it again for the next window.
