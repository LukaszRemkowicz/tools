# windowfollow

WindowFollow keeps new windows on the display you are working on. Many apps (Photos' Info, inspectors, new document
windows) open them on the built-in display, the one with the menu bar, even when the app's main window is on an external
monitor. WindowFollow moves such a window to its app's main-window display, centered in the area under the menu bar.

- It acts only when a new window opens on another display than its app's largest window. Windows that open on the same
  display, and windows you drag later, are left to macOS.
- A panel remembered on the other display does not arrive there: macOS pushes it just inside the app's display, flush
  against the shared edge, before WindowFollow sees it. A panel that opens flush against that edge counts as coming from
  the other display and is centered, so a panel you park exactly on that edge also opens centered. Standard windows are
  not treated this way, because windows tiled to half a screen touch that edge too.
- Full-screen windows, windows that cover a whole display (presentations, video) and windows an app restores in its
  first 2 s after launch are left alone.
- The window is moved as soon as macOS reports it; macOS reports it only once it is on screen, so it can show on the
  other display for one frame.
- It needs the Accessibility permission. A ⚠︎ next to the menu bar icon means the permission is missing. The menu shows
  the version and Quit; the app has no Dock icon.

## Install

Download `WindowFollow-<version>.pkg` from [Releases](https://github.com/LukaszRemkowicz/tools/releases), open it and
install; the app goes to Applications. The app and the installer are signed and notarized by Apple.

Then give it the Accessibility permission: System Settings → Privacy & Security → Accessibility → **+** →
Applications → WindowFollow → Open, and switch it on. WindowFollow picks the permission up within 2 s.

WindowFollow adds itself to Login Items on its first start. Turn it off in System Settings → General → Login Items; it
will not add itself again.

## Build

`NOTARY_PROFILE=<notarytool profile> MacOS/windowfollow/app/build.sh` builds the signed and notarized app in a
temporary folder and leaves only the signed and notarized installer, `~/Downloads/WindowFollow-<version>.pkg`; nothing
is written into the project. Without `NOTARY_PROFILE` it only builds and signs the app as a check. The build ends with a
self-check of the screen coordinates and the centering.

## Version

The version lives in one place, `appVersion` in `WindowFollow.swift`. Info.plist and the menu take it from there.

- **0.1.0**: first version.
