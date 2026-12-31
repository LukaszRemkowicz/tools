import AppKit
import UniformTypeIdentifiers

enum Prefs {
    static var lightTheme: String {
        get { get("lightTheme") as? String ?? "github" }
        set { set(newValue, "lightTheme") }
    }
    static var darkTheme: String {
        get { get("darkTheme") as? String ?? "github" }
        set { set(newValue, "darkTheme") }
    }
    private static var usesDark: Bool { systemIsDark() && flag("separateDark") }
    /// The theme for the mode macOS is in now.
    static var theme: String {
        get { usesDark ? darkTheme : lightTheme }
        set { if usesDark { darkTheme = newValue } else { lightTheme = newValue } }
    }
    /// The options of the settings window and their defaults come from web/options.js (dist/options.json).
    static let defaults = (try? Data(contentsOf: SchemeHandler.webRoot.appendingPathComponent("options.json")))
        .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
    /// All of them as they are now, for the pages.
    static var options: [String: Any] { defaults.merging(defaults.keys.compactMap { key in get(key).map { (key, $0) } }) { $1 } }
    static func flag(_ key: String) -> Bool { (get(key) ?? defaults[key]) as? Bool ?? false }
    static func text(_ key: String) -> String { (get(key) ?? defaults[key]) as? String ?? "" }
    static func number(_ key: String) -> Double { (get(key) ?? defaults[key]) as? Double ?? 0 }
    /// False when there is no such option or the value is of another kind.
    static func store(_ key: String, _ value: Any) -> Bool {
        guard let usual = defaults[key], CFGetTypeID(usual as CFTypeRef) == CFGetTypeID(value as CFTypeRef) else { return false }
        set(value, key)
        return true
    }
    static func reset() { defaults.keys.forEach { set(nil, $0) } }

    static var openLastFile: Bool { flag("openLastFile") }
    static var textSize: Int { Int(number("textSize")) }
    static var settingsSection: String {
        get { get("settingsSection") as? String ?? "files" }
        set { set(newValue, "settingsSection") }
    }
    static var exportFolder: String? {
        get { get("lastExportFolder") as? String }
        set { set(newValue, "lastExportFolder") }
    }
    static var zoom: Double { number("zoom") }
    static var sidebarWidth: Double {
        get { get("sidebarWidth") as? Double ?? 270 }
        set { set(newValue, "sidebarWidth") }
    }
    static var sidebarHidden: Bool {
        get { get("sidebarHidden") as? Bool ?? false }
        set { set(newValue, "sidebarHidden") }
    }
    static var markdownOnly: Bool { flag("markdownOnly") }
    static var showHidden: Bool { flag("showHidden") }
    static var stat: Stat {
        get { (get("stat") as? String).flatMap(Stat.init) ?? .words }
        set { set(newValue.rawValue, "stat") }
    }
    static var wordCount: Bool { flag("wordCount") }
    static var focusMode: Bool { flag("focusMode") }
    static var typewriter: Bool { flag("typewriter") }
    /// The window as it was last left, and as it was before it filled the screen.
    static var windowFrame: String? {
        get { get("NSWindow Frame MarkpadWindow") as? String }
        set { set(newValue, "NSWindow Frame MarkpadWindow") }
    }
    static var smallFrame: String? {
        get { get("smallFrame") as? String }
        set { set(newValue, "smallFrame") }
    }
    static var lastDocument: String? {
        get { get("lastDocument") as? String }
        set { set(newValue, "lastDocument") }
    }
    /// macOS keeps an app's language here: its own panels (open, save) follow from the next launch.
    static func setLanguage(_ name: String) { set([name], "AppleLanguages") }
    /// The system's language until chosen otherwise. When it is neither of ours: English, where macOS would take Polish,
    /// the first one in Info.plist.
    static func startLanguage() {
        if !Locale.preferredLanguages.contains(where: { ["pl", "en"].contains($0.prefix { $0 != "-" }) }) { setLanguage("en") }
    }
    /// The UI self test keeps its settings in memory, away from the user's.
    private static var testValues: [String: Any] = [:]
    private static func get(_ key: String) -> Any? {
        uiTestFile == nil ? UserDefaults.standard.object(forKey: key) : testValues[key]
    }
    private static func set(_ value: Any?, _ key: String) {
        if uiTestFile == nil { UserDefaults.standard.set(value, forKey: key) } else { testValues[key] = value }
    }
}

