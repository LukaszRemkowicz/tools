import AppKit

struct SearchHit {
    let url: URL
    var line: Int?  // nil: the file name matched
    var text = ""
    var match = NSRange()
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

/// Markdown files, or `other` text and code, under `root`, one `emit` per file with hits. Returns true when the limit cut it short.
func searchFolder(_ root: URL, _ query: String, hidden: Bool, other: Bool = false, cancelled: () -> Bool,
                  emit: ([SearchHit]) -> Void) -> Bool {
    let needle = unbar(query)
    var count = 0
    var folders = [root]
    let keys: [URLResourceKey] = [.isDirectoryKey, .isPackageKey, .isSymbolicLinkKey]
    while let folder = folders.popLast(), !needle.isEmpty, !cancelled() {
        let items = ((try? FileManager.default.contentsOfDirectory(
            at: folder, includingPropertiesForKeys: keys, options: hidden ? [] : .skipsHiddenFiles)) ?? [])
            .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
        var subfolders: [URL] = []
        for item in items {
            if cancelled() { return false }
            let values = try? item.resourceValues(forKeys: Set(keys))
            if values?.isDirectory == true {
                if values?.isPackage != true && ![".git", "node_modules"].contains(item.lastPathComponent) {
                    subfolders.append(item)
                }
                continue
            }
            // a symlinked folder is not .isDirectory, and never has an .md name that reads as a file
            guard other ? isOther(item) : isMarkdown(item) else { continue }
            var hits: [SearchHit] = []
            let name = item.lastPathComponent
            if let match = find(needle, in: name) { hits.append(SearchHit(url: item, line: nil, text: name, match: match)) }
            let target = item.resolvingSymlinksInPath()
            if let size = try? target.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
               size.isRegularFile == true, (size.fileSize ?? .max) <= 5_000_000,
               let data = try? Data(contentsOf: target), let text = String(validating: data, as: UTF8.self) {
                var number = 0
                for var line in text.components(separatedBy: "\n") {
                    number += 1
                    if line.hasSuffix("\r") { line.removeLast() }
                    if number == 1, line.hasPrefix("\u{FEFF}") { line.removeFirst() }
                    if let match = find(needle, in: line) {
                        hits.append(SearchHit(url: item, line: number, text: line, match: match))
                    }
                    if count + hits.count > searchLimit { break }
                }
            }
            let over = count + hits.count > searchLimit
            if over { hits.removeLast(count + hits.count - searchLimit) }
            count += hits.count
            if !hits.isEmpty { emit(hits) }
            if over { return true }
        }
        folders += subfolders.reversed()
    }
    return false
}

/// The "Szukaj" page of the sidebar.
final class SearchPanel: NSView, NSTableViewDataSource, NSTableViewDelegate, NSSearchFieldDelegate {
    let field = NSSearchField()
    private let scopeLabel = NSTextField(labelWithString: "")
    private let status = NSTextField(labelWithString: "")
    private let table = NSTableView()
    private var task: Task<Void, Never>?
    private var turn = 0  // which search: the main thread cannot ask the task whether it was cancelled
    private(set) var scope: URL?
    /// File headers (nil) followed by their hits.
    private(set) var rows: [(url: URL, hit: SearchHit?)] = []
    private(set) var running = false
    var choose: (URL, Int?) -> Void = { _, _ in }
    /// The side of the switch; results of the other side go.
    var other = false { didSet { if other != oldValue, scope != nil { start() } } }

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
        field.sendsWholeSearchString = true
        field.sendsSearchStringImmediately = false
        field.target = self
        field.action = #selector(start)

