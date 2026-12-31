import AppKit

struct SearchHit {
    let url: URL
    let match: NSRange  // in the file's name
}

let searchLimit = 500

/// NFD folding leaves ł alone; the replacement keeps UTF-16 offsets, so ranges fit the original.
private func unbar(_ s: String) -> String {
    s.replacingOccurrences(of: "ł", with: "l").replacingOccurrences(of: "Ł", with: "L")
}

private func find(_ needle: String, in text: String) -> NSRange? {
    let found = (unbar(text) as NSString).range(of: needle, options: [.caseInsensitive, .diacriticInsensitive])
    return found.location == NSNotFound ? nil : found
}

/// What programs keep for themselves, and disks that are in the tree on their own.
private let skipped: Set<String> = [NSHomeDirectory() + "/Library", "/System", "/Volumes", "/dev", "/private"]

/// Names in a folder. Foundation asks the system about every file, which takes 15 seconds in a home folder instead of one.
private func names(in folder: String, hidden: Bool) -> (files: [String], folders: [String]) {
    guard let stream = opendir(folder) else { return ([], []) }
    defer { closedir(stream) }
    var files: [String] = [], folders: [String] = []
    while let entry = readdir(stream) {
        let name = withUnsafePointer(to: &entry.pointee.d_name) {
            $0.withMemoryRebound(to: CChar.self, capacity: Int(entry.pointee.d_namlen) + 1) { String(cString: $0) }
        }
        if name == "." || name == ".." || !hidden && name.hasPrefix(".") { continue }
        var isFolder = entry.pointee.d_type == DT_DIR, isFile = entry.pointee.d_type == DT_REG
        if !isFolder && !isFile {
            // a link counts when it leads to a file, a linked folder is not followed; some network disks do not tell the type
            var info = stat()
            guard stat(folder + "/" + name, &info) == 0 else { continue }
            isFile = info.st_mode & S_IFMT == S_IFREG
            isFolder = entry.pointee.d_type == DT_UNKNOWN && info.st_mode & S_IFMT == S_IFDIR
        }
        if isFolder { folders.append(name) } else if isFile { files.append(name) }
    }
    return (files, folders)
}

/// Files by name: Markdown, and text and code unless `markdownOnly`, the nearest to `root` first.
/// One `emit` per folder with hits. Returns true when the limit cut it short.
func searchFiles(_ root: URL, _ query: String, hidden: Bool, markdownOnly: Bool = true, cancelled: () -> Bool,
                 emit: ([SearchHit]) -> Void) -> Bool {
    let needle = unbar(query)
    var count = 0, next = 0
    var folders = [root.path]
    while next < folders.count, !needle.isEmpty, !cancelled() {
        let folder = folders[next] == "/" ? "" : folders[next]
        next += 1
        let inside = names(in: folder + "/", hidden: hidden)
        var hits = inside.files.compactMap { name -> SearchHit? in
            let url = URL(fileURLWithPath: folder + "/" + name, isDirectory: false)
            guard markdownOnly ? isMarkdown(url) : isText(url), let match = find(needle, in: url.lastPathComponent) else { return nil }
            return SearchHit(url: url, match: match)
        }.sorted { $0.url.lastPathComponent.localizedStandardCompare($1.url.lastPathComponent) == .orderedAscending }
        let over = count + hits.count > searchLimit
        if over { hits.removeLast(count + hits.count - searchLimit) }
        count += hits.count
        if !hits.isEmpty { emit(hits) }
        if over { return true }
        for name in inside.folders.sorted() where ![".git", "node_modules"].contains(name) {
            let path = folder + "/" + name
            if skipped.contains(path) { continue }
            // only a name with an extension can be a program or another package
            if name.contains("."), (try? URL(fileURLWithPath: path).resourceValues(forKeys: [.isPackageKey]))?.isPackage == true { continue }
            folders.append(path)
        }
    }
    return false
}

/// Return opens the selected result.
private final class HitTable: NSTableView {
    var open: (Int) -> Void = { _ in }
    override func keyDown(with event: NSEvent) {
        if ["\r", "\u{3}"].contains(event.charactersIgnoringModifiers) { open(selectedRow) } else { super.keyDown(with: event) }
    }
}

/// The "Szukaj" page of the sidebar.
final class SearchPanel: NSView, NSTableViewDataSource, NSTableViewDelegate, NSSearchFieldDelegate {
    let field = NSSearchField()
    private let scopeLabel = NSTextField(labelWithString: "")
    private let status = NSTextField(labelWithString: "")
    private let table = HitTable()
    private var task: Task<Void, Never>?
    private var asked = ""  // what the results are for
    private var turn = 0  // which search: the main thread cannot ask the task whether it was cancelled
    private(set) var scope: URL?
    private(set) var rows: [SearchHit] = []
    private(set) var running = false
    var choose: (URL) -> Void = { _ in }