/// The language of the running app; switched from the strip.
var english = uiTestFile == nil && !args.contains("--selftest") && Bundle.main.preferredLocalizations.first == "en"
func L(_ polish: String, _ inEnglish: String) -> String { english ? inEnglish : polish }

/// Read from the user defaults: NSApp.appearance, once set, hides the system's mode. The self test replaces it.
var systemIsDark: () -> Bool = { UserDefaults.standard.string(forKey: "AppleInterfaceStyle") == "Dark" }

/// The self test's files stay out of "recent documents", and so does everything when the user wants no such list.
final class DocumentController: NSDocumentController {
    static var testNoted: [URL] = []

    /// By name: for the system .ts is a video, and .toml nothing at all.
    override func typeForContents(of url: URL) throws -> String {
        isMarkdown(url) ? markdownType : isOther(url) ? plainType : try super.typeForContents(of: url)
    }
    override func beginOpenPanel(_ openPanel: NSOpenPanel, forTypes inTypes: [String]?, completionHandler: @escaping (Int) -> Void) {
        let others = otherExtensions.compactMap { UTType(filenameExtension: $0)?.identifier }
        super.beginOpenPanel(openPanel, forTypes: inTypes.map { $0 + others }, completionHandler: completionHandler)
    }

    override func noteNewRecentDocumentURL(_ url: URL) {
        guard Prefs.flag("keepRecent") else { return }
        if uiTestFile == nil { super.noteNewRecentDocumentURL(url) } else { Self.testNoted.append(url) }
    }
}

var appDelegate: AppDelegate? { NSApp.delegate as? AppDelegate }

