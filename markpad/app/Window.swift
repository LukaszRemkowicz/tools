import AppKit
import WebKit

private let indexURL = URL(string: "markpad://app/index.html")!

/// The self test has no key window of its own, so it names one.
var keyWindow: () -> NSWindow? = { NSApp.keyWindow }

/// Above this a document opens as plain source (the same limit is in editor.js).
let liveLimit = 1_000_000

/// Takes over file drops; text drags stay with WebKit.
final class EditorWebView: WKWebView {
    weak var owner: EditorWindowController?

    private func files(_ info: NSDraggingInfo) -> [URL] {
        info.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        files(sender).isEmpty ? super.draggingEntered(sender) : .copy
    }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        files(sender).isEmpty ? super.draggingUpdated(sender) : .copy
    }
    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        files(sender).isEmpty ? super.prepareForDragOperation(sender) : true
    }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let dropped = files(sender)
        guard !dropped.isEmpty else { return super.performDragOperation(sender) }
        // after the drag session ends, so a save sheet can open
        DispatchQueue.main.async { [weak owner] in owner?.accept(dropped) }
        return true
    }
}

/// Markdown for an image, or for a link to a file: relative to `folder` when both share a volume, else the full path.
func imageLink(_ image: URL, from folder: URL?, picture: Bool = true) -> String {
    var path = image.standardizedFileURL.path
    func volume(_ url: URL) -> URL? { try? url.resourceValues(forKeys: [.volumeURLKey]).volume }
    if let folder, volume(folder) == volume(image) {
        let base = folder.standardizedFileURL.pathComponents, target = image.standardizedFileURL.pathComponents
        let common = zip(base, target).prefix { $0 == $1 }.count
        path = (Array(repeating: "..", count: base.count - common) + target.dropFirst(common)).joined(separator: "/")
        // the document's own folder has no relative path
        if path.isEmpty { return imageLink(image, from: nil, picture: picture) }
        // "a:b.png" would read as a URL scheme
        if path.prefix(while: { $0 != "/" }).contains(":") || (Prefs.flag("dotSlash") && !path.hasPrefix("..")) { path = "./" + path }
    }
    let allowed = CharacterSet.urlPathAllowed.subtracting(CharacterSet(charactersIn: "()"))
    let name = image.deletingPathExtension().lastPathComponent.filter { $0 != "[" && $0 != "]" && $0 != "\\" }
    return (picture ? "!" : "") + "[\(name)](\(path.addingPercentEncoding(withAllowedCharacters: allowed) ?? path))"
}

/// The self test has one of its own.
var clipboard = NSPasteboard.general

/// The screen without the menu bar and the Dock. The self test must stay off the real one.
func screenArea(_ window: NSWindow) -> NSRect {
    uiTestFile == nil ? (window.screen ?? NSScreen.main)?.visibleFrame ?? window.frame : NSRect(x: -20000, y: -20000, width: 1512, height: 949)
}

/// A double click on the title bar or on the empty part of the strip fills the screen, or goes back.
final class EditorWindow: NSWindow {
    private var swallowing = false
    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown, event.clickCount == 2, isBar(event.locationInWindow) {
            swallowing = true
            return toggleFill()
        }
        // the title bar would act on the same double click once more
        if event.type == .leftMouseUp, swallowing {
            swallowing = false
            return
        }
        super.sendEvent(event)
    }

    private func isBar(_ point: NSPoint) -> Bool {
        guard let hit = contentView?.superview?.hitTest(point) else { return false }
        if hit === (windowController as? EditorWindowController)?.strip { return true }
        return point.y > contentLayoutRect.maxY && (!(hit is NSControl) || hit is NSTextField)
    }

    func toggleFill() {
        guard !styleMask.contains(.fullScreen) else { return }
        let area = screenArea(self)
        if abs(frame.width - area.width) > 2 || abs(frame.height - area.height) > 2 {
            Prefs.smallFrame = frameDescriptor
            setFrame(area, display: true, animate: true)
        } else {
            restore(Prefs.smallFrame, animate: true)
        }
    }

    /// `saved`, or the size of a first launch; always wholly on the screen.
    func restore(_ saved: String?, animate: Bool = false) {
        var target = NSRect(x: 0, y: 0, width: 1100, height: 750)
        let numbers = (saved ?? "").split(separator: " ").compactMap { Double($0) }
        let area = screenArea(self)
        if numbers.count >= 4 { target = NSRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3]) }
        else { target.origin = NSPoint(x: area.midX - 550, y: area.midY - 375) }
        target.size.width = min(target.width, area.width)
        target.size.height = min(target.height, area.height)
        target.origin.x = min(max(target.minX, area.minX), area.maxX - target.width)
        target.origin.y = min(max(target.minY, area.minY), area.maxY - target.height)
        setFrame(target, display: true, animate: animate)
    }
}

