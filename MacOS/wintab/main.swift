// WinTab: hold Option, press Tab, pick a window, release Option.
import AppKit
import Carbon.HIToolbox
import ServiceManagement
import SwiftUI

// MARK: - Private API

@_silgen_name("CGSMainConnectionID") func CGSMainConnectionID() -> UInt32
@_silgen_name("CGSCopySpacesForWindows") func CGSCopySpacesForWindows(_ c: UInt32, _ mask: Int, _ wids: CFArray) -> Unmanaged<CFArray>?
@_silgen_name("CGSCopyManagedDisplaySpaces") func CGSCopyManagedDisplaySpaces(_ c: UInt32) -> Unmanaged<CFArray>?
@_silgen_name("CGSHWCaptureWindowList") func CGSHWCaptureWindowList(_ c: UInt32, _ wids: UnsafeMutablePointer<UInt32>, _ n: UInt32, _ options: UInt32) -> Unmanaged<CFArray>?
@_silgen_name("_AXUIElementGetWindow") func _AXUIElementGetWindow(_ e: AXUIElement, _ wid: UnsafeMutablePointer<UInt32>) -> AXError
@_silgen_name("GetProcessForPID") @discardableResult func GetProcessForPID(_ pid: pid_t, _ psn: UnsafeMutablePointer<ProcessSerialNumber>) -> OSStatus
@_silgen_name("_SLPSSetFrontProcessWithOptions") @discardableResult func _SLPSSetFrontProcessWithOptions(_ psn: UnsafeMutablePointer<ProcessSerialNumber>, _ wid: UInt32, _ mode: UInt32) -> CGError
@_silgen_name("SLPSPostEventRecordTo") @discardableResult func SLPSPostEventRecordTo(_ psn: UnsafeMutablePointer<ProcessSerialNumber>, _ bytes: UnsafeMutablePointer<UInt8>) -> CGError

// MARK: - Pure logic (self-tested)

/// `onScreen` is front-to-back. Off-screen ids keep their slots, so another Space stays one ⌥Tab away.
func mergeOrder(recent: [CGWindowID], onScreen: [CGWindowID]) -> [CGWindowID] {
    guard let front = onScreen.first else { return recent }
    var order = recent.filter { $0 != front }
    order.insert(front, at: 0)
    order += onScreen.filter { !order.contains($0) }
    let visible = Set(onScreen)
    var z = onScreen.makeIterator()
    return order.map { visible.contains($0) ? z.next()! : $0 }
}

func isSwitchable(title: String, size: CGSize, subrole: String?) -> Bool {
    if size.width < 100 || size.height < 50 { return false }
    if ["AXFloatingWindow", "AXSystemFloatingWindow", "AXSystemDialog"].contains(subrole) { return false }
    return subrole == "AXStandardWindow" || subrole == "AXDialog" || !title.isEmpty
}

func wrap(_ i: Int, _ count: Int) -> Int { (i % count + count) % count }

func moveRow(_ i: Int, by d: Int, columns: Int, count: Int) -> Int {
    let row = wrap(i / columns + d, (count + columns - 1) / columns)
    return min(row * columns + i % columns, count - 1)
}

let gap: CGFloat = 8, pad: CGFloat = 12
func tileHeight(_ width: CGFloat) -> CGFloat { (width * 0.625).rounded() + 34 }

/// Largest tile whose grid fits; if none does, the smallest one in a scrolling panel.
func gridLayout(count: Int, area: CGSize) -> (tile: CGFloat, columns: Int, size: CGSize) {
    var result = (tile: CGFloat(0), columns: 1, size: CGSize.zero)
    for tile in [240, 200, 160, 120] as [CGFloat] {
        let columns = max(1, min(count, Int((area.width - 2 * pad + gap) / (tile + gap))))
        let rows = CGFloat((count + columns - 1) / columns)
        let height = rows * (tileHeight(tile) + gap) - gap + 2 * pad
        result = (tile, columns, CGSize(width: CGFloat(columns) * (tile + gap) - gap + 2 * pad, height: min(height, area.height)))
        if height <= area.height { break }
    }
    return result
}

