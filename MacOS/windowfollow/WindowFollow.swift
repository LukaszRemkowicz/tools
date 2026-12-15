// WindowFollow: new windows that open on another display than their app's main window move to that display, centered.
import AppKit
import ApplicationServices
import ServiceManagement

let appVersion = "0.1.0" // single source: app/build.sh reads it for Info.plist

// MARK: pure helpers (AX coords: origin top-left of the menu-bar screen, y down)

func axRect(_ ns: CGRect, primaryHeight: CGFloat) -> CGRect {
    CGRect(x: ns.minX, y: primaryHeight - ns.maxY, width: ns.width, height: ns.height)
}

func centerOrigin(_ size: CGSize, in dst: CGRect) -> CGPoint {
    CGPoint(x: dst.minX + max((dst.width - size.width) / 2, 0),
            y: dst.minY + max((dst.height - size.height) / 2, 0))
}

if CommandLine.arguments.contains("--selftest") {
    let above = axRect(CGRect(x: 0, y: 900, width: 1440, height: 1000), primaryHeight: 900)
    precondition(above == CGRect(x: 0, y: -1000, width: 1440, height: 1000))
    let right = axRect(CGRect(x: 1440, y: 0, width: 3440, height: 1440), primaryHeight: 900)
    precondition(right == CGRect(x: 1440, y: -540, width: 3440, height: 1440))
    let dst = CGRect(x: 2000, y: -100, width: 3000, height: 1200)
    precondition(centerOrigin(CGSize(width: 200, height: 100), in: dst) == CGPoint(x: 3400, y: 450))
    precondition(centerOrigin(CGSize(width: 5000, height: 2000), in: dst) == dst.origin)
    print("selftest OK")
    exit(0)
}

// MARK: AX helpers

func attr(_ el: AXUIElement, _ name: String) -> CFTypeRef? {
    var v: CFTypeRef?
    return AXUIElementCopyAttributeValue(el, name as CFString, &v) == .success ? v : nil
}
func flag(_ el: AXUIElement, _ name: String) -> Bool { (attr(el, name) as? Bool) == true }
func isWindow(_ el: AXUIElement) -> Bool { (attr(el, kAXRoleAttribute) as? String) == kAXWindowRole }
func isPanel(_ el: AXUIElement) -> Bool { (attr(el, kAXSubroleAttribute) as? String) == kAXFloatingWindowSubrole }
func frame(_ el: AXUIElement) -> CGRect? {
    var p = CGPoint.zero, s = CGSize.zero
    guard let pv = attr(el, kAXPositionAttribute), let sv = attr(el, kAXSizeAttribute),
          AXValueGetValue(pv as! AXValue, .cgPoint, &p), AXValueGetValue(sv as! AXValue, .cgSize, &s) else { return nil }
    return CGRect(origin: p, size: s)
}

struct Display { let frame: CGRect; let visible: CGRect }
func displays() -> [Display] {
    let h = NSScreen.screens[0].frame.height // screens[0] is the menu-bar screen
    return NSScreen.screens.map { Display(frame: axRect($0.frame, primaryHeight: h), visible: axRect($0.visibleFrame, primaryHeight: h)) }
}
func screenOf(_ r: CGRect, _ ds: [Display]) -> Display? {
    func area(_ d: Display) -> CGFloat { let i = d.frame.intersection(r); return i.isNull ? 0 : i.width * i.height }
    guard let best = ds.max(by: { area($0) < area($1) }), area(best) > 0 else { return nil }
    return best
}

// MARK: controller

final class Controller {
    var observers: [pid_t: AXObserver] = [:]
    var graceUntil: [pid_t: Date] = [:]

