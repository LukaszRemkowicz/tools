import AppKit

func isMarkdown(_ url: URL) -> Bool { ["md", "markdown"].contains(url.pathExtension.lowercased()) }
/// What opens besides Markdown, text and code: the list of web/options.js.
let otherExtensions = (try? Data(contentsOf: SchemeHandler.webRoot.appendingPathComponent("other.json")))
    .flatMap { try? JSONDecoder().decode([String].self, from: $0) } ?? []
func isOther(_ url: URL) -> Bool { otherExtensions.contains(url.pathExtension.lowercased()) }
/// What Markpad opens by itself; anything but Markdown is shown as text or code.
func isText(_ url: URL) -> Bool { isMarkdown(url) || isOther(url) }


private var background: NSColor { NSColor(hex: Theme.current.panel) }
private var foreground: NSColor { NSColor(hex: Theme.current.text) }
private var selection: NSColor { NSColor(hex: Theme.current.selection) }

final class ThemedSplitView: NSSplitView {
    override var dividerColor: NSColor { NSColor(hex: Theme.current.divider) }
}

private final class Backdrop: NSView {
    override func draw(_ dirtyRect: NSRect) {
        background.setFill()
        bounds.fill()  // dirtyRect can reach far outside the view and would paint over its neighbours
    }
}

private final class RowView: NSTableRowView {
    override var interiorBackgroundStyle: NSView.BackgroundStyle { .normal }
    override func drawSelection(in dirtyRect: NSRect) {
        selection.setFill()
        NSBezierPath(roundedRect: bounds.insetBy(dx: 4, dy: 0), xRadius: 4, yRadius: 4).fill()
    }
}

/// The self test replaces this, so nothing reaches the user's Trash.
var recycleFile: (URL, @escaping (Error?) -> Void) -> Void = { url, done in
    NSWorkspace.shared.recycle([url]) { _, error in done(error) }
}

final class Node {
    let url: URL
    let name: String
    let isDir: Bool
    var children: [Node]? { didSet { filter() } }
    private(set) var shown: [Node] = []

    init(url: URL, name: String, isDir: Bool) { (self.url, self.name, self.isDir) = (url, name, isDir) }

    func filter() {
        shown = (children ?? []).filter { !Prefs.markdownOnly || $0.isDir || isMarkdown($0.url) }
        children?.forEach { if $0.children != nil { $0.filter() } }
    }

    /// Directory contents; unreadable folders are simply empty.
    func list() -> [Node] {
        let keys: [URLResourceKey] = [.isDirectoryKey, .isPackageKey, .isSymbolicLinkKey]
        let found = (try? FileManager.default.contentsOfDirectory(
            at: url.resolvingSymlinksInPath(), includingPropertiesForKeys: keys, options: Prefs.showHidden ? [] : .skipsHiddenFiles)) ?? []
        return found.filter { $0.lastPathComponent != ".DS_Store" }.map { item -> Node in
            var values = try? item.resourceValues(forKeys: Set(keys))
            if values?.isSymbolicLink == true {
                values = try? item.resolvingSymlinksInPath().resourceValues(forKeys: Set(keys))
            }
            let name = item.lastPathComponent
            return Node(url: url.appendingPathComponent(name), name: name,
                        isDir: values?.isDirectory == true && values?.isPackage != true)
        }.sorted {
            $0.isDir != $1.isDir ? $0.isDir : $0.name.localizedStandardCompare($1.name) == .orderedAscending
        }
    }

    func load() { if children == nil { children = list() } }
}

private func roots(keeping old: [Node]) -> [Node] {
    let home = FileManager.default.homeDirectoryForCurrentUser
    let volumes = (FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: nil,
                                                          options: .skipHiddenVolumes) ?? [])
        .filter { $0.path.hasPrefix("/Volumes/") }
    let wanted = [(home, home.lastPathComponent), (URL(fileURLWithPath: "/"), "Macintosh HD")]
        + volumes.map { ($0, $0.lastPathComponent) }
    return wanted.map { url, name in
        old.first { $0.url.path == url.path } ?? Node(url: url, name: name, isDir: true)
    }
}

final class Sidebar: NSViewController, NSOutlineViewDataSource, NSOutlineViewDelegate, NSMenuDelegate {

    weak var owner: EditorWindowController?
    let tree = NSOutlineView()
    private let treeScroll = NSScrollView()
    private let tabs = NSSegmentedControl(labels: ["", ""], trackingMode: .selectOne, target: nil, action: nil)
    private let only = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    private let hidden = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    let filters = NSView()  // the two of them, in line with the tree's arrows
    let search = SearchPanel(frame: NSRect(x: 0, y: 40, width: 270, height: 750 - 40 - 46))
    private var top = roots(keeping: [])

