// seestar-sky-map: the nebulanest.online AllSky frame in a small panel stuck to the top-right corner of the Seestar window.
// Visible whenever the Seestar window is, stacked right above it; follows it when it moves or resizes.
// While Seestar is not running at all, the map shows on its own, on top, until Seestar starts.
// Detached it can be dragged or pinned to a screen corner and, if wanted, floats on top; all of it survives a restart.
import Cocoa

let appVersion = "0.1.0" // single source: app/build.sh reads it for Info.plist
let imageURL = "https://nebulanest.online/latest.jpg"
let pageURL = URL(string: "https://www.nebulanest.online/")!
let seestarID = "com.zwoseestar.iscope"
let refreshSeconds = 60.0 // same cadence as ALLSKY_REFRESH_MS on the page
let panelWidth: CGFloat = 560 // change and rebuild for a bigger/smaller panel

/// Panel frame stuck to the top-right edge of `win` (Cocoa coordinates), never taller than `win`.
func place(_ win: NSRect, in screen: NSRect, aspect: CGFloat) -> NSRect {
    let w = min(panelWidth, win.height * aspect), h = w / aspect
    // No room on the right: stay on screen, overlapping Seestar's top-right corner.
    return NSRect(x: min(win.maxX, screen.maxX - w), y: win.maxY - h, width: w, height: h)
}

/// Origin that puts a panel of `size` into corner `tag` of `screen`: 0 top-left, 1 top-right, 2 bottom-left, 3 bottom-right.
func cornerOrigin(_ tag: Int, size: NSSize, in screen: NSRect) -> NSPoint {
    let s = screen.insetBy(dx: 10, dy: 10)
    return NSPoint(x: tag % 2 == 0 ? s.minX : s.maxX - size.width, y: tag < 2 ? s.maxY - size.height : s.minY)
}

/// Image view the borderless panel can be dragged by (when the panel is movable, i.e. detached).
final class DragImageView: NSImageView {
    override var mouseDownCanMoveWindow: Bool { true }
}

