# sky_map

seestar-sky-map shows the latest frame of the AllSky camera from [nebulanest.online](https://www.nebulanest.online/) in a
small panel stuck to the top-right corner of the Seestar Mac app window.

- The panel follows the Seestar window when it moves or resizes and sits right above it in the window order, so a window
  that covers Seestar covers the panel too. It hides with the Seestar window (minimised, hidden or on another Space).
  While Seestar is not running, the panel shows on its own, on top of all windows and draggable (on the first start in
  the top-right corner of the main screen), and it jumps to the Seestar window once Seestar starts.
- The frame (`https://nebulanest.online/latest.jpg`) refreshes every 60 s, like the page. If a frame fails to load, the
  previous one stays.
- Right-click the panel to refresh now, open nebulanest.online, detach it from Seestar or attach it back, pin it to a
  screen corner, switch **Always on top** (Zawsze na wierzchu), or quit. The app has no Dock icon.
- Detached, the panel stays where it is and can be dragged anywhere, with or without Seestar. **Pin to screen corner**
  detaches it and puts it into the chosen corner of its screen. Attached again, it jumps back to the Seestar window.
- **Always on top** (on by default) keeps a detached panel, or one shown without Seestar, above all windows. Off, it is
  a normal window that other apps can cover; open the app again (`open -a seestar-sky-map` or Spotlight) to bring it
  forward. It does not change an attached panel, which always sits right above the Seestar window.
- Attached or detached, always on top, and the detached place are kept for the next start.
- It needs no Screen Recording or Accessibility permission: it reads only the position of the Seestar window.

## Install

Download `seestar-sky-map-<version>.pkg` from [Releases](https://github.com/LukaszRemkowicz/tools/releases), open it and
install; the app goes to Applications. To start it with the Mac, add it in System Settings → General → Login Items.
The app and the installer are signed and notarized by Apple.

## Build

`NOTARY_PROFILE=<notarytool profile> seestar/sky_map/app/build.sh` builds the signed and notarized app in a temporary
folder and leaves only the signed and notarized installer, `~/Downloads/seestar-sky-map-<version>.pkg`; nothing is written
into the project. Without `NOTARY_PROFILE` it only builds and signs the app as a check. The build ends with a self-check
of the panel placement. The panel width is `panelWidth` in `seestar-sky-map.swift`.

## Version

The version lives in one place, `appVersion` in `seestar-sky-map.swift`. Info.plist and the right-click menu take it from there.

- **0.1.0**: first version.