func selfTest() {
    precondition(mergeOrder(recent: [], onScreen: [1, 2, 3]) == [1, 2, 3])
    precondition(mergeOrder(recent: [1, 2], onScreen: []) == [1, 2])
    // Left fullscreen window 9 for window 1: 9 must stay second.
    precondition(mergeOrder(recent: [1, 9, 2, 3], onScreen: [1, 2, 3]) == [1, 9, 2, 3])
    precondition(mergeOrder(recent: [9, 1, 2], onScreen: [1, 2]) == [1, 9, 2])
    // New window in front.
    precondition(mergeOrder(recent: [1, 2], onScreen: [3, 1, 2]) == [3, 1, 2])
    // Two windows of one app (1, 2) and another app (3): z-order decides, no grouping by app.
    precondition(mergeOrder(recent: [1, 3, 2], onScreen: [2, 1, 3]) == [2, 1, 3])

    let big = CGSize(width: 800, height: 600)
    precondition(isSwitchable(title: "", size: big, subrole: "AXStandardWindow"))
    precondition(isSwitchable(title: "", size: big, subrole: "AXDialog"))
    precondition(isSwitchable(title: "x", size: big, subrole: nil))
    precondition(!isSwitchable(title: "", size: big, subrole: nil))
    precondition(!isSwitchable(title: "x", size: big, subrole: "AXFloatingWindow"))
    precondition(!isSwitchable(title: "x", size: big, subrole: "AXSystemDialog"))
    precondition(!isSwitchable(title: "x", size: CGSize(width: 1512, height: 33), subrole: nil))

    precondition(wrap(-1, 5) == 4 && wrap(5, 5) == 0 && wrap(0, 1) == 0)
    precondition(moveRow(1, by: 1, columns: 3, count: 8) == 4)
    precondition(moveRow(1, by: -1, columns: 3, count: 8) == 7)
    precondition(moveRow(5, by: 1, columns: 3, count: 8) == 7) // short last row
    precondition(moveRow(7, by: 1, columns: 3, count: 8) == 1)

    let area = CGSize(width: 1360, height: 778) // 90% x 85% of a 14" MacBook
    let many = gridLayout(count: 45, area: area)
    precondition(many.tile == 120 && many.size.height < area.height && many.size.width <= area.width)
    precondition(gridLayout(count: 3, area: area).tile == 240 && gridLayout(count: 3, area: area).columns == 3)
    precondition(gridLayout(count: 500, area: area).size.height == area.height)
    print("ok")
}

// MARK: - Windows

struct Win: Identifiable {
    let id: CGWindowID
    let app: NSRunningApplication
    let title: String
    let onScreen: Bool
    var minimized: Bool
    var hidden: Bool
}

struct AXWin {
    let pid: pid_t
    let element: AXUIElement
    let title: String
    let subrole: String?
    var listed = true
}

func axValue(_ e: AXUIElement, _ name: String) -> AnyObject? {
    var value: AnyObject?
    return AXUIElementCopyAttributeValue(e, name as CFString, &value) == .success ? value : nil
}

/// nil = the app did not answer; blocks, so never call on main.
func axWindows(_ pid: pid_t) -> [CGWindowID: AXWin]? {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.5)
    guard let elements = axValue(app, kAXWindowsAttribute) as? [AXUIElement] else { return nil }
    var result: [CGWindowID: AXWin] = [:]
    for e in elements {
        AXUIElementSetMessagingTimeout(e, 0.5)
        var wid: CGWindowID = 0
        guard _AXUIElementGetWindow(e, &wid) == .success, wid != 0 else { continue }
        result[wid] = AXWin(pid: pid, element: e, title: axValue(e, kAXTitleAttribute) as? String ?? "",
                            subrole: axValue(e, kAXSubroleAttribute) as? String)
    }
    return result
}