final class Dock: NSObject, NSApplicationDelegate {
    // A non-resizable window gets only its position back from the autosave, so the size must start right.
    let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: panelWidth, height: panelWidth * 3 / 4),
                        styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    let view = DragImageView()
    var aspect: CGFloat = 4.0 / 3.0
    var attached = UserDefaults.standard.object(forKey: "attached") as? Bool ?? true
    var onTop = UserDefaults.standard.object(forKey: "onTop") as? Bool ?? true
    var alone = false // attached, but Seestar is not running: the panel shows on its own
    let attachItem = NSMenuItem(title: "", action: #selector(toggleAttached), keyEquivalent: "")
    let onTopItem = NSMenuItem(title: "Zawsze na wierzchu", action: #selector(toggleOnTop), keyEquivalent: "")

    func applicationDidFinishLaunching(_ note: Notification) {
        view.imageScaling = .scaleProportionallyUpOrDown
        let menu = NSMenu()
        menu.addItem(withTitle: "Odśwież teraz", action: #selector(refresh), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Otwórz nebulanest.online", action: #selector(openPage), keyEquivalent: "").target = self
        attachItem.target = self
        menu.addItem(attachItem)
        let corners = NSMenu()
        for (tag, title) in ["Lewy górny", "Prawy górny", "Lewy dolny", "Prawy dolny"].enumerated() {
            let item = corners.addItem(withTitle: title, action: #selector(pin(_:)), keyEquivalent: "")
            item.target = self
            item.tag = tag
        }
        menu.setSubmenu(corners, for: menu.addItem(withTitle: "Przypnij w rogu ekranu", action: nil, keyEquivalent: ""))
        onTopItem.target = self
        menu.addItem(onTopItem)
        menu.addItem(.separator())
        menu.addItem(withTitle: "seestar-sky-map \(appVersion)", action: nil, keyEquivalent: "") // no action: shown disabled
        menu.addItem(withTitle: "Zamknij seestar-sky-map", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        view.menu = menu // right-click; the app has no Dock icon, so this is the way to quit
        panel.contentView = view
        panel.isOpaque = false
        panel.backgroundColor = .clear // the rounded layer below gives the shape
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.isMovable = false // only while detached
        view.wantsLayer = true
        view.layer?.backgroundColor = NSColor.black.cgColor
        view.layer?.cornerRadius = 10
        view.layer?.masksToBounds = true
        view.layer?.borderWidth = 2
        view.layer?.borderColor = NSColor(white: 1, alpha: 0.35).cgColor
        if !panel.setFrameUsingName("panel") { // first start: top-right corner of the main screen
            panel.setFrameOrigin(cornerOrigin(1, size: panel.frame.size, in: (NSScreen.main ?? NSScreen.screens[0]).visibleFrame))
        }
        panel.setFrameAutosaveName("panel") // keeps the detached place between launches; macOS moves it back on screen
        apply()
        refresh()
        Timer.scheduledTimer(withTimeInterval: refreshSeconds, repeats: true) { _ in self.refresh() }
        Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { _ in self.follow() }
    }

    @objc func refresh() {
        // Cloudflare caches the plain URL for up to 4 h; bust it like the page does (?t=now).
        let url = URL(string: "\(imageURL)?t=\(Int(Date().timeIntervalSince1970 * 1000))")!
        let req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        URLSession.shared.dataTask(with: req) { data, _, _ in
            // On a lost frame or network error keep showing the previous image.
            guard let data, let img = NSImage(data: data), img.size.height > 0 else { return }
            DispatchQueue.main.async { self.view.image = img; self.aspect = img.size.width / img.size.height }
        }.resume()
    }

    @objc func openPage() { NSWorkspace.shared.open(pageURL) }

    @objc func toggleAttached() {
        attached.toggle()
        apply()
    }

    @objc func toggleOnTop() {
        onTop.toggle()
        apply()
    }

    /// Opening the app again (e.g. `open -a seestar-sky-map`) brings a free panel forward, also when it is not on top.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !attached || alone { panel.orderFrontRegardless() }
        return false
    }

    @objc func pin(_ item: NSMenuItem) {
        attached = false
        apply()
        let screen = panel.screen ?? NSScreen.main ?? NSScreen.screens[0]
        panel.setFrameOrigin(cornerOrigin(item.tag, size: panel.frame.size, in: screen.visibleFrame))
    }

    /// Free (detached, or attached while Seestar is not running): the panel stays where it is, can be dragged and, with
    /// "Zawsze na wierzchu", floats on top of all windows. Attached: it snaps back to Seestar on the next follow().
    /// Both switches are remembered for the next launch.
    func apply() {
        UserDefaults.standard.set(attached, forKey: "attached")
        UserDefaults.standard.set(onTop, forKey: "onTop")
        attachItem.title = attached ? "Odłącz od Seestara" : "Przyczep do Seestara"
        onTopItem.state = onTop ? .on : .off
        let free = !attached || alone
        panel.isMovable = free
        panel.level = free && onTop ? .floating : .normal
        if free { panel.orderFrontRegardless() }
    }

    func follow() {
        guard attached else { return }
        let pid = NSRunningApplication.runningApplications(withBundleIdentifier: seestarID).first?.processIdentifier
        if alone != (pid == nil) { alone = pid == nil; apply() } // Seestar quit or started
        // Not running: the map shows on its own (apply). Running but hidden, minimised or on another Space: hide with it.
        guard let pid, let (win, number) = seestarWindow(pid: pid),
              let screen = NSScreen.screens.first(where: { $0.frame.contains(NSPoint(x: win.midX, y: win.midY)) })
        else { if !alone { panel.orderOut(nil) }; return }
        let f = place(win, in: screen.visibleFrame, aspect: aspect)
        if panel.frame != f { panel.setFrame(f, display: true) }
        panel.order(.above, relativeTo: number) // sit right above Seestar's window, like part of it
    }

    /// Largest on-screen normal window of Seestar and its window number, in Cocoa coordinates.
    /// Bounds, number and owner PID need no Screen Recording permission.
    func seestarWindow(pid: pid_t) -> (NSRect, Int)? {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        let wins = list.compactMap { w -> (CGRect, Int)? in
            guard w[kCGWindowOwnerPID as String] as? pid_t == pid, w[kCGWindowLayer as String] as? Int == 0,
                  let d = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: d),
                  let n = w[kCGWindowNumber as String] as? Int, r.width > 200 else { return nil }
            return (r, n)
        }
        guard let (r, n) = wins.max(by: { $0.0.width * $0.0.height < $1.0.width * $1.0.height }) else { return nil }
        let top = NSScreen.screens[0].frame.maxY
        return (NSRect(x: r.minX, y: top - r.maxY, width: r.width, height: r.height), n)
    }
}

if CommandLine.arguments.contains("--selftest") {
    let s = NSRect(x: 0, y: 0, width: 2000, height: 1000)
    precondition(place(NSRect(x: 0, y: 100, width: 800, height: 600), in: s, aspect: 4 / 3) == NSRect(x: 800, y: 280, width: 560, height: 420))
    precondition(place(NSRect(x: 1400, y: 100, width: 600, height: 600), in: s, aspect: 4 / 3) == NSRect(x: 1440, y: 280, width: 560, height: 420))
    precondition(place(NSRect(x: 0, y: 0, width: 800, height: 300), in: s, aspect: 4 / 3) == NSRect(x: 800, y: 0, width: 400, height: 300))
    let size = NSSize(width: 560, height: 420)
    precondition(cornerOrigin(0, size: size, in: s) == NSPoint(x: 10, y: 570))
    precondition(cornerOrigin(3, size: size, in: s) == NSPoint(x: 1430, y: 10))
    print("selftest ok")
    exit(0)
}

let app = NSApplication.shared
let dock = Dock()
app.delegate = dock
app.setActivationPolicy(.accessory)
app.run()