    override init(frame: NSRect) {
        super.init(frame: frame)
        let width = frame.width, height = frame.height
        field.frame = NSRect(x: 10, y: height - 26, width: width - 20, height: 22)
        scopeLabel.frame = NSRect(x: 12, y: height - 46, width: width - 24, height: 15)
        status.frame = NSRect(x: 12, y: height - 62, width: width - 24, height: 15)
        for view in [field, scopeLabel, status] as [NSView] {
            view.autoresizingMask = [.width, .minYMargin]
            addSubview(view)
        }
        for label in [scopeLabel, status] {
            label.font = .systemFont(ofSize: 11)
            label.textColor = .secondaryLabelColor
            label.lineBreakMode = .byTruncatingMiddle
        }
        field.target = self
        field.action = #selector(start)
        field.delegate = self

        let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("hit"))
        column.resizingMask = .autoresizingMask
        table.addTableColumn(column)
        table.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
        table.headerView = nil
        table.style = .plain
        table.backgroundColor = .clear
        table.rowHeight = 38
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.action = #selector(clicked)
        table.open = { [weak self] in self?.open(row: $0) }
        let scroll = NSScrollView(frame: NSRect(x: 8, y: 0, width: width - 8, height: height - 66))
        scroll.documentView = table
        table.sizeLastColumnToFit()  // the column starts 100 points wide; from here on it follows the panel
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.autoresizingMask = [.width, .height]
        addSubview(scroll)
    }

    required init?(coder: NSCoder) { fatalError() }
    deinit { task?.cancel() }

    /// Down goes to the results, Return opens the first one.
    func control(_ control: NSControl, textView: NSTextView, doCommandBy command: Selector) -> Bool {
        guard !rows.isEmpty, field.stringValue == asked else { return false }
        if command == #selector(NSResponder.insertNewline(_:)) { open(row: 0); return true }
        guard command == #selector(NSResponder.moveDown(_:)) else { return false }
        window?.makeFirstResponder(table)
        table.selectRowIndexes([0], byExtendingSelection: false)
        return true
    }

    private func nameScope() {
        guard let scope else { return }
        let name = scope.path == "/" ? "Macintosh HD" : scope.lastPathComponent
        scopeLabel.stringValue = scope.path == NSHomeDirectory() ? L("W folderze domowym", "In your home folder") : L("Na dysku: \(name)", "On the disk: \(name)")
    }

    func applyLanguage() {
        field.setAccessibilityLabel(L("Znajdź plik", "Find a file"))
        field.placeholderString = L("Nazwa pliku", "File name")
        nameScope()
        if !running { status.stringValue = "" }
    }

    func setScope(_ url: URL) {
        scopeLabel.toolTip = url.path
        let same = url.standardizedFileURL == scope?.standardizedFileURL
        scope = url
        nameScope()
        if !same { start() }
    }

    func cancel() {
        task?.cancel()
        task = nil
        turn += 1
        running = false
    }

    /// Runs by itself after a pause in typing: that is how a search field sends its action.
    @objc func start() {
        cancel()
        rows = []
        table.reloadData()
        let query = field.stringValue, hidden = Prefs.showHidden, markdownOnly = Prefs.markdownOnly
        asked = query
        guard let scope, !query.isEmpty else { return status.stringValue = "" }
        status.stringValue = L("Szukam…", "Searching…")
        running = true
        let mine = turn
        task = Task.detached { [weak self] in
            let capped = searchFiles(scope, query, hidden: hidden, markdownOnly: markdownOnly, cancelled: { Task.isCancelled }) { hits in
                DispatchQueue.main.sync {
                    guard let self, self.turn == mine else { return }
                    self.append(hits)
                }
            }
            await MainActor.run { [weak self] in
                guard let self, self.turn == mine else { return }
                self.running = false
                let count = self.rows.count
                self.status.stringValue = capped ? L("Pierwsze \(searchLimit) plików, wpisz więcej liter", "First \(searchLimit) files, type more letters")
                    : count == 0 ? L("Brak wyników", "No results") : L("Znalezione pliki: \(count)", "Files found: \(count)")
            }
        }
    }

    private func append(_ hits: [SearchHit]) {
        let start = rows.count
        rows += hits
        table.insertRows(at: IndexSet(start..<rows.count), withAnimation: [])
    }

    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let hit = rows[row], name = hit.url.lastPathComponent
        // each line is cut on its own: a long name in the middle, a path at its start
        func style(_ cut: NSLineBreakMode) -> NSParagraphStyle {
            let style = NSMutableParagraphStyle()
            style.lineBreakMode = cut
            return style
        }
        let text = NSMutableAttributedString(string: name + "\n", attributes: [
            .font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.labelColor, .paragraphStyle: style(.byTruncatingMiddle)])
        text.addAttribute(.font, value: NSFont.boldSystemFont(ofSize: 13), range: hit.match)
        let base = scope?.pathComponents ?? []
        let folder = hit.url.deletingLastPathComponent().pathComponents.dropFirst(base.count).joined(separator: "/")
        text.append(NSAttributedString(string: folder.isEmpty ? base.last ?? "" : folder, attributes: [
            .font: NSFont.systemFont(ofSize: 11), .foregroundColor: NSColor.secondaryLabelColor, .paragraphStyle: style(.byTruncatingHead)]))
        let label = NSTextField(labelWithAttributedString: text)
        label.toolTip = hit.url.path
        return label
    }

    @objc private func clicked() { open(row: table.clickedRow) }

    func open(row: Int) {
        guard rows.indices.contains(row) else { return }
        choose(rows[row].url)
    }
}