func windowInfo(_ options: CGWindowListOption) -> [[String: Any]] {
    CGWindowListCopyWindowInfo([options, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
}

/// The "make key window" event pair, so the chosen window (not just its app) gets keyboard focus.
func makeKey(_ psn: inout ProcessSerialNumber, _ wid: CGWindowID) {
    var bytes = [UInt8](repeating: 0, count: 0x100)
    bytes[0x04] = 0xF8
    bytes[0x3A] = 0x10
    withUnsafeBytes(of: CGPoint(x: 300_000, y: 300_000)) {
        bytes.replaceSubrange(0x10..<0x20, with: $0)
        bytes.replaceSubrange(0x20..<0x30, with: $0)
    }
    withUnsafeBytes(of: wid) { bytes.replaceSubrange(0x3C..<0x40, with: $0) }
    for phase: UInt8 in [0x01, 0x02] {
        bytes[0x08] = phase
        SLPSPostEventRecordTo(&psn, &bytes)
    }
}

func thumbnail(_ wid: CGWindowID, fitting box: CGSize) -> CGImage? {
    var id = wid
    let options: UInt32 = (1 << 11) | (1 << 8) | (1 << 19)
    guard let image = (CGSHWCaptureWindowList(CGSMainConnectionID(), &id, 1, options)?.takeRetainedValue() as? [CGImage])?.first
    else { return nil }
    let scale = min(box.width / CGFloat(image.width), box.height / CGFloat(image.height))
    let width = max(1, Int(CGFloat(image.width) * scale)), height = max(1, Int(CGFloat(image.height) * scale))
    guard scale < 1, let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                             space: CGColorSpaceCreateDeviceRGB(),
                                             bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return image }
    context.interpolationQuality = .medium
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()
}

// MARK: - Hotkeys

enum Key: UInt32 { case next = 1, previous, appNext, appPrevious, cancel, left, right, up, down, confirm, close, minimize, hide, quit }

func registerHotKey(_ key: Key, _ code: Int, _ modifiers: Int = optionKey) -> EventHotKeyRef? {
    var ref: EventHotKeyRef?
    let id = EventHotKeyID(signature: 0x5754_4142, id: key.rawValue) // "WTAB"
    return RegisterEventHotKey(UInt32(code), UInt32(modifiers), id, GetApplicationEventTarget(), 0, &ref) == noErr ? ref : nil
}

let sessionKeys: [(Key, Int)] = [
    (.cancel, kVK_Escape), (.left, kVK_LeftArrow), (.right, kVK_RightArrow), (.up, kVK_UpArrow), (.down, kVK_DownArrow),
    (.confirm, kVK_Return), (.close, kVK_ANSI_W), (.minimize, kVK_ANSI_M), (.hide, kVK_ANSI_H), (.quit, kVK_ANSI_Q),
]

// MARK: - UI

/// SwiftUI's onHover can stay silent in a panel of an inactive app; an .activeAlways tracking area does not.
struct HoverArea: NSViewRepresentable {
    let changed: (Bool) -> Void

    final class Area: NSView {
        var changed: (Bool) -> Void = { _ in }
        override func updateTrackingAreas() {
            super.updateTrackingAreas()
            trackingAreas.forEach(removeTrackingArea)
            addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
        }
        override func mouseEntered(with event: NSEvent) { changed(true) }
        override func mouseExited(with event: NSEvent) { changed(false) }
    }

    func makeNSView(context: Context) -> Area { Area() }
    func updateNSView(_ view: Area, context: Context) { view.changed = changed }
}

struct Grid: View {
    @ObservedObject var switcher: Switcher

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(switcher.tile), spacing: gap), count: switcher.columns), spacing: gap) {
                    ForEach(switcher.windows) { tile($0) }
                }
                .padding(pad)
            }
            .scrollIndicators(.never)
            .onAppear { scroll(proxy) }
            .onChange(of: switcher.selected) { scroll(proxy) }
        }
    }

    func scroll(_ proxy: ScrollViewProxy) {
        if switcher.windows.indices.contains(switcher.selected) { proxy.scrollTo(switcher.windows[switcher.selected].id) }
    }

    func button(_ symbol: String, _ color: Color, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 9, weight: .bold)).foregroundStyle(.white)
                .frame(width: 18, height: 18).background(Circle().fill(color)).contentShape(Circle())
        }
        .buttonStyle(.plain)
        .help(label)
    }

    func buttons(_ w: Win) -> some View {
        HStack(spacing: 4) {
            if switcher.cache[w.id] != nil { // close and minimize need the window's AX element
                button("xmark", .red, "Zamknij okno") { switcher.close(w) }
                button("minus", .orange, w.minimized ? "Przywróć" : "Minimalizuj") { switcher.toggleMinimized(w) }
            }
            button("power", .gray, "Zakończ aplikację") { switcher.quit(w.app) }
        }
        .padding(8)
    }

    func tile(_ w: Win) -> some View {
        let selected = switcher.windows.indices.contains(switcher.selected) && switcher.windows[switcher.selected].id == w.id
        let icon = Image(nsImage: w.app.icon ?? NSImage()).resizable()
        let state = w.minimized ? "zminimalizowane" : w.hidden ? "ukryte" : ""
        return VStack(spacing: 4) {
            Group {
                if let image = switcher.thumbnails[w.id] {
                    Image(decorative: image, scale: 1).resizable().scaledToFit()
                } else {
                    icon.scaledToFit().padding(8)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            HStack(spacing: 4) {
                icon.frame(width: 16, height: 16)
                Text(w.title).font(.system(size: 11)).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 0)
                if !state.isEmpty { Image(systemName: w.minimized ? "minus.circle" : "eye.slash").font(.system(size: 10)) }
            }
        }
        .padding(6)
        .frame(width: switcher.tile, height: tileHeight(switcher.tile))
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.accentColor.opacity(selected ? 0.25 : 0)))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.accentColor, lineWidth: selected ? 3 : 0))
        .contentShape(Rectangle())
        .onTapGesture { switcher.choose(w) }
        .overlay(alignment: .topLeading) {
            if selected || switcher.hovered == w.id { buttons(w) }
        }
        .background(HoverArea { inside in
            if inside { switcher.hovered = w.id } else if switcher.hovered == w.id { switcher.hovered = nil }
        })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([w.app.localizedName ?? "", w.title, state].filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { switcher.choose(w) }
        .accessibilityAction(named: "Zamknij okno") { switcher.close(w) }
        .accessibilityAction(named: "Minimalizuj") { switcher.toggleMinimized(w) }
        .accessibilityAction(named: "Zakończ aplikację") { switcher.quit(w.app) }
    }
}

