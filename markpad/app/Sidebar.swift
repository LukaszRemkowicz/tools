import AppKit

func isMarkdown(_ url: URL) -> Bool { ["md", "markdown"].contains(url.pathExtension.lowercased()) }
/// The other side of the switch, text and code: the list of web/options.js.
let otherExtensions = (try? Data(contentsOf: SchemeHandler.webRoot.appendingPathComponent("other.json")))
    .flatMap { try? JSONDecoder().decode([String].self, from: $0) } ?? []
func isOther(_ url: URL) -> Bool { otherExtensions.contains(url.pathExtension.lowercased()) }
/// What Markpad opens by itself; anything but Markdown is shown as text or code.
func isText(_ url: URL) -> Bool { isMarkdown(url) || isOther(url) }

/// Which files a window's tree shows; its nodes share it.
final class Side { var other = false }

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
    private let side: Side
    var children: [Node]? { didSet { filter() } }
    private(set) var shown: [Node] = []

    init(url: URL, name: String, isDir: Bool, side: Side = Side()) { (self.url, self.name, self.isDir, self.side) = (url, name, isDir, side) }

    func filter() {
        shown = (children ?? []).filter { $0.isDir || (side.other ? isOther($0.url) : !Prefs.markdownOnly || isMarkdown($0.url)) }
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
                        isDir: values?.isDirectory == true && values?.isPackage != true, side: side)
        }.sorted {
            $0.isDir != $1.isDir ? $0.isDir : $0.name.localizedStandardCompare($1.name) == .orderedAscending
        }
    }

    func load() { if children == nil { children = list() } }
}

private func roots(keeping old: [Node], side: Side) -> [Node] {
    let home = FileManager.default.homeDirectoryForCurrentUser
    let volumes = (FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: nil,
                                                          options: .skipHiddenVolumes) ?? [])
        .filter { $0.path.hasPrefix("/Volumes/") }
    let wanted = [(home, home.lastPathComponent), (URL(fileURLWithPath: "/"), "Macintosh HD")]
        + volumes.map { ($0, $0.lastPathComponent) }
    return wanted.map { url, name in
        old.first { $0.url.path == url.path } ?? Node(url: url, name: name, isDir: true, side: side)
    }
}