    override func loadView() {
        let root = Backdrop(frame: NSRect(x: 0, y: 0, width: 270, height: 750))
        tabs.frame = NSRect(x: 10, y: 750 - 38, width: 250, height: 24)
        tabs.segmentDistribution = .fillEqually
        tabs.autoresizingMask = [.width, .minYMargin]
        tabs.selectedSegment = 0
        tabs.target = self
        tabs.action = #selector(tabChanged)
        filters.frame = NSRect(x: 12, y: 14, width: 246, height: 18)
        filters.autoresizingMask = [.maxXMargin, .maxYMargin]
        hidden.state = Prefs.showHidden ? .on : .off
        hidden.target = self
        hidden.action = #selector(hiddenClicked)
        only.state = Prefs.markdownOnly ? .on : .off
        only.target = self
        only.action = #selector(filterChanged)

        let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("name"))
        column.resizingMask = .autoresizingMask
        tree.addTableColumn(column)
        tree.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
        tree.headerView = nil
        tree.style = .plain
        tree.backgroundColor = .clear
        tree.rowHeight = 22
        tree.dataSource = self
        tree.delegate = self
        tree.target = self
        treeScroll.documentView = tree
        treeScroll.drawsBackground = false
        treeScroll.hasVerticalScroller = true
        treeScroll.autohidesScrollers = true
        treeScroll.frame = NSRect(x: 8, y: 40, width: 262, height: 750 - 40 - 50)  // not touching the window's edge
        treeScroll.autoresizingMask = [.width, .height]
        root.addSubview(treeScroll)
        tree.outlineTableColumn = tree.tableColumns[0]
        tree.indentationPerLevel = 14
        tree.action = #selector(clicked)
        tree.doubleAction = #selector(doubleClicked)
        tree.menu = NSMenu()
        tree.menu?.delegate = self
        search.autoresizingMask = [.width, .height]
        search.isHidden = true
        search.choose = { [weak self] url in self?.owner?.open(url) }
        root.addSubview(search)
        root.addSubview(tabs)
        filters.addSubview(only)
        filters.addSubview(hidden)
        root.addSubview(filters)
        view = root
        tree.reloadData()
        tree.expandItem(top[0])
    }

    var tab: Int { tabs.selectedSegment }

    func applyLanguage() {
        for (n, name) in [L("Pliki", "Files"), L("Szukaj", "Search")].enumerated() { tabs.setLabel(name, forSegment: n) }
        only.title = L("Tylko .md", ".md only")
        hidden.title = L("Ukryte", "Hidden")
        only.sizeToFit()
        hidden.sizeToFit()
        hidden.frame.origin.x = only.frame.maxX + 16
        search.applyLanguage()
    }

    func applyTheme() {
        loadViewIfNeeded()
        view.needsDisplay = true
        // rows keep their colours until their cells are made again
        tree.reloadData(forRowIndexes: IndexSet(integersIn: 0..<tree.numberOfRows), columnIndexes: [0])
        tree.enumerateAvailableRowViews { row, _ in row.needsDisplay = true }
    }

    func select(tab: Int) {
        tabs.selectedSegment = tab
        tabChanged()
    }

    @objc private func tabChanged() {
        let searching = tabs.selectedSegment == 1
        treeScroll.isHidden = searching
        search.isHidden = !searching
        if searching {
            search.setScope(searchScope)
            view.window?.makeFirstResponder(search.field)
        }
    }

    /// The home folder, or the disk that holds what is selected in the tree.
    private var searchScope: URL {
        guard let path = (tree.item(atRow: tree.selectedRow) as? Node)?.url.path else { return top[0].url }
        return top.map(\.url).filter { path == $0.path || path.hasPrefix($0.path == "/" ? "/" : $0.path + "/") }
            .max { $0.path.count < $1.path.count } ?? top[0].url
    }

    @objc private func filterChanged() { appDelegate?.set("markdownOnly", only.state == .on) }
    @objc private func hiddenClicked() { appDelegate?.set("showHidden", hidden.state == .on) }

    /// Re-reads the expanded folders after a change of what the tree shows.
    func applyFilter() {
        guard isViewLoaded else { return }
        hidden.state = Prefs.showHidden ? .on : .off
        only.state = Prefs.markdownOnly ? .on : .off
        top.forEach { $0.filter() }
        refresh()
        search.start()
        if let url = owner?.markdown?.fileURL { reveal(url) }
    }

    private func reload() {
        let selected = tree.item(atRow: tree.selectedRow)
        tree.reloadData()
        if let selected, tree.row(forItem: selected) >= 0 {
            tree.selectRowIndexes([tree.row(forItem: selected)], byExtendingSelection: false)
        } else {
            tree.deselectAll(nil)
        }
    }

    /// Re-reads expanded folders, reusing nodes so expansion survives.
    func refresh() {
        guard isViewLoaded else { return }
        top = roots(keeping: top)
        top.forEach(refresh)
        reload()
    }

    private func refresh(_ node: Node) {
        guard let old = node.children else { return }
        guard tree.isItemExpanded(node) else {
            node.children = nil
            return
        }
        let known = Dictionary(old.map { ($0.name, $0) }, uniquingKeysWith: { first, _ in first })
        node.children = node.list().map { fresh in
            known[fresh.name].flatMap { $0.isDir == fresh.isDir ? $0 : nil } ?? fresh
        }
        node.children?.forEach(refresh)
    }

    func reveal(_ url: URL, expand: Bool = false) {
        loadViewIfNeeded()
        let target = url.standardizedFileURL.pathComponents
        guard var node = top.filter({ target.starts(with: $0.url.standardizedFileURL.pathComponents) })
            .max(by: { $0.url.pathComponents.count < $1.url.pathComponents.count }) else { return }
        for name in target.dropFirst(node.url.standardizedFileURL.pathComponents.count) {
            node.load()
            var next = node.shown.first { $0.name == name }
            if next == nil {
                // the file may have appeared since the folder was read
                refresh(node)
                node.load()
                reload()
                next = node.shown.first { $0.name == name }
            }
            guard let next else { return tree.deselectAll(nil) }
            tree.expandItem(node)
            node = next
        }
        if expand { tree.expandItem(node) }
        let row = tree.row(forItem: node)
        if row >= 0 {
            tree.selectRowIndexes([row], byExtendingSelection: false)
            tree.scrollRowToVisible(row)
        }
    }

    // MARK: tree data

    func outlineView(_ outlineView: NSOutlineView, numberOfChildrenOfItem item: Any?) -> Int {
        guard let node = item as? Node else { return top.count }
        node.load()
        return node.shown.count
    }

    func outlineView(_ outlineView: NSOutlineView, child index: Int, ofItem item: Any?) -> Any {
        (item as? Node)?.shown[index] ?? top[index]
    }

    func outlineView(_ outlineView: NSOutlineView, isItemExpandable item: Any) -> Bool { (item as! Node).isDir }

    private func cell(_ text: String, icon: NSImage) -> NSTableCellView {
        let cell = NSTableCellView()
        let label = NSTextField(labelWithString: text)
        label.textColor = foreground
        label.lineBreakMode = .byTruncatingTail
        label.translatesAutoresizingMaskIntoConstraints = false
        cell.addSubview(label)
        cell.textField = label
        let image = NSImageView(image: icon)
        image.translatesAutoresizingMaskIntoConstraints = false
        cell.addSubview(image)
        cell.imageView = image
        NSLayoutConstraint.activate([
            image.leadingAnchor.constraint(equalTo: cell.leadingAnchor),
            image.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
            image.widthAnchor.constraint(equalToConstant: 16),
            image.heightAnchor.constraint(equalToConstant: 16),
            label.leadingAnchor.constraint(equalTo: image.trailingAnchor, constant: 5),
            label.trailingAnchor.constraint(equalTo: cell.trailingAnchor),
            label.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
        ])
        return cell
    }

    func outlineView(_ outlineView: NSOutlineView, viewFor tableColumn: NSTableColumn?, item: Any) -> NSView? {
        let node = item as! Node
        let view = cell(node.name, icon: NSWorkspace.shared.icon(forFile: node.url.path))
        if !node.isDir && !isText(node.url) { view.alphaValue = 0.45 }
        return view
    }

    func outlineView(_ outlineView: NSOutlineView, rowViewForItem item: Any) -> NSTableRowView? { RowView() }

    @objc private func clicked() {
        guard let node = tree.item(atRow: tree.clickedRow) as? Node, !node.isDir, isText(node.url) else { return }
        if NSApp.currentEvent?.modifierFlags.contains(.command) == true {
            openInNewWindow(node.url, tabIn: owner?.window)
        } else {
            owner?.open(node.url)
        }
    }

    @objc private func doubleClicked() {
        guard let node = tree.item(atRow: tree.clickedRow) as? Node else { return }
        if node.isDir {
            tree.isItemExpanded(node) ? tree.collapseItem(node) : tree.expandItem(node)
        } else if !isText(node.url) {
            NSWorkspace.shared.activateFileViewerSelecting([node.url])
        }
    }

    // MARK: context menu

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        guard let node = tree.item(atRow: tree.clickedRow) as? Node else { return }
        var entries: [(String, Selector)] = [(L("Nowy plik…", "New File…"), #selector(newFile(_:))), (L("Nowy folder…", "New Folder…"), #selector(newFolder(_:))),
                                             (L("Pokaż w Finderze", "Show in Finder"), #selector(showInFinder(_:)))]
        if !top.contains(where: { $0 === node }) { entries.append((L("Przenieś do Kosza", "Move to Trash"), #selector(trash(_:)))) }
        for (title, action) in entries {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: "")
            item.target = self
            item.representedObject = node
        }
    }

    @objc private func showInFinder(_ sender: NSMenuItem) {
        NSWorkspace.shared.activateFileViewerSelecting([(sender.representedObject as! Node).url])
    }

    private func askName(_ title: String) -> String? {
        let alert = NSAlert()
        alert.messageText = title
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
        alert.accessoryView = field
        alert.addButton(withTitle: L("Utwórz", "Create"))
        alert.addButton(withTitle: L("Anuluj", "Cancel"))
        alert.window.initialFirstResponder = field
        guard alert.runModal() == .alertFirstButtonReturn else { return nil }
        let name = field.stringValue.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty, name != ".", name != "..", !name.contains("/") else {
            NSSound.beep()
            return nil
        }
        return name
    }

    private func folder(of sender: NSMenuItem) -> URL {
        let node = sender.representedObject as! Node
        return node.isDir ? node.url : node.url.deletingLastPathComponent()
    }

    @objc private func newFile(_ sender: NSMenuItem) {
        guard var name = askName(L("Nowy plik", "New file")) else { return }
        if !isText(URL(fileURLWithPath: name)) { name += "." + Prefs.text("newExtension") }
        let url = folder(of: sender).appendingPathComponent(name)
        do {
            try Data().write(to: url, options: .withoutOverwriting)
        } catch {
            _ = presentError(error)
            return
        }
        refresh()
        owner?.open(url)
    }

    @objc private func newFolder(_ sender: NSMenuItem) {
        guard let name = askName(L("Nowy folder", "New folder")) else { return }
        do {
            try FileManager.default.createDirectory(at: folder(of: sender).appendingPathComponent(name),
                                                    withIntermediateDirectories: false)
        } catch {
            _ = presentError(error)
        }
        refresh()
    }

    @objc private func trash(_ sender: NSMenuItem) {
        let url = (sender.representedObject as! Node).url
        let alert = NSAlert()
        alert.messageText = L("Przenieść „\(url.lastPathComponent)” do Kosza?", "Move “\(url.lastPathComponent)” to the Trash?")
        alert.addButton(withTitle: L("Przenieś do Kosza", "Move to Trash"))
        alert.addButton(withTitle: L("Anuluj", "Cancel"))
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        moveToTrash(url)
    }

    /// Open documents under `url` are saved first, then detached so autosave cannot bring the file back.
    func moveToTrash(_ url: URL) {
        // by where the names lead, whatever their case; the item itself is not followed, only its folder
        func real(_ url: URL) -> String { url.resolvingSymlinksInPath().path.lowercased() }
        let path = real(url.deletingLastPathComponent()) + "/" + url.lastPathComponent.lowercased()
        var pending = editorControllers.filter {
            guard let open = $0.markdown?.fileURL else { return false }
            return [real(open), real(open.deletingLastPathComponent()) + "/" + open.lastPathComponent.lowercased()]
                .contains { $0 == path || $0.hasPrefix(path + "/") }
        }
        var held: [EditorWindowController] = []
        func saveNext() {
            guard let controller = pending.popLast() else { return recycle() }
            controller.leaveDocument { left in
                if left {
                    held.append(controller)
                    saveNext()
                } else {
                    held.forEach { $0.unlock() }
                }
            }
        }
        func recycle() {
            recycleFile(url) { [weak self] error in
                DispatchQueue.main.async {
                    if let error {
                        held.forEach { $0.unlock() }
                        _ = self?.presentError(error)
                    } else {
                        // typed, or autosave would not know what to write
                        held.forEach { controller in (try? MarkdownDocument(type: markdownType)).map(controller.show) }
                    }
                    editorControllers.forEach { $0.sidebar.refresh() }
                }
            }
        }
        saveNext()
    }
}