var editorControllers: [EditorWindowController] {
    NSDocumentController.shared.documents.flatMap { $0.windowControllers }.compactMap { $0 as? EditorWindowController }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, NSMenuItemValidation {
    let settings = SettingsWindowController()
    lazy var about = AboutWindowController()

    func applicationWillFinishLaunching(_ notification: Notification) {
        buildMenu()
        applyTheme()
        DistributedNotificationCenter.default().addObserver(
            self, selector: #selector(systemThemeChanged), name: Notification.Name("AppleInterfaceThemeChangedNotification"),
            object: nil, suspensionBehavior: .deliverImmediately)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        dropSecondRecentList()
        // shortcut: polls open files once a second, use FSEvents if hundreds of documents are open
        Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
            NSDocumentController.shared.documents.forEach { ($0 as? MarkdownDocument)?.checkDisk() }
        }
        // the self test must not take the keyboard away from whatever is in use
        if let file = uiTestFile { args.contains("--repairs") || args.contains("--child") ? runRepairTest(file) : args.contains("--themes") ? runThemeTest(file) : args.contains("--options") ? runOptionTest(file) : runUITest(file) } else { NSApp.activate(ignoringOtherApps: true) }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { Prefs.flag("quitLast") }

    func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool { uiTestFile == nil }

    // text still on its way from the editors would not count as unsaved: collect it, then review
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let waiting = DispatchGroup()
        for controller in editorControllers {
            waiting.enter()
            controller.settle { waiting.leave() }
        }
        waiting.notify(queue: .main) {
            // only documents with changes are reviewed
            for case let document as MarkdownDocument in NSDocumentController.shared.documents where document.isGone { document.updateChangeCount(.changeDone) }
            NSDocumentController.shared.reviewUnsavedDocuments(
                withAlertTitle: nil, cancellable: true, delegate: self,
                didReviewAllSelector: #selector(self.documentController(_:didReviewAll:contextInfo:)), contextInfo: nil)
        }
        return .terminateLater
    }

    @objc private func documentController(_ controller: NSDocumentController, didReviewAll: Bool,
                                          contextInfo: UnsafeMutableRawPointer?) {
        NSApp.reply(toApplicationShouldTerminate: didReviewAll)
    }

    func applicationOpenUntitledFile(_ sender: NSApplication) -> Bool {
        guard Prefs.openLastFile, let path = Prefs.lastDocument, FileManager.default.fileExists(atPath: path) else {
            return (try? NSDocumentController.shared.openUntitledDocumentAndDisplay(true)) != nil
        }
        openInNewWindow(URL(fileURLWithPath: path))
        return true
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        editorControllers.forEach { $0.sidebar.refresh() }
    }

    // MARK: theme

    /// At once: menus, open windows and the page.
    func setLanguage(english on: Bool) {
        guard on != english else { return }
        english = on
        Prefs.setLanguage(on ? "en" : "pl")
        renameMenu()
        settings.refresh()
        let aboutShown = about.window?.isVisible == true
        about.close()
        about = AboutWindowController()
        if aboutShown { showAbout(nil) }
        editorControllers.forEach { $0.applyLanguage() }
    }

    func applyTheme() {
        NSApp.appearance = NSAppearance(named: Theme.current.isDark ? .darkAqua : .aqua)
        editorControllers.forEach { $0.applyTheme() }
    }

    @objc func setTheme(_ sender: NSMenuItem) {
        Prefs.theme = sender.representedObject as! String
        applyTheme()
        settings.refresh()
    }

    // on the next turn of the run loop, when the defaults already hold the new mode
    @objc func systemThemeChanged() {
        DispatchQueue.main.async { self.applyTheme() }
    }

    @objc func showAbout(_ sender: Any?) { about.showWindow(sender) }

    @objc func showSettings(_ sender: Any?) { settings.showWindow(sender) }

    /// An option from the settings window, a menu or the tree: kept, then applied to everything that is open.
    func set(_ key: String, _ value: Any) {
        guard Prefs.store(key, value) else { return }
        apply(key)
        settings.refresh()
    }

    func resetOptions() {
        Prefs.reset()
        // each of these stands for its whole group
        ["lightTheme", "zoom", "showHidden", "foldOutline", "wordCount", "focusMode", "textSize"].forEach(apply)
        settings.refresh()
    }

    private func apply(_ key: String) {
        switch key {
        case "lightTheme", "darkTheme", "separateDark": applyTheme()
        case "zoom": editorControllers.forEach { $0.web.pageZoom = Prefs.zoom }
        case "markdownOnly", "showHidden": editorControllers.forEach { $0.sidebar.applyFilter() }
        case "foldOutline": editorControllers.forEach { $0.sidebar.arrangeOutline() }
        case "wordCount", "readingSpeed": editorControllers.forEach { $0.arrangeCounter() }
        case "focusMode", "typewriter": editorControllers.forEach { $0.applyModes() }
        case "keepRecent": if !Prefs.flag(key) { NSDocumentController.shared.clearRecentDocuments(nil) }
        default: editorControllers.forEach { $0.applyOptions() }
        }
    }

    @objc func toggleHidden(_ sender: Any?) { set("showHidden", !Prefs.showHidden) }
    @objc func toggleWordCount(_ sender: Any?) { set("wordCount", !Prefs.wordCount) }
    @objc func toggleFocusMode(_ sender: Any?) { set("focusMode", !Prefs.focusMode) }
    @objc func toggleTypewriter(_ sender: Any?) { set("typewriter", !Prefs.typewriter) }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(toggleHidden(_:)) { item.state = Prefs.showHidden ? .on : .off }
        if item.action == #selector(toggleWordCount(_:)) { item.state = Prefs.wordCount ? .on : .off }
        if item.action == #selector(toggleFocusMode(_:)) { item.state = Prefs.focusMode ? .on : .off }
        if item.action == #selector(toggleTypewriter(_:)) { item.state = Prefs.typewriter ? .on : .off }
        if item.action == #selector(setTheme(_:)) {
            item.state = item.representedObject as? String == Theme.current.id ? .on : .off
        }
        return true
    }

    // MARK: menu

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        for url in NSDocumentController.shared.recentDocumentURLs {
            let item = menu.addItem(withTitle: url.lastPathComponent, action: #selector(openRecent(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = url
            item.toolTip = url.path
        }
        menu.addItem(.separator())
        menu.addItem(withTitle: L("Wyczyść", "Clear Menu"), action: #selector(NSDocumentController.clearRecentDocuments(_:)), keyEquivalent: "")
    }

    @objc private func openRecent(_ sender: NSMenuItem) { openInNewWindow(sender.representedObject as! URL) }

    /// Our own items, in order; macOS adds more (Share, dictation) that must survive a change of language.
    private var ownItems: [NSMenuItem] = []

    private func buildMenu() {
        let main = makeMenu()
        ownItems = items(main)
        NSApp.windowsMenu = main.items.last?.submenu
        NSApp.mainMenu = main
    }

    /// macOS adds its own list of recent files beside ours; ours changes its language at once.
    private func dropSecondRecentList() {
        for menu in ownItems.compactMap(\.submenu) {
            for item in menu.items where !ownItems.contains(item)
                && item.submenu?.items.contains(where: { $0.action == #selector(NSDocumentController.clearRecentDocuments(_:)) }) == true {
                menu.removeItem(item)
            }
        }
    }

    private func renameMenu() {
        for (item, fresh) in zip(ownItems, items(makeMenu())) {
            item.title = fresh.title
            if let submenu = fresh.submenu { item.submenu?.title = submenu.title }
        }
        SystemWords.rename((NSApp.mainMenu.map(items) ?? []).filter { !ownItems.contains($0) })
    }

    private func items(_ menu: NSMenu) -> [NSMenuItem] { menu.items.flatMap { [$0] + ($0.submenu.map(items) ?? []) } }

    private func makeMenu() -> NSMenu {
        let main = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let sub = NSMenu(title: title)
            items.forEach(sub.addItem)
            main.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = sub
            return sub
        }
        func item(_ title: String, _ action: Selector?, _ key: String = "",
                  _ mods: NSEvent.ModifierFlags = .command, _ value: Any? = nil) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            item.representedObject = value
            return item
        }
        func web(_ title: String, _ name: String, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            item(title, #selector(EditorWindowController.webCmd(_:)), key, mods, name)
        }
        func mine(_ title: String, _ action: Selector, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let entry = item(title, action, key, mods)
            entry.target = self
            return entry
        }
        func export(_ title: String, _ kind: ExportKind) -> NSMenuItem {
            item(title, #selector(EditorWindowController.exportDocument(_:)), "", .command, kind.rawValue)
        }
        let sep = { NSMenuItem.separator() }
        let exports = item(L("Eksportuj", "Export"), nil)
        exports.submenu = NSMenu(title: L("Eksportuj", "Export"))
        [export("PDF…", .pdf), export("HTML…", .html), export(L("HTML bez stylów…", "HTML without Styles…"), .bare), export(L("Obraz PNG…", "PNG Image…"), .png), sep(),
         export("Word (.docx)…", .docx), export("OpenDocument (.odt)…", .odt), export("RTF…", .rtf), export("ePub…", .epub),
        ].forEach { exports.submenu?.addItem($0) }

        _ = menu("Markpad", [
            item(L("O programie Markpad", "About Markpad"), #selector(showAbout(_:))), sep(),
            mine(L("Ustawienia…", "Settings…"), #selector(showSettings(_:)), ","), sep(),
            item(L("Ukryj Markpad", "Hide Markpad"), #selector(NSApplication.hide(_:)), "h"),
            item(L("Ukryj pozostałe", "Hide Others"), #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item(L("Pokaż wszystkie", "Show All"), #selector(NSApplication.unhideAllApplications(_:))), sep(),
            item(L("Zakończ Markpad", "Quit Markpad"), #selector(NSApplication.terminate(_:)), "q"),
        ])

        let recent = item(L("Ostatnio otwarte", "Open Recent"), nil)
        recent.submenu = NSMenu(title: recent.title)
        recent.submenu?.delegate = self
        _ = menu(L("Plik", "File"), [
            item(L("Nowy", "New"), #selector(NSDocumentController.newDocument(_:)), "n"),
            item(L("Nowa karta", "New Tab"), #selector(NSResponder.newWindowForTab(_:)), "t"),
            item(L("Otwórz…", "Open…"), #selector(NSDocumentController.openDocument(_:)), "o"),
            recent, sep(),
            item(L("Zamknij", "Close"), #selector(NSWindow.performClose(_:)), "w"),
            item(L("Zachowaj", "Save"), #selector(NSDocument.save(_:)), "s"),
            item(L("Zachowaj jako…", "Save As…"), #selector(NSDocument.saveAs(_:)), "s", [.command, .shift]),
            item(L("Powiel", "Duplicate"), #selector(NSDocument.duplicate(_:))),
            item(L("Zmień nazwę…", "Rename…"), #selector(NSDocument.rename(_:))),
            item(L("Przenieś do…", "Move To…"), #selector(NSDocument.move(_:))),
            item(L("Przywróć", "Revert to Saved"), #selector(NSDocument.revertToSaved(_:))), sep(),
            exports,
            item(L("Drukuj…", "Print…"), #selector(EditorWindowController.printExport(_:)), "p"),
        ])
        _ = menu(L("Edycja", "Edit"), [
            web(L("Cofnij", "Undo"), "undo", "z"), web(L("Ponów", "Redo"), "redo", "z", [.command, .shift]), sep(),
            item(L("Wytnij", "Cut"), #selector(NSText.cut(_:)), "x"),
            item(L("Kopiuj", "Copy"), #selector(NSText.copy(_:)), "c"),
            item(L("Wklej", "Paste"), #selector(NSText.paste(_:)), "v"),
            item(L("Zaznacz wszystko", "Select All"), #selector(NSText.selectAll(_:)), "a"), sep(),
            web(L("Znajdź", "Find"), "find", "f"),
            item(L("Szukaj w folderze", "Find in Folder"), #selector(EditorWindowController.showSearch(_:)), "f", [.command, .shift]),
        ])
        _ = menu(L("Akapit", "Paragraph"),
            (1...6).map { web(L("Nagłówek \($0)", "Heading \($0)"), "h\($0)", "\($0)") } + [
                web(L("Akapit", "Paragraph"), "paragraph", "0"), sep(),
                web(L("Tabela", "Table"), "table", "t", [.command, .option]),
                web(L("Blok kodu", "Code Block"), "fence", "c", [.command, .option]),
                web(L("Blok matematyczny", "Math Block"), "math", "b", [.command, .option]),
                web(L("Cytat", "Quote"), "quote", "q", [.command, .option]), sep(),
                web(L("Lista numerowana", "Numbered List"), "ol", "o", [.command, .option]),
                web(L("Lista punktowana", "Bulleted List"), "ul", "u", [.command, .option]),
                web(L("Lista zadań", "Task List"), "task", "x", [.command, .option]), sep(),
                web(L("Linia pozioma", "Horizontal Line"), "hr", "-", [.command, .option]),
                web("Front matter", "frontmatter"),
            ])
        _ = menu("Format", [
            web(L("Pogrubienie", "Bold"), "bold", "b"), web(L("Kursywa", "Italic"), "italic", "i"),
            web(L("Kod", "Code"), "code", "`", [.control]), web(L("Przekreślenie", "Strikethrough"), "strike", "`", [.control, .shift]), sep(),
            web(L("Odnośnik", "Link"), "link", "k"), web(L("Obraz", "Image"), "image", "i", [.control, .command]),
        ])
        _ = menu(L("Widok", "View"), [
            web(L("Tryb źródłowy", "Source Mode"), "source", "/"),
            mine(L("Tryb skupienia", "Focus Mode"), #selector(toggleFocusMode(_:)), String(UnicodeScalar(NSF8FunctionKey)!), []),
            mine(L("Tryb maszyny do pisania", "Typewriter Mode"), #selector(toggleTypewriter(_:)), String(UnicodeScalar(NSF9FunctionKey)!), []), sep(),
            item(L("Panel boczny", "Sidebar"), #selector(EditorWindowController.toggleFileSidebar(_:)), "l", [.command, .shift]),
            item(L("Pliki", "Files"), #selector(EditorWindowController.showFiles(_:)), "3", [.control, .command]),
            item(L("Spis treści", "Outline"), #selector(EditorWindowController.showOutline(_:)), "1", [.control, .command]),
            mine(L("Pokaż ukryte pliki", "Show Hidden Files"), #selector(toggleHidden(_:)), ".", [.command, .shift]),
            mine(L("Licznik słów", "Word Count"), #selector(toggleWordCount(_:))), sep(),
            item(L("Powiększ", "Zoom In"), #selector(EditorWindowController.zoomIn(_:)), "="),
            item(L("Pomniejsz", "Zoom Out"), #selector(EditorWindowController.zoomOut(_:)), "-"),
            item(L("Rzeczywisty rozmiar", "Actual Size"), #selector(EditorWindowController.zoomReset(_:)), "0", [.command, .shift]),
        ])
        _ = menu(L("Motyw", "Theme"), Theme.menuItems())
        _ = menu(L("Okno", "Window"), [
            item(L("Minimalizuj", "Minimize"), #selector(NSWindow.performMiniaturize(_:)), "m"),
            item(L("Powiększ okno", "Zoom"), #selector(NSWindow.performZoom(_:))),
        ])
        return main
    }
}

func openInNewWindow(_ url: URL, tabIn parent: NSWindow? = nil) {
    NSDocumentController.shared.openDocument(withContentsOf: url, display: false) { document, _, error in
        guard let document else {
            if let error { NSApp.presentError(error) }
            return
        }
        if document.windowControllers.isEmpty {
            document.makeWindowControllers()
            if let parent, let window = document.windowControllers.first?.window {
                parent.addTabbedWindow(window, ordered: .above)
            }
        }
        document.showWindows()
    }
}