final class Sidebar: NSViewController, NSOutlineViewDataSource, NSOutlineViewDelegate, NSTableViewDataSource,
    NSTableViewDelegate, NSMenuDelegate {

    weak var owner: EditorWindowController?
    let tree = NSOutlineView()
    private let contents = NSTableView()
    private var treeScroll = NSScrollView(), contentsScroll = NSScrollView()
    private let tabs = NSSegmentedControl(labels: ["", "", ""], trackingMode: .selectOne, target: nil, action: nil)
    private let only = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    private let hidden = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    let search = SearchPanel(frame: NSRect(x: 0, y: 0, width: 270, height: 750 - 40))
    private let side = Side()
    private lazy var top = roots(keeping: [], side: side)
    private var headings: [(level: Int, text: String, line: Int)] = []

    override func loadView() {
        let root = Backdrop(frame: NSRect(x: 0, y: 0, width: 270, height: 750))
        tabs.frame = NSRect(x: 10, y: 750 - 34, width: 250, height: 24)
        tabs.segmentDistribution = .fillProportionally  // equal thirds would cut "Spis treści"
        tabs.autoresizingMask = [.width, .minYMargin]
        tabs.selectedSegment = 0
        tabs.target = self
        tabs.action = #selector(tabChanged)
        only.frame = NSRect(x: 12, y: 8, width: 100, height: 18)
        only.autoresizingMask = .maxYMargin
        hidden.frame = NSRect(x: 118, y: 8, width: 90, height: 18)
        hidden.autoresizingMask = .maxYMargin
        hidden.state = Prefs.showHidden ? .on : .off
        hidden.target = self
        hidden.action = #selector(hiddenClicked)
        only.state = Prefs.markdownOnly ? .on : .off
        only.target = self
        only.action = #selector(filterChanged)

        for (table, scroll) in [(tree, treeScroll), (contents, contentsScroll)] {
            let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("name"))
            column.resizingMask = .autoresizingMask
            table.addTableColumn(column)
            table.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
            table.headerView = nil
            table.style = .plain
            table.backgroundColor = .clear
            table.rowHeight = 22
            table.dataSource = self
            table.delegate = self
            table.target = self
            scroll.documentView = table
            scroll.drawsBackground = false
            scroll.hasVerticalScroller = true
            scroll.autohidesScrollers = true
            scroll.frame = NSRect(x: 0, y: 32, width: 270, height: 750 - 32 - 42)
            scroll.autoresizingMask = [.width, .height]
            root.addSubview(scroll)
        }
        tree.outlineTableColumn = tree.tableColumns[0]
        tree.indentationPerLevel = 14
        tree.action = #selector(clicked)
        tree.doubleAction = #selector(doubleClicked)
        tree.menu = NSMenu()
        tree.menu?.delegate = self
        contents.action = #selector(headingClicked)
        contentsScroll.isHidden = true
        search.autoresizingMask = [.width, .height]
        search.isHidden = true
        search.choose = { [weak self] url, line in self?.owner?.open(url, line: line) }
        root.addSubview(search)
        root.addSubview(tabs)
        root.addSubview(only)
        root.addSubview(hidden)
        view = root
        tree.reloadData()
        tree.expandItem(top[0])
    }

    var tab: Int { tabs.selectedSegment }

    func applyLanguage() {
        for (n, name) in [L("Pliki", "Files"), L("Spis treści", "Outline"), L("Szukaj", "Search")].enumerated() { tabs.setLabel(name, forSegment: n) }
        only.title = L("Tylko .md", ".md only")
        hidden.title = L("Ukryte", "Hidden")
        search.applyLanguage()
    }

    func applyTheme() {
        loadViewIfNeeded()
        view.needsDisplay = true
        for table in [tree, contents] {
            // rows keep their colours until their cells are made again
            table.reloadData(forRowIndexes: IndexSet(integersIn: 0..<table.numberOfRows), columnIndexes: [0])
            table.enumerateAvailableRowViews { row, _ in row.needsDisplay = true }
        }
    }

    /// Text and code instead of Markdown, in the tree and in the search.
    var other: Bool {
        get { side.other }
        set {
            guard newValue != side.other else { return }
            loadViewIfNeeded()
            side.other = newValue
            search.other = newValue
            only.isHidden = tab != 0 || newValue
            hidden.frame.origin.x = newValue ? 12 : 118
            top.forEach { $0.filter() }
            reload()
        }
    }

    func select(tab: Int) {
        tabs.selectedSegment = tab
        tabChanged()
    }

    @objc private func tabChanged() {
        let files = tabs.selectedSegment == 0, searching = tabs.selectedSegment == 2
        treeScroll.isHidden = !files
        only.isHidden = !files || side.other
        hidden.isHidden = !files
        contentsScroll.isHidden = tabs.selectedSegment != 1
        search.isHidden = !searching
        owner?.updateStrip()
        if searching {
            search.setScope(searchScope)
            view.window?.makeFirstResponder(search.field)
        }
    }

    /// The folder selected in the tree, else the one holding the selected or open file.
    private var searchScope: URL {
        if let node = tree.item(atRow: tree.selectedRow) as? Node {
            return node.isDir ? node.url : node.url.deletingLastPathComponent()
        }
        return owner?.markdown?.fileURL?.deletingLastPathComponent() ?? FileManager.default.homeDirectoryForCurrentUser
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
        top = roots(keeping: top, side: side)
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

    private func cell(_ text: String, icon: NSImage?, indent: CGFloat = 0) -> NSTableCellView {
        let cell = NSTableCellView()
        let label = NSTextField(labelWithString: text)
        label.textColor = foreground
        label.lineBreakMode = .byTruncatingTail
        label.translatesAutoresizingMaskIntoConstraints = false
        cell.addSubview(label)
        cell.textField = label
        var leading = cell.leadingAnchor
        if let icon {
            let image = NSImageView(image: icon)
            image.translatesAutoresizingMaskIntoConstraints = false
            cell.addSubview(image)
            cell.imageView = image
            NSLayoutConstraint.activate([
                image.leadingAnchor.constraint(equalTo: cell.leadingAnchor),
                image.centerYAnchor.constraint(equalTo: cell.centerYAnchor),
                image.widthAnchor.constraint(equalToConstant: 16),
                image.heightAnchor.constraint(equalToConstant: 16),
            ])
            leading = image.trailingAnchor
        }
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: leading, constant: 5 + indent),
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

    // MARK: outline tab

    func setOutline(_ items: [[String: Any]]) {
        headings = items.map { ($0["level"] as? Int ?? 1, $0["text"] as? String ?? "", $0["line"] as? Int ?? 1) }
        arrangeOutline()
    }

    /// Headings with something under them that the user folded, by level and text: line numbers change while typing.
    private var folded: Set<String> = []
    private var rows: [Int] = []

    /// Leaves out what is under a folded heading.
    func arrangeOutline() {
        rows = []
        var above: Int?
        for (index, heading) in headings.enumerated() {
            if let above, heading.level > above { continue }
            above = Prefs.flag("foldOutline") && folded.contains("\(heading.level) \(heading.text)") ? heading.level : nil
            rows.append(index)
        }
        contents.reloadData()
    }

    @objc private func fold(_ sender: NSButton) {
        guard headings.indices.contains(sender.tag) else { return }
        folded.formSymmetricDifference(["\(headings[sender.tag].level) \(headings[sender.tag].text)"])
        arrangeOutline()
    }

    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let index = rows[row], heading = headings[index]
        if Prefs.flag("foldOutline") {
            let indent = CGFloat(heading.level - 1) * 14
            let view = cell(heading.text, icon: nil, indent: indent + 16)
            guard index + 1 < headings.count, headings[index + 1].level > heading.level else { return view }
            let shut = folded.contains("\(heading.level) \(heading.text)")
            let button = NSButton(image: NSImage(systemSymbolName: shut ? "chevron.right" : "chevron.down", accessibilityDescription: nil)!, target: self, action: #selector(fold(_:)))
            button.isBordered = false
            button.tag = index
            button.contentTintColor = foreground
            button.frame = NSRect(x: indent + 2, y: 2, width: 18, height: 18)
            button.setAccessibilityLabel(shut ? L("Rozwiń", "Expand") : L("Zwiń", "Collapse"))
            view.addSubview(button)
            return view
        }
        return cell(String(repeating: "    ", count: heading.level - 1) + heading.text, icon: nil)
    }

    func tableView(_ tableView: NSTableView, rowViewForRow row: Int) -> NSTableRowView? { RowView() }

    @objc private func headingClicked() {
        guard rows.indices.contains(contents.clickedRow) else { return }
        owner?.js("window.markpad.gotoLine(n)", ["n": headings[rows[contents.clickedRow]].line])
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
        if !isText(URL(fileURLWithPath: name)) { name += "." + (side.other ? "txt" : Prefs.text("newExtension")) }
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