final class ClickThroughHostingView: NSHostingView<Grid> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// MARK: - Switcher

final class Switcher: NSObject, ObservableObject, NSApplicationDelegate, NSMenuDelegate {
    @Published var windows: [Win] = []
    @Published var selected = 0
    @Published var hovered: CGWindowID?
    @Published var thumbnails: [CGWindowID: CGImage] = [:]
    var tile: CGFloat = 120
    var columns = 1

    var cache: [CGWindowID: AXWin] = [:]
    var refreshing = Set<pid_t>()
    var recent: [CGWindowID] = []

    var active = false
    var timer: Timer?
    var showWork: DispatchWorkItem?
    var sessionRefs: [EventHotKeyRef] = []
    let focusQueue = DispatchQueue(label: "local.wintab.focus", qos: .userInteractive)
    let captureQueue: OperationQueue = {
        let q = OperationQueue()
        q.maxConcurrentOperationCount = 4
        q.qualityOfService = .userInteractive
        return q
    }()
    var panel: NSPanel?
    var statusItem: NSStatusItem!

    // MARK: Window list

    var regularApps: [NSRunningApplication] {
        NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && $0.processIdentifier != getpid() }
    }

    func refresh(_ apps: [NSRunningApplication]) {
        for app in apps where app.activationPolicy == .regular && app.processIdentifier != getpid() {
            let pid = app.processIdentifier
            guard refreshing.insert(pid).inserted else { continue }
            DispatchQueue.global(qos: .userInitiated).async {
                let found = axWindows(pid)
                DispatchQueue.main.async {
                    self.refreshing.remove(pid)
                    guard let found else { return }
                    for (wid, window) in self.cache where window.pid == pid { self.cache[wid]?.listed = false }
                    self.cache.merge(found) { _, new in new }
                }
            }
        }
    }

    /// Switchable windows in no particular order; CG and cache only, no AX calls.
    func snapshot() -> [Win] {
        let all = windowInfo(.optionAll)
        if all.isEmpty { return [] }
        let alive = Set(all.compactMap { $0[kCGWindowNumber as String] as? CGWindowID })
        cache = cache.filter { alive.contains($0.key) }
        recent = recent.filter { alive.contains($0) }
        thumbnails = thumbnails.filter { alive.contains($0.key) }

        let cid = CGSMainConnectionID()
        let displays = CGSCopyManagedDisplaySpaces(cid)?.takeRetainedValue() as? [[String: Any]] ?? []
        let visible = Set(displays.compactMap { ($0["Current Space"] as? [String: Any])?["id64"] as? Int })
        let apps = Dictionary(regularApps.map { ($0.processIdentifier, $0) }, uniquingKeysWith: { a, _ in a })

        return all.compactMap { info in
            guard info[kCGWindowLayer as String] as? Int == 0,
                  let wid = info[kCGWindowNumber as String] as? CGWindowID,
                  let pid = info[kCGWindowOwnerPID as String] as? pid_t, let app = apps[pid],
                  let bounds = info[kCGWindowBounds as String] as? NSDictionary,
                  let rect = CGRect(dictionaryRepresentation: bounds) else { return nil }
            let spaces = CGSCopySpacesForWindows(cid, 7, [wid] as CFArray)?.takeRetainedValue() as? [Int] ?? []
            if spaces.isEmpty { return nil }
            let onScreen = info[kCGWindowIsOnscreen as String] as? Bool ?? false
            let onVisibleSpace = spaces.contains { visible.contains($0) }
            let ax = cache[wid]
            var title = info[kCGWindowName as String] as? String ?? ""
            if title.isEmpty { title = ax?.title ?? "" }
            if !onScreen && onVisibleSpace && ax?.listed != true { return nil }
            guard isSwitchable(title: title, size: rect.size, subrole: ax?.subrole) else { return nil }
            return Win(id: wid, app: app, title: title.isEmpty ? app.localizedName ?? "?" : title, onScreen: onScreen,
                       minimized: !onScreen && onVisibleSpace && !app.isHidden, hidden: app.isHidden)
        }
    }

    @discardableResult
    func orderedWindows() -> [Win] {
        let list = snapshot()
        let kept = Set(list.map(\.id))
        let z = windowInfo(.optionOnScreenOnly).compactMap { $0[kCGWindowNumber as String] as? CGWindowID }
        recent = mergeOrder(recent: recent, onScreen: z.filter { kept.contains($0) })
        let rank = Dictionary(recent.enumerated().map { ($1, $0) }, uniquingKeysWith: { a, _ in a })
        return list.sorted { rank[$0.id] ?? Int.max < rank[$1.id] ?? Int.max }
    }

    // MARK: Session

    func pressed(_ key: Key) {
        if !active {
            switch key {
            case .next, .previous, .appNext, .appPrevious:
                start(backwards: key == .previous || key == .appPrevious, appOnly: key == .appNext || key == .appPrevious)
            default: break
            }
            return
        }
        switch key {
        case .next, .appNext, .right: selected = wrap(selected + 1, windows.count)
        case .previous, .appPrevious, .left: selected = wrap(selected - 1, windows.count)
        case .up: selected = moveRow(selected, by: -1, columns: columns, count: windows.count)
        case .down: selected = moveRow(selected, by: 1, columns: columns, count: windows.count)
        case .cancel: end()
        case .confirm: choose(windows[selected])
        case .close: close(windows[selected])
        case .minimize: toggleMinimized(windows[selected])
        case .hide: toggleHidden(windows[selected].app)
        case .quit: quit(windows[selected].app)
        }
    }

    func start(backwards: Bool, appOnly: Bool) {
        var list = orderedWindows()
        if appOnly {
            let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
            list = list.filter { $0.app.processIdentifier == front }
        }
        refresh(regularApps)
        if list.isEmpty {
            if !AXIsProcessTrusted() {
                NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
            }
            return
        }
        active = true
        windows = list
        selected = list.count == 1 ? 0 : backwards ? list.count - 1 : 1
        layout()
        sessionRefs = sessionKeys.compactMap { registerHotKey($0.0, $0.1) }

        // Polling the modifier state works during secure input, unlike an event tap.
        let timer = Timer(timeInterval: 1.0 / 60, repeats: true) { [unowned self] _ in
            if active && !CGEventSource.flagsState(.combinedSessionState).contains(.maskAlternate) { choose(windows[selected]) }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer

        let show = DispatchWorkItem { [unowned self] in
            showPanel()
            captureThumbnails()
        }
        showWork = show
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1, execute: show)
    }

    func end() {
        active = false
        hovered = nil
        timer?.invalidate()
        showWork?.cancel()
        captureQueue.cancelAllOperations()
        sessionRefs.forEach { UnregisterEventHotKey($0) }
        sessionRefs = []
        panel?.orderOut(nil)
    }

    var screen: NSScreen? {
        NSScreen.screens.first { $0.frame.contains(NSEvent.mouseLocation) } ?? NSScreen.main
    }

    func layout() {
        guard let frame = screen?.visibleFrame else { return }
        let grid = gridLayout(count: windows.count, area: CGSize(width: frame.width * 0.9, height: frame.height * 0.85))
        tile = grid.tile
        columns = grid.columns
        panel?.setFrame(CGRect(x: frame.midX - grid.size.width / 2, y: frame.midY - grid.size.height / 2,
                               width: grid.size.width, height: grid.size.height), display: true)
    }

    func showPanel() {
        if panel == nil {
            let p = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            p.level = .popUpMenu
            p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
            p.hidesOnDeactivate = false
            p.isOpaque = false
            p.backgroundColor = .clear

            let background = NSVisualEffectView()
            background.material = .hudWindow
            background.state = .active
            // A layer corner radius does not clip behind-window blur; a stretchable mask does.
            let mask = NSImage(size: CGSize(width: 33, height: 33), flipped: false) {
                NSBezierPath(roundedRect: $0, xRadius: 16, yRadius: 16).fill()
                return true
            }
            mask.capInsets = NSEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
            background.maskImage = mask

            let host = ClickThroughHostingView(rootView: Grid(switcher: self))
            host.sizingOptions = []
            host.autoresizingMask = [.width, .height]
            background.addSubview(host)
            p.contentView = background
            panel = p
            layout()
            host.frame = background.bounds
        } else {
            layout()
        }
        panel?.orderFrontRegardless()
    }

    func captureThumbnails() {
        guard CGPreflightScreenCaptureAccess() else { return }
        let scale = screen?.backingScaleFactor ?? 2
        let box = CGSize(width: (tile - 12) * scale, height: (tileHeight(tile) - 32) * scale)
        for i in windows.indices {
            let wid = windows[wrap(selected + i, windows.count)].id
            captureQueue.addOperation { [unowned self] in
                let image = thumbnail(wid, fitting: box)
                DispatchQueue.main.async { if let image { self.thumbnails[wid] = image } }
            }
        }
    }

    // MARK: Actions

    func choose(_ w: Win) {
        end()
        recent.removeAll { $0 == w.id }
        recent.insert(w.id, at: 0)
        let element = cache[w.id]?.element
        focusQueue.async {
            if w.app.isHidden { w.app.unhide() }
            if let element, axValue(element, kAXMinimizedAttribute) as? Bool == true {
                AXUIElementSetAttributeValue(element, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
            }
            var psn = ProcessSerialNumber()
            GetProcessForPID(w.app.processIdentifier, &psn)
            _SLPSSetFrontProcessWithOptions(&psn, w.id, 0x200)
            makeKey(&psn, w.id)
            if let element { AXUIElementPerformAction(element, kAXRaiseAction as CFString) }
        }
    }

    func close(_ w: Win) {
        guard let element = cache[w.id]?.element else { return }
        focusQueue.async {
            if let button = axValue(element, kAXCloseButtonAttribute) {
                AXUIElementPerformAction(button as! AXUIElement, kAXPressAction as CFString)
            }
        }
        dropWhenGone([w.id], w.app)
    }

    func quit(_ app: NSRunningApplication) {
        app.terminate()
        dropWhenGone(Set(windows.filter { $0.app == app }.map(\.id)), app)
    }

    /// Close and quit can be refused (save dialog), so tiles leave only once the window has.
    func dropWhenGone(_ targets: Set<CGWindowID>, _ app: NSRunningApplication) {
        for delay in [0.3, 0.8, 1.5, 3] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [unowned self] in
                guard active else { return }
                let alive = Set(snapshot().map(\.id))
                refresh([app])
                let gone = targets.subtracting(alive)
                guard windows.contains(where: { gone.contains($0.id) }) else { return }
                let before = windows.prefix(selected).filter { gone.contains($0.id) }.count
                windows.removeAll { gone.contains($0.id) }
                if windows.isEmpty { return end() }
                selected = min(selected - before, windows.count - 1)
                layout()
            }
        }
    }

    func toggleMinimized(_ w: Win) {
        guard let element = cache[w.id]?.element, let i = windows.firstIndex(where: { $0.id == w.id }) else { return }
        let minimize = !w.minimized
        windows[i].minimized = minimize
        focusQueue.async {
            AXUIElementSetAttributeValue(element, kAXMinimizedAttribute as CFString, minimize ? kCFBooleanTrue : kCFBooleanFalse)
        }
    }

    func toggleHidden(_ app: NSRunningApplication) {
        let hide = !windows[selected].hidden
        _ = hide ? app.hide() : app.unhide()
        for i in windows.indices where windows[i].app == app { windows[i].hidden = hide }
    }

    // MARK: App lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
            var id = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                              nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            if let key = Key(rawValue: id.id) { switcher.pressed(key) }
            return noErr
        }, 1, &spec, nil, nil)

        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.autosaveName = "WinTab"
        statusItem.behavior = .removalAllowed
        statusItem.button?.image = NSImage(systemSymbolName: "rectangle.on.rectangle", accessibilityDescription: "WinTab")
        let menu = NSMenu()
        menu.delegate = self
        menu.addItem(withTitle: "Uruchamiaj przy logowaniu", action: #selector(toggleLogin), keyEquivalent: "").target = self
        menu.addItem(withTitle: "Zakończ WinTab", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        statusItem.menu = menu

        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        if !CGPreflightScreenCaptureAccess() { _ = CGRequestScreenCaptureAccess() }

        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didActivateApplicationNotification,
                     NSWorkspace.didDeactivateApplicationNotification, NSWorkspace.didUnhideApplicationNotification] {
            center.addObserver(forName: name, object: nil, queue: .main) { [unowned self] note in
                if let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication { refresh([app]) }
                if name == NSWorkspace.didActivateApplicationNotification { orderedWindows() }
            }
        }
        center.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [unowned self] _ in
            orderedWindows()
        }
        refresh(regularApps)
        registerMainHotKeys()
        #if !DEMO
        // Only once, so switching it off in the menu sticks.
        if !UserDefaults.standard.bool(forKey: "loginItemOffered") {
            if SMAppService.mainApp.status != .enabled { toggleLogin() }
            UserDefaults.standard.set(SMAppService.mainApp.status == .enabled, forKey: "loginItemOffered")
        }
        #endif
    }

    func registerMainHotKeys() {
        #if DEMO
        let main = [(Key.next, kVK_F19, optionKey, "⌥F19"), (.previous, kVK_F19, optionKey | shiftKey, "⌥⇧F19")]
        #else
        let main = [(Key.next, kVK_Tab, optionKey, "⌥Tab"), (.previous, kVK_Tab, optionKey | shiftKey, "⌥⇧Tab"),
                    (.appNext, kVK_ANSI_Grave, optionKey, "⌥`"), (.appPrevious, kVK_ANSI_Grave, optionKey | shiftKey, "⌥⇧`")]
        #endif
        let failed = main.filter { registerHotKey($0.0, $0.1, $0.2) == nil }.map(\.3)
        if !failed.isEmpty { alert("Nie udało się zarejestrować skrótu", failed.joined(separator: ", ")) }
    }

    func alert(_ message: String, _ detail: String) {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = message
        a.informativeText = detail
        a.runModal()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        statusItem.isVisible = true
        return false
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.items.first?.state = SMAppService.mainApp.status == .enabled ? .on : .off
    }

    @objc func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() }
            else { try SMAppService.mainApp.register() }
        } catch {
            alert("Nie udało się zmienić uruchamiania przy logowaniu", error.localizedDescription)
        }
    }
}

// MARK: - Main

if CommandLine.arguments.contains("--selftest") {
    selfTest()
    exit(0)
}

let switcher = Switcher()

#if DEMO
if CommandLine.arguments.contains("--list") {
    switcher.refresh(switcher.regularApps)
    while !switcher.refreshing.isEmpty { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.05)) }
    for w in switcher.orderedWindows() {
        print(w.id, w.app.localizedName ?? "?", "on:", w.onScreen, "min:", w.minimized, "hidden:", w.hidden, "titleLen:", w.title.count)
    }
    exit(0)
}
#endif

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.delegate = switcher
app.run()