    func attach(_ app: NSRunningApplication, grace: Bool, retries: Int = 5) {
        let pid = app.processIdentifier
        guard app.activationPolicy == .regular, pid != getpid(), observers[pid] == nil, !app.isTerminated else { return }
        var obs: AXObserver?
        if AXObserverCreate(pid, { _, element, _, _ in
            var pid: pid_t = 0
            AXUIElementGetPid(element, &pid)
            controller.windowCreated(element, pid)
        }, &obs) == .success, let obs,
           AXObserverAddNotification(obs, AXUIElementCreateApplication(pid), kAXWindowCreatedNotification as CFString, nil) == .success {
            CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(obs), .defaultMode)
            observers[pid] = obs
            if grace { graceUntil[pid] = Date().addingTimeInterval(2) } // session-restored windows keep their placement
        } else if retries > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.attach(app, grace: grace, retries: retries - 1) }
        }
    }

    func detach(_ pid: pid_t) {
        if let obs = observers.removeValue(forKey: pid) {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(obs), .defaultMode)
        }
        graceUntil[pid] = nil
    }

    func windowCreated(_ window: AXUIElement, _ pid: pid_t) {
        if let g = graceUntil[pid], Date() < g { return }
        reposition(window, pid) // at once: the window is already on screen, any delay shows as a jump
    }

    func reposition(_ window: AXUIElement, _ pid: pid_t) {
        guard isWindow(window), !flag(window, kAXMinimizedAttribute), !flag(window, "AXFullScreen") else { return }
        let all = (attr(AXUIElementCreateApplication(pid), kAXWindowsAttribute) as? [AXUIElement]) ?? []
        let anchor = all.filter { !CFEqual($0, window) && isWindow($0) && !flag($0, kAXMinimizedAttribute) }
            .compactMap { w in frame(w).map { (w, $0) } }
            .max { $0.1.width * $0.1.height < $1.1.width * $1.1.height }
        guard let (anchorWin, anchorFrame) = anchor, !flag(anchorWin, "AXFullScreen"),
              let winFrame = frame(window) else { return }
        let ds = displays()
        guard let src = screenOf(winFrame, ds), let dst = screenOf(anchorFrame, ds),
              !winFrame.contains(src.frame) else { return } // screen-covering windows (presentations, video) are deliberate
        // A panel remembered on the other display is pushed by macOS just inside this one, flush against the shared edge.
        // Panels only: tiled standard windows touch that edge too.
        let pushedOver = isPanel(window) && ds.contains { $0.frame != src.frame && $0.frame.intersects(winFrame.insetBy(dx: -1, dy: -1)) }
        guard src.frame != dst.frame || pushedOver else { return } // same display: leave it to macOS
        center(window, size: winFrame.size, in: dst.visible)
        // panels resize right after opening and cross-display moves can land off; re-center once settled
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            if let f = frame(window) { self.center(window, size: f.size, in: dst.visible) }
        }
        NSLog("WindowFollow: moved window of pid %d to %@", pid, NSStringFromRect(dst.frame))
    }

    func center(_ window: AXUIElement, size: CGSize, in area: CGRect) {
        var p = centerOrigin(size, in: area)
        if let v = AXValueCreate(.cgPoint, &p) { AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, v) }
    }

    func start() {
        let ws = NSWorkspace.shared
        ws.runningApplications.forEach { attach($0, grace: false) }
        let nc = ws.notificationCenter
        nc.addObserver(forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main) { n in
            guard let app = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.attach(app, grace: true) }
        }
        nc.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { n in
            if let app = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication { self.detach(app.processIdentifier) }
        }
    }
}

let controller = Controller()

// MARK: app

let app = NSApplication.shared
app.setActivationPolicy(.accessory)

let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
if let img = NSImage(systemSymbolName: "rectangle.on.rectangle", accessibilityDescription: "WindowFollow") {
    statusItem.button?.image = img
} else {
    statusItem.button?.title = "WF"
}
let menu = NSMenu()
menu.addItem(withTitle: "WindowFollow \(appVersion)", action: nil, keyEquivalent: "") // no action: shown disabled
menu.addItem(withTitle: "Quit WindowFollow", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q").target = app
statusItem.menu = menu

// Open at login once; after that the user's choice in Login Items wins.
if !UserDefaults.standard.bool(forKey: "loginItemRegistered") {
    do {
        try SMAppService.mainApp.register()
        UserDefaults.standard.set(true, forKey: "loginItemRegistered")
    } catch { NSLog("WindowFollow: login item registration failed: \(error)") }
}

if AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary) {
    controller.start()
} else {
    statusItem.button?.imagePosition = .imageLeft
    statusItem.button?.title = " ⚠︎" // permission missing; without it WindowFollow silently does nothing
    Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { t in
        if AXIsProcessTrusted() { t.invalidate(); statusItem.button?.title = ""; controller.start() }
    }
}
app.run()
