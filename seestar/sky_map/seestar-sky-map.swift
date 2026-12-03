// seestar-sky-map: the nebulanest.online AllSky frame in a small panel stuck to the top-right corner of the Seestar window.
// Visible whenever the Seestar window is, stacked right above it; follows it when it moves or resizes.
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

final class Dock: NSObject, NSApplicationDelegate {
    let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 480, height: 360),
                        styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    let view = NSImageView()
    var aspect: CGFloat = 4.0 / 3.0

    func applicationDidFinishLaunching(_ note: Notification) {
        view.imageScaling = .scaleProportionallyUpOrDown
        let menu = NSMenu()
        menu.addItem(withTitle: "Odśwież teraz", action: #selector(refresh), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Otwórz nebulanest.online", action: #selector(openPage), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "seestar-sky-map \(appVersion)", action: nil, keyEquivalent: "") // no action: shown disabled
        menu.addItem(withTitle: "Zamknij seestar-sky-map", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        view.menu = menu // right-click; the app has no Dock icon, so this is the way to quit
        panel.contentView = view
        panel.isOpaque = false
        panel.backgroundColor = .clear // the rounded layer below gives the shape
        panel.hasShadow = true
        view.wantsLayer = true
        view.layer?.backgroundColor = NSColor.black.cgColor
        view.layer?.cornerRadius = 10
        view.layer?.masksToBounds = true
        view.layer?.borderWidth = 2
        view.layer?.borderColor = NSColor(white: 1, alpha: 0.35).cgColor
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

    func follow() {
        guard let pid = NSRunningApplication.runningApplications(withBundleIdentifier: seestarID).first?.processIdentifier,
              let (win, number) = seestarWindow(pid: pid),
              let screen = NSScreen.screens.first(where: { $0.frame.contains(NSPoint(x: win.midX, y: win.midY)) })
        else { panel.orderOut(nil); return } // Seestar closed, hidden, minimised or on another Space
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
    print("selftest ok")
    exit(0)
}

let app = NSApplication.shared
let dock = Dock()
app.delegate = dock
app.setActivationPolicy(.accessory)
app.run()