final class EditorWindowController: NSWindowController, WKScriptMessageHandler, WKNavigationDelegate,
    NSWindowDelegate, NSSplitViewDelegate {

    let sidebar = Sidebar()
    let web: EditorWebView
    private let split = NSSplitViewController()
    private var sidebarItem: NSSplitViewItem!
    let strip = Page()
    let counter = StripButton(), outlineButton = StripButton(), sidebarButton = StripButton()
    let appearanceButton = StripButton(), plus = StripButton()
    let language = NSSegmentedControl(labels: ["PL", "EN"], trackingMode: .selectOne, target: nil, action: nil)
    let kinds = NSSegmentedControl(labels: ["Markdown", ""], trackingMode: .selectOne, target: nil, action: nil)
    /// The file last open on each side of the switch, and the one it was set for.
    private var last: [Bool: URL] = [:], noted: URL?
    private var total = Counts(), selected: Counts?
    let bigNote = NSTitlebarAccessoryViewController()
    private let bigLabel = NSTextField(labelWithString: "")
    private var big = false
    private(set) var ready = false
    private var pageRequested = false
    private var loadID = 0
    private var leaving: ((Bool) -> Void)?

    var markdown: MarkdownDocument? { document as? MarkdownDocument }

    init() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(SchemeHandler(), forURLScheme: "markpad")
        if uiTestFile != nil {
            config.userContentController.addUserScript(WKUserScript(source: """
                window.errors = [];
                addEventListener('error', e => errors.push(String(e.message)));
                addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
                addEventListener('securitypolicyviolation', e => errors.push(e.violatedDirective + ' ' + e.blockedURI));
                const log = console.error, warn = console.warn;
                console.error = (...a) => { errors.push(a.map(String).join(' ')); log(...a); };
                console.warn = (...a) => { errors.push(a.map(String).join(' ')); warn(...a); };
                """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        web = EditorWebView(frame: NSRect(x: 0, y: 0, width: 830, height: 750), configuration: config)
        let window = EditorWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 750),
                                  styleMask: [.titled, .closable, .miniaturizable, .resizable],
                                  backing: .buffered, defer: false)
        super.init(window: window)
        config.userContentController.add(self, name: "markpad")
        web.navigationDelegate = self
        web.owner = self
        web.pageZoom = Prefs.zoom

        let container = Page(frame: web.frame)
        // the page starts below the strip, so scrolled text is never covered by the buttons
        let height: CGFloat = 32
        web.frame.size.height -= height
        web.autoresizingMask = [.width, .height]
        strip.frame = NSRect(x: 0, y: container.bounds.height - height, width: container.bounds.width, height: height)
        strip.autoresizingMask = [.width, .minYMargin]
        // right to left, 12 px apart
        for (button, symbol, action, place) in [
            (plus, "plus", #selector(newWindowForTab(_:)), 1.0),
            (appearanceButton, "circle.lefthalf.filled", #selector(showAppearance(_:)), 2.0),
            (sidebarButton, "sidebar.left", #selector(toggleFileSidebar(_:)), 3.0),
            (outlineButton, "list.bullet", #selector(toggleOutline(_:)), 4.0),
        ] {
            button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
            button.action = action
            button.frame = NSRect(x: strip.bounds.width - place * 36, y: 4, width: 24, height: 24)
            button.autoresizingMask = .minXMargin
            strip.addSubview(button)
        }
        language.controlSize = .small
        language.font = .systemFont(ofSize: 10, weight: .medium)
        language.segmentDistribution = .fillEqually
        language.target = self
        language.action = #selector(switchLanguage(_:))
        language.frame = NSRect(x: strip.bounds.width - 4 * 36 - 12 - 60, y: 6, width: 60, height: 20)
        language.autoresizingMask = .minXMargin
        strip.addSubview(language)
        strip.isBar = true
        kinds.controlSize = .small
        kinds.font = .systemFont(ofSize: 10, weight: .medium)
        kinds.segmentDistribution = .fillEqually
        kinds.target = self
        kinds.action = #selector(switchKind(_:))
        kinds.frame = NSRect(x: 12, y: 6, width: 130, height: 20)
        strip.addSubview(kinds)
        counter.image = NSImage(systemSymbolName: "chevron.down", accessibilityDescription: nil)?
            .withSymbolConfiguration(.init(pointSize: 8, weight: .semibold))
        counter.imagePosition = .imageTrailing
        counter.font = .systemFont(ofSize: 12)
        counter.action = #selector(showStats(_:))
        counter.autoresizingMask = .minXMargin
        strip.addSubview(counter)
        strip.resized = { [weak self] in self?.arrangeCounter() }
        container.addSubview(web)
        container.addSubview(strip)
        let editor = NSViewController()
        editor.view = container

        sidebar.owner = self
        sidebarItem = NSSplitViewItem(viewController: sidebar)
        sidebarItem.canCollapse = true
        sidebarItem.minimumThickness = 225  // the three tabs in Polish
        sidebarItem.maximumThickness = 500
        sidebarItem.holdingPriority = NSLayoutConstraint.Priority(260)
        let divided = ThemedSplitView()
        divided.isVertical = true
        split.splitView = divided
        split.addSplitViewItem(sidebarItem)
        split.addSplitViewItem(NSSplitViewItem(viewController: editor))
        split.splitViewItems.forEach { $0.titlebarSeparatorStyle = .none }
        split.splitView.dividerStyle = .thin

        window.contentViewController = split
        shouldCascadeWindows = false
        window.restore(Prefs.windowFrame)
        // a second window must not cover the first one exactly
        if NSApp.windows.contains(where: { $0 !== window && $0 is EditorWindow && $0.isVisible && $0.frame == window.frame }) {
            window.setFrameOrigin(NSPoint(x: window.frame.minX + 24, y: window.frame.minY - 24))
        }
        window.isRestorable = false
        if uiTestFile != nil {
            hide(window)
            keepRendering(web)
        }
        window.delegate = self
        window.initialFirstResponder = web
        [counter, outlineButton, sidebarButton, appearanceButton, plus].forEach { $0.target = self }
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        let note = bigLabel
        note.font = .systemFont(ofSize: 11)
        note.textColor = .secondaryLabelColor
        note.alignment = .center
        note.frame = NSRect(x: 0, y: 0, width: 600, height: 20)
        bigNote.view = note
        bigNote.layoutAttribute = .bottom
        bigNote.isHidden = true
        window.addTitlebarAccessoryViewController(bigNote)
        split.view.layoutSubtreeIfNeeded()
        split.splitView.setPosition(Prefs.sidebarWidth, ofDividerAt: 0)
        sidebarItem.isCollapsed = Prefs.sidebarHidden
        NotificationCenter.default.addObserver(self, selector: #selector(splitResized),
                                               name: NSSplitView.didResizeSubviewsNotification, object: split.splitView)
        applyTheme()
        applyLanguage()
        loadPage()
    }

    required init?(coder: NSCoder) { fatalError() }

    @objc private func splitResized() {
        Prefs.sidebarHidden = sidebarItem.isCollapsed
        if !sidebarItem.isCollapsed { Prefs.sidebarWidth = sidebar.view.frame.width }
        updateStrip()
    }

    // MARK: strip

    /// Which toggles are on.
    func updateStrip() {
        guard let sidebarItem else { return }
        sidebarButton.isOn = !sidebarItem.isCollapsed
        outlineButton.isOn = !sidebarItem.isCollapsed && sidebar.tab == 1
    }

    /// The counter gives way first in a narrow window; the buttons never move together.
    func arrangeCounter() {
        counter.title = Prefs.stat.label(total, nil) + " "
        let usual = ceil(counter.intrinsicContentSize.width) + 8
        counter.title = Prefs.stat.label(total, selected) + " "
        counter.setAccessibilityLabel(counter.title)
        counter.isHidden = !Prefs.wordCount || strip.bounds.width < 640
        let width = ceil(counter.intrinsicContentSize.width) + 8
        counter.frame = NSRect(x: language.frame.minX - 12 - width, y: 4, width: width, height: 24)
        // in the middle of the empty part; a selection, which makes the counter longer, does not move it
        let edge = language.frame.minX - (counter.isHidden ? 0 : 12 + usual), size = kinds.frame.width
        kinds.frame.origin.x = max(12, min((edge - size) / 2, (counter.isHidden ? edge : counter.frame.minX) - 12 - size).rounded())
    }

    @objc private func switchLanguage(_ sender: NSSegmentedControl) {
        (NSApp.delegate as? AppDelegate)?.setLanguage(english: sender.selectedSegment == 1)
    }

    func applyLanguage() {
        language.selectedSegment = english ? 1 : 0
        kinds.setLabel(L("Inne", "Other"), forSegment: 1)
        for (view, name) in [
            (plus, L("Nowy dokument (⌘T)", "New document (⌘T)")), (appearanceButton, L("Wygląd", "Appearance")),
            (sidebarButton, L("Pokaż lub ukryj panel boczny (⇧⌘L)", "Show or hide the sidebar (⇧⌘L)")),
            (outlineButton, L("Spis treści (⌃⌘1)", "Outline (⌃⌘1)")), (language, L("Język", "Language")),
            (kinds, L("Pliki Markdown albo inne: tekst i kod", "Markdown files, or others: text and code")),
        ] as [(NSControl, String)] {
            view.toolTip = name
            view.setAccessibilityLabel(name)
        }
        counter.toolTip = L("Statystyki dokumentu", "Document statistics")
        bigLabel.stringValue = L("Duży dokument (ponad 1 000 000 znaków): tryb źródłowy, bez podglądu, żeby edycja nie zwalniała.",
                                 "Large document (over 1,000,000 characters): source mode, without the preview, to keep editing fast.")
        arrangeCounter()
        synchronizeWindowTitleWithDocumentName()
        sidebar.applyLanguage()
        if ready { applyOptions() }
    }

    func statsMenu() -> NSMenu {
        let menu = NSMenu()
        for (heading, counts, whole) in [(L("Dokument", "Document"), total, true), (L("Zaznaczenie", "Selection"), selected, false)] {
            guard let counts else { continue }
            menu.addItem(.sectionHeader(title: heading))
            for stat in Stat.allCases {
                let item = menu.addItem(withTitle: "\(stat.title): \(stat.value(counts))", action: #selector(chooseStat(_:)), keyEquivalent: "")
                item.target = self
                item.representedObject = stat.rawValue
                item.state = stat == Prefs.stat && whole ? .on : .off
            }
        }
        return menu
    }

    @objc private func chooseStat(_ sender: NSMenuItem) {
        Prefs.stat = Stat(rawValue: sender.representedObject as! String)!
        editorControllers.forEach { $0.arrangeCounter() }
    }

    @objc private func showStats(_ sender: NSButton) {
        statsMenu().popUp(positioning: nil, at: NSPoint(x: 0, y: sender.bounds.height + 4), in: sender)
    }

    @objc func toggleOutline(_ sender: Any?) {
        !sidebarItem.isCollapsed && sidebar.tab == 1 ? showFiles(sender) : showOutline(sender)
    }

    // MARK: web side

    private func loadPage() {
        ready = false
        pageRequested = false
        web.load(URLRequest(url: indexURL))
    }

    func js(_ body: String, _ arguments: [String: Any] = [:], then: ((Any?) -> Void)? = nil) {
        web.callAsyncJavaScript(body, arguments: arguments, in: nil, in: .page) { result in
            if case .failure(let error) = result { NSLog("Markpad JS: %@", "\(error)") }
            then?(try? result.get())
        }
    }

    /// The name of a file that is not Markdown, else "": the editor finds its language by it.
    private var otherName: String { markdown?.isPlain == true ? markdown?.source?.lastPathComponent ?? "" : "" }

    private var folderURL: String {
        var parts = URLComponents()
        parts.scheme = "markpad"
        parts.host = "file"
        let folder = markdown?.fileURL?.deletingLastPathComponent() ?? FileManager.default.homeDirectoryForCurrentUser
        parts.path = folder.path.hasSuffix("/") ? folder.path : folder.path + "/"
        return parts.string!
    }

    func load(keepScroll: Bool = false) {
        guard ready, let markdown else { return }
        loadID += 1
        big = markdown.file.text.utf16.count > liveLimit
        bigNote.isHidden = !big || markdown.isPlain
        js("window.markpad.load(text, dir, id, keep, file)",
           ["text": markdown.file.text, "dir": folderURL, "id": loadID, "keep": keepScroll, "file": otherName])
    }

    func applyModes() {
        guard ready else { return }
        js("window.markpad.setModes(m)", ["m": ["focus": Prefs.focusMode, "typewriter": Prefs.typewriter]])
    }

    func applyOptions() {
        guard ready else { return }
        js("window.markpad.setOptions(o)", ["o": Prefs.options.merging(["english": english]) { $1 }])
    }

    func applyTheme() {
        window?.backgroundColor = NSColor(hex: Theme.current.panel)
        [strip, strip.superview, split.splitView].forEach { $0?.needsDisplay = true }
        [counter, outlineButton, sidebarButton, appearanceButton, plus].forEach { $0.restyle() }
        sidebar.applyTheme()
        updateStrip()
        arrangeCounter()
        guard ready else { return }
        js("window.markpad.setTheme(name)", ["name": Theme.current.id])
    }

    func appearanceMenu() -> NSMenu {
        let menu = NSMenu()
        menu.items = Theme.menuItems()
        return menu
    }

    @objc private func showAppearance(_ sender: NSButton) {
        // a button's coordinates grow downwards
        appearanceMenu().popUp(positioning: nil, at: NSPoint(x: 0, y: sender.bounds.height + 4), in: sender)
    }

    override func showWindow(_ sender: Any?) {
        if uiTestFile != nil { window?.orderBack(nil) } else { super.showWindow(sender) }
    }

    override var document: AnyObject? {
        didSet {
            guard markdown != nil else { return }
            load()
            noteDocument()
        }
    }

    func documentMoved() {
        if ready { js("window.markpad.setBase(dir, file)", ["dir": folderURL, "file": otherName]) }
        noteDocument()
    }

    private func showKind(other: Bool) {
        kinds.selectedSegment = other ? 1 : 0
        sidebar.other = other
    }

    /// The switch goes back to the document's own side.
    private func followDocument() {
        showKind(other: markdown?.isPlain == true)
        if let url = markdown?.fileURL { sidebar.reveal(url) }
    }

    @objc private func switchKind(_ sender: NSSegmentedControl) { choose(other: sender.selectedSegment == 1) }

    /// Shows the other files and goes back to the one last open among them.
    func choose(other: Bool) {
        showKind(other: other)
        if other == (markdown?.isPlain == true) { return followDocument() }
        if let url = last[other], FileManager.default.fileExists(atPath: url.path) { return open(url) }
        if sidebarItem.isCollapsed { showFiles(nil) }
    }

    private func noteDocument() {
        let url = markdown?.fileURL
        // a save sets the same address again: the side the user has just chosen stays
        if url == nil || url != noted { showKind(other: markdown?.isPlain == true) }
        noted = url
        guard let url else { return }
        last[markdown?.isPlain == true] = url
        Prefs.lastDocument = url.path
        sidebar.reveal(url)
    }

    func windowDidResize(_ notification: Notification) { rememberFrame() }
    func windowDidMove(_ notification: Notification) { rememberFrame() }
    private func rememberFrame() {
        guard let window, !window.styleMask.contains(.fullScreen) else { return }
        Prefs.windowFrame = window.frameDescriptor
    }

    /// The Zoom command and the green button with Option do the same as the double click.
    func windowShouldZoom(_ window: NSWindow, toFrame newFrame: NSRect) -> Bool {
        (window as? EditorWindow)?.toggleFill()
        return false
    }

    func windowDidBecomeMain(_ notification: Notification) {
        if let url = markdown?.fileURL { Prefs.lastDocument = url.path }
    }

    func windowWillClose(_ notification: Notification) {
        web.configuration.userContentController.removeScriptMessageHandler(forName: "markpad")
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        if type == "ready" {
            ready = true
            applyTheme()
            applyModes()
            applyOptions()
            load()
            return
        }
        if type == "link" {
            if let href = body["href"] as? String { follow(href) }
            return
        }
        if type == "copy", let text = body["text"] as? String {
            clipboard.clearContents()
            clipboard.setString(text, forType: .string)
            if let html = body["html"] as? String, !html.isEmpty { clipboard.setString(html, forType: .html) }
            return
        }
        if type == "zoom", let step = body["step"] as? Double { return setZoom(web.pageZoom * (step > 0 ? 1.1 : 1 / 1.1)) }
        // a late message from the previous document must never land in this one
        guard body["id"] as? Int == loadID else { return }
        switch type {
        case "change":
            guard let text = body["text"] as? String, let markdown else { return }
            markdown.file.text = text
            markdown.updateChangeCount(.changeDone)
        case "outline":
            sidebar.setOutline(body["items"] as? [[String: Any]] ?? [])
        case "stats":
            total = Counts(body["total"]) ?? Counts()
            selected = Counts(body["selection"])
            arrangeCounter()
        default:
            break
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let initial = !pageRequested && action.request.url == indexURL
        pageRequested = pageRequested || initial
        decisionHandler(initial ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadPage() }

    private func follow(_ href: String) {
        guard uiTestFile == nil else { return }
        var link = href
        if link.hasPrefix("www.") { link = "http://" + link }
        if let scheme = link.range(of: "^[A-Za-z][A-Za-z0-9+.-]+:", options: .regularExpression) {
            let name = link[scheme].dropLast().lowercased()
            if ["http", "https", "mailto"].contains(name), let url = URL(string: link) {
                NSWorkspace.shared.open(url)
                return
            }
            if name != "file" { return }
            link = URL(string: link)?.path ?? ""
        } else if link.contains("@") && !link.contains("/"), let url = URL(string: "mailto:" + link) {
            NSWorkspace.shared.open(url)
            return
        }
        link = String(link.prefix { $0 != "#" })
        link = link.removingPercentEncoding ?? link
        guard !link.isEmpty, link.hasPrefix("/") || markdown?.fileURL != nil else { return }
        let url = URL(fileURLWithPath: link, relativeTo: markdown?.fileURL?.deletingLastPathComponent()).standardizedFileURL
        guard FileManager.default.fileExists(atPath: url.path) else { return NSSound.beep() }
        if isText(url) {
            open(url)
        } else {
            // only ever reveal: opening could launch a program
            NSWorkspace.shared.activateFileViewerSelecting([url])
        }
    }

    // MARK: swapping the document in this window

    /// Saves (or asks about) the current document. The editor takes no input until the outcome is known.
    func leaveDocument(_ then: @escaping (Bool) -> Void) {
        guard leaving == nil, let markdown else { return }
        leaving = then
        // the round trip also guarantees that every earlier `change` message has arrived
        settle(after: "window.markpad?.lock(true)") {
            markdown.canClose(withDelegate: self,
                              shouldClose: #selector(self.document(_:shouldClose:contextInfo:)), contextInfo: nil)
        }
    }

    @objc private func document(_ document: NSDocument, shouldClose: Bool, contextInfo: UnsafeMutableRawPointer?) {
        let then = leaving
        leaving = nil
        if !shouldClose { unlock() }
        then?(shouldClose)
    }

    /// Runs `then` once every change typed so far has arrived: a round trip, because messages keep their order.
    /// A web process that does not answer within 3 s is given up on; the last text received stands.
    func settle(after script: String = "return 0", _ then: @escaping () -> Void) {
        guard ready else { return then() }
        var done = false
        let finish = {
            guard !done else { return }
            done = true
            then()
        }
        js(script) { _ in finish() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: finish)
    }

    func unlock() { js("window.markpad?.lock(false)") }

    func show(_ next: MarkdownDocument) {
        let old = markdown
        NSDocumentController.shared.addDocument(next)
        old?.removeWindowController(self)
        next.addWindowController(self)
        old?.updateChangeCount(.changeCleared)
        old?.close()
        synchronizeWindowTitleWithDocumentName()
    }

    private func goto(_ line: Int?) {
        guard let line else { return }
        window?.makeFirstResponder(web)
        js("window.markpad.gotoLine(n)", ["n": line])
    }

    /// `line` is jumped to once the document is in the editor.
    func open(_ url: URL, line: Int? = nil) {
        if let other = NSDocumentController.shared.document(for: url) {
            if other !== markdown { other.showWindows(); followDocument() }
            (other.windowControllers.first as? EditorWindowController)?.goto(line)
            return
        }
        let next: MarkdownDocument
        do {
            next = try MarkdownDocument(contentsOf: url, ofType: isMarkdown(url) ? markdownType : plainType)
        } catch {
            followDocument()
            presentError(error)
            return
        }
        leaveDocument { [weak self] left in
            guard let self else { return }
            // the question may have taken long: another window may hold the file now
            if left, let other = NSDocumentController.shared.document(for: url), other !== self.markdown {
                self.unlock()
                self.followDocument()
                other.showWindows()
                (other.windowControllers.first as? EditorWindowController)?.goto(line)
            } else if left {
                self.show(next)
                NSDocumentController.shared.noteNewRecentDocumentURL(url)
                // queued behind the load that `show` started
                self.goto(line)
            } else {
                self.followDocument()
            }
        }
    }

    // MARK: drop

    func accept(_ urls: [URL]) {
        var links: [String] = []
        let home = markdown?.fileURL?.deletingLastPathComponent(), folder = Prefs.flag("relativeImages") ? home : nil
        let code = markdown?.isPlain == true  // no Markdown links in code
        for url in urls {
            var isDirectory: ObjCBool = false
            guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) else { continue }
            if isDirectory.boolValue && !NSWorkspace.shared.isFilePackage(atPath: url.path) {
                if !code, Prefs.text("dropFolder") == "link" { links.append(imageLink(url, from: home, picture: false)); continue }
                showFiles(nil)
                sidebar.reveal(url, expand: true)
            } else if isText(url) {
                guard !code, Prefs.text("dropMarkdown") == "link" else { return open(url) }
                links.append(imageLink(url, from: home, picture: false))
            } else if !code, SchemeHandler.images[url.pathExtension.lowercased()] != nil {
                links.append(imageLink(placed(url), from: folder))
            }
        }
        if !links.isEmpty { js("window.markpad.insert(text)", ["text": links.joined(separator: "\n")]) }
    }

    /// The image where the settings want it: a copy beside the document, never over another file, or the original.
    private func placed(_ image: URL) -> URL {
        guard let document = markdown?.fileURL else { return image }
        var folder = document.deletingLastPathComponent()
        switch Prefs.text("imageCopy") {
        case "folder": break
        case "assets": folder.appendPathComponent("assets")
        case "named": folder.appendPathComponent(document.deletingPathExtension().lastPathComponent + ".assets")
        default: return image
        }
        // a link to a picture would point nowhere from another folder
        let files = FileManager.default, original = image.resolvingSymlinksInPath(), name = image.deletingPathExtension().lastPathComponent
        do {
            try files.createDirectory(at: folder, withIntermediateDirectories: true)
            var copy = folder.appendingPathComponent(image.lastPathComponent), n = 2
            while files.fileExists(atPath: copy.path) {
                if files.contentsEqual(atPath: copy.path, andPath: original.path) { return copy }
                copy = folder.appendingPathComponent("\(name) \(n)").appendingPathExtension(image.pathExtension)
                n += 1
            }
            try files.copyItem(at: original, to: copy)
            return copy
        } catch {
            _ = presentError(ExportError(L("Nie udało się skopiować obrazu.", "The image could not be copied."),
                                         L("W dokumencie będzie ścieżka do oryginału.", "The document will point to the original.")))
            return image
        }
    }

    // MARK: menu

    @objc func webCmd(_ sender: NSMenuItem) {
        let name = sender.representedObject as! String
        // Cmd+Z in a text field, a panel or another window is that field's, never the document's
        if name == "undo" || name == "redo", let key = keyWindow() ?? window, key !== window || key.firstResponder is NSText {
            key.firstResponder?.tryToPerform(Selector((name + ":")), with: sender)
            return
        }
        js("window.markpad.cmd(name)", ["name": name])
    }

    // a document without an undo manager would leave its own text fields without one too
    private let fieldUndo = UndoManager()
    func windowWillReturnUndoManager(_ window: NSWindow) -> UndoManager? { fieldUndo }

    override func newWindowForTab(_ sender: Any?) {
        guard let next = try? NSDocumentController.shared.openUntitledDocumentAndDisplay(false) else { return }
        next.makeWindowControllers()
        if let new = next.windowControllers.first?.window { window?.addTabbedWindow(new, ordered: .above) }
        next.showWindows()
    }

    @objc func toggleFileSidebar(_ sender: Any?) { sidebarItem.animator().isCollapsed.toggle() }
    @objc func showFiles(_ sender: Any?) { sidebarItem.isCollapsed = false; sidebar.select(tab: 0); updateStrip() }
    @objc func showOutline(_ sender: Any?) { sidebarItem.isCollapsed = false; sidebar.select(tab: 1); updateStrip() }
    @objc func showSearch(_ sender: Any?) { sidebarItem.isCollapsed = false; sidebar.select(tab: 2) }
    @objc func zoomIn(_ sender: Any?) { setZoom(web.pageZoom * 1.1) }
    @objc func zoomOut(_ sender: Any?) { setZoom(web.pageZoom / 1.1) }
    @objc func zoomReset(_ sender: Any?) { setZoom(1) }

    private func setZoom(_ zoom: Double) {
        appDelegate?.set("zoom", min(max(zoom, 0.5), 3))
    }
}

extension EditorWindowController: NSMenuItemValidation {
    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        !(big && item.action == #selector(webCmd(_:)) && item.representedObject as? String == "source")
    }
}