        let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("hit"))
        column.resizingMask = .autoresizingMask
        table.addTableColumn(column)
        table.columnAutoresizingStyle = .firstColumnOnlyAutoresizingStyle
        table.headerView = nil
        table.style = .plain
        table.backgroundColor = .clear
        table.rowHeight = 20
        table.dataSource = self
        table.delegate = self
        table.target = self
        table.action = #selector(clicked)
        let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: width, height: height - 66))
        scroll.documentView = table
        table.sizeLastColumnToFit()  // the column starts 100 points wide; from here on it follows the panel
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.autoresizingMask = [.width, .height]
        addSubview(scroll)
    }

    required init?(coder: NSCoder) { fatalError() }

    private func nameScope() {
        guard let name = scope?.lastPathComponent else { return }
        scopeLabel.stringValue = L("W folderze: \(name)", "In folder: \(name)")
    }

    func applyLanguage() {
        field.setAccessibilityLabel(L("Szukaj", "Search"))
        field.placeholderString = L("Szukaj i naciśnij Enter", "Search, then press Enter")
        nameScope()
        if !running { status.stringValue = "" }
    }

    func setScope(_ url: URL) {
        scopeLabel.toolTip = url.path
        let same = url.standardizedFileURL == scope?.standardizedFileURL
        scope = url
        nameScope()
        guard !same else { return }
        cancel()
        rows = []
        status.stringValue = ""
        table.reloadData()
    }

    func cancel() {
        task?.cancel()
        task = nil
        turn += 1
        running = false
    }

    @objc func start() {
        cancel()
        rows = []
        table.reloadData()
        let query = field.stringValue, hidden = Prefs.showHidden, other = other
        guard let scope, !query.isEmpty else { return status.stringValue = "" }
        status.stringValue = L("Szukam…", "Searching…")
        running = true
        let mine = turn
        task = Task.detached { [weak self] in
            let capped = searchFolder(scope, query, hidden: hidden, other: other, cancelled: { Task.isCancelled }) { hits in
                DispatchQueue.main.sync {
                    guard let self, self.turn == mine else { return }
                    self.append(hits)
                }
            }
            await MainActor.run { [weak self] in
                guard let self, self.turn == mine else { return }
                self.running = false
                let count = self.rows.filter { $0.hit != nil }.count
                self.status.stringValue = capped ? L("Pierwsze \(searchLimit) dopasowań, zawęź wyszukiwanie", "First \(searchLimit) matches, narrow your search")
                    : count == 0 ? L("Brak wyników", "No results") : L("Dopasowania: \(count)", "Matches: \(count)")
            }
        }
    }

    private func append(_ hits: [SearchHit]) {
        let start = rows.count
        rows.append((hits[0].url, nil))
        rows += hits.filter { $0.line != nil }.map { ($0.url, Optional($0)) }
        table.insertRows(at: IndexSet(start..<rows.count), withAnimation: [])
    }

    func numberOfRows(in tableView: NSTableView) -> Int { rows.count }

    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        let (url, hit) = rows[row]
        let text: NSMutableAttributedString
        let plain: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: NSColor.secondaryLabelColor]
        if let hit, let line = hit.line {
            // keep the match in sight on long lines
            let source = hit.text as NSString
            let from = source.rangeOfComposedCharacterSequence(at: max(0, hit.match.location - 24)).location
            let prefix = "\(line)  " + (from > 0 ? "…" : "")
            text = NSMutableAttributedString(string: prefix + source.substring(from: from), attributes: plain)
            let match = NSRange(location: hit.match.location - from + (prefix as NSString).length, length: hit.match.length)
            text.addAttributes([.font: NSFont.boldSystemFont(ofSize: 12), .foregroundColor: NSColor.labelColor], range: match)
        } else {
            let base = (scope?.standardizedFileURL.pathComponents.count ?? 0)
            let name = url.standardizedFileURL.pathComponents.dropFirst(base).joined(separator: "/")
            text = NSMutableAttributedString(string: name, attributes: [.font: NSFont.boldSystemFont(ofSize: 12), .foregroundColor: NSColor.labelColor])
        }
        // in the text itself: the label's own setting does not reach it, and words would wrap out of sight
        let oneLine = NSMutableParagraphStyle()
        oneLine.lineBreakMode = hit == nil ? .byTruncatingHead : .byTruncatingTail  // a path keeps its file name
        text.addAttribute(.paragraphStyle, value: oneLine, range: NSRange(location: 0, length: text.length))
        let label = NSTextField(labelWithAttributedString: text)
        label.toolTip = hit?.text ?? url.path
        return label
    }

    @objc private func clicked() { open(row: table.clickedRow) }

    func open(row: Int) {
        guard rows.indices.contains(row) else { return }
        choose(rows[row].url, rows[row].hit?.line)
    }
}
