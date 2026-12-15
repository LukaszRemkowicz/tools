# WindowFollow

Keeps extra windows on the display you are working on. Many apps (Photos' Info, inspectors, new document windows) open them on the built-in display, the one with the menu bar, even when the app's main window is on an external monitor. WindowFollow moves each such window to its app's main-window display, centered.

It acts only when a new window opens on another display than its app's main window. Windows that open on the same display, and windows you drag later, are left to macOS. It uses the Accessibility API. No code injection, SIP stays on.

## How to

1. Signing certificate: reuses PathBar's, see [PathBar step 1](../pathbar/README.md#1-create-a-signing-certificate-once). Without it the app is ad-hoc signed and you must remove and re-add it in Accessibility after every rebuild.
2. Build and run:

   ```sh
   ./build.sh                            # builds ~/Applications/WindowFollow.app, signs it, runs a self-test
   open ~/Applications/WindowFollow.app  # menu bar icon: two overlapping rectangles
   ```

3. Grant Accessibility (once): System Settings → Privacy & Security → Accessibility → **+** → ⇧⌘G, paste `~/Applications/WindowFollow.app` → Open, switch on. WindowFollow picks the grant up within 2 s, no restart needed. A ⚠︎ next to the menu bar icon means the permission is missing: select WindowFollow in the list, click **−**, and add it again with **+**.

WindowFollow adds itself to Login Items on first launch. Turn it off in System Settings → General → Login Items; it will not re-add itself.

## Uninstall

```sh
pkill -x WindowFollow
rm -rf ~/Applications/WindowFollow.app
```

Then remove WindowFollow from Login Items and from the Accessibility list.

## Known limits

- If the main window is in native full screen, new windows are left alone: moved into a full-screen Space they would hide behind it.
- Windows that cover a whole display (presentations, video) are left alone.
- Windows an app restores in its first 2 s after launch keep their own placement.
- A panel remembered on the other display does not arrive there: macOS pushes it just inside the app's display, flush against the shared edge. WindowFollow treats a panel that opens flush against that edge as coming from the other display and centers it, so a panel you park exactly on that edge also opens centered.
