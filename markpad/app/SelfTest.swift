import AppKit
import PDFKit
import WebKit

var failures = 0
func check(_ ok: Bool, _ name: String) {
    print("\(ok ? "ok  " : "FAIL") \(name)")
    if !ok { failures += 1 }
}

func runSelfTest() -> Int32 {
    let cases: [(String, [UInt8])] = [
        ("BOM", [0xEF, 0xBB, 0xBF] + Array("# a\n".utf8)),
        ("double BOM", [0xEF, 0xBB, 0xBF, 0xEF, 0xBB, 0xBF, 0x61]),
        ("CRLF", Array("a\r\nb\r\n".utf8)),
        ("CR CR LF", Array("a\r\r\nb\r\n".utf8)),
        ("LF", Array("a\nb  \n\n".utf8)),
        ("mixed", Array("a\r\nb\nc\rd".utf8)),
        ("empty", []),
        ("decomposed unicode, NUL", Array("e\u{301} \u{0} 👩‍👩‍👧".utf8)),
    ]
    for (name, bytes) in cases {
        let document = MarkdownDocument()
        let data = Data(bytes)
        let written = try? { try document.read(from: data, ofType: markdownType); return try document.data(ofType: markdownType) }()
        check(written == data, "read->write identity: \(name)")
    }
    var crlf = (try? TextFile(data: Data("\u{FEFF}a\r\nb\r\n".utf8))) ?? TextFile()
    crlf.text += "c\n"
    check(crlf.data == Data("\u{FEFF}a\r\nb\r\nc\r\n".utf8), "edit keeps BOM and CRLF")
    for bytes: [UInt8] in [[0x61, 0xFF], [0xC3], [0xED, 0xA0, 0x80]] {
        check((try? TextFile(data: Data(bytes))) == nil, "invalid UTF-8 rejected \(bytes)")
    }

    check(MarkdownDocument().fileNameExtension(forType: markdownType, saveOperation: .saveAsOperation) == "md", "new files get .md")

    let files = FileManager.default
    let base = URL(fileURLWithPath: ProcessInfo.processInfo.environment["MARKPAD_TMP"] ?? NSTemporaryDirectory())
        .appendingPathComponent("markpad-selftest-\(getpid())")
    let web = base.appendingPathComponent("web")
    try? files.createDirectory(at: web, withIntermediateDirectories: true)
    defer { try? files.removeItem(at: base) }
    for name in ["web/editor.js", "secret.txt", "secret.js", "pic.png"] {
        try? Data("x".utf8).write(to: base.appendingPathComponent(name))
    }
    try? files.createSymbolicLink(at: base.appendingPathComponent("trick.png"),
                                  withDestinationURL: base.appendingPathComponent("secret.txt"))
    func status(_ url: String) -> Int { SchemeHandler.resolve(URL(string: url)!, webRoot: web).status }
    let dir = base.path.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)!
    check(status("markpad://app/editor.js") == 200, "scheme serves the bundle")
    check(status("markpad://file\(dir)/pic.png") == 200, "scheme serves an image")
    check(status("markpad://app/../secret.js") == 403, "traversal refused")
    check(status("markpad://app/%2e%2e%2fsecret.js") == 403, "encoded traversal refused")
    check(status("markpad://file\(dir)/secret.txt") == 403, "non-image refused")
    check(status("markpad://file/etc/passwd") == 403, "/etc/passwd refused")
    check(status("markpad://file\(dir)/trick.png") == 403, "symlink to non-image refused")
    check(status("markpad://other/x.png") == 403, "unknown host refused")

    checkSearch(base.appendingPathComponent("tree"))

    print(failures == 0 ? "selftest passed" : "selftest: \(failures) failed")
    return failures == 0 ? 0 : 1
}

private func checkSearch(_ root: URL) {
    let files = FileManager.default
    func put(_ name: String, _ data: Data) {
        let url = root.appendingPathComponent(name)
        try? files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: url)
    }
    let nothing = Data("nic".utf8)
    for name in ["Żółty kot.md", "tekst.md", "sub/żółty.markdown", "sub/żółty.txt", "sub/zolty.py", "sub/zolty.png", ".ukryte/zolty.md",
                 "node_modules/zolty.md", ".git/zolty.md", "pakiet.app/zolty.md", "wersja 1.2/zolty.md"] { put(name, nothing) }
    try? files.createSymbolicLink(at: root.appendingPathComponent("sub/petla"), withDestinationURL: root)
    try? files.createSymbolicLink(at: root.appendingPathComponent("sub/zolty petla.md"), withDestinationURL: root)
    try? files.createSymbolicLink(at: root.appendingPathComponent("sub/zolty link.md"), withDestinationURL: root.appendingPathComponent("tekst.md"))

    func run(_ query: String, hidden: Bool = false, markdownOnly: Bool = true, cancelled: () -> Bool = { false }) -> (hits: [SearchHit], capped: Bool) {
        var hits: [SearchHit] = []
        let capped = searchFiles(root, query, hidden: hidden, markdownOnly: markdownOnly, cancelled: cancelled) { hits += $0 }
        return (hits, capped)
    }
    func names(_ hits: [SearchHit]) -> [String] { hits.map { $0.url.path.dropFirst(root.path.count + 1).precomposedStringWithCanonicalMapping } }
    let usual = ["Żółty kot.md", "sub/zolty link.md", "sub/żółty.markdown", "wersja 1.2/zolty.md"]
    var found = run("zolty").hits
    check(names(found) == usual, "files by name, the nearest first, without case and Polish letters, no packages or linked folders: \(names(found))")
    check(found.first.map { ($0.url.lastPathComponent as NSString).substring(with: $0.match).precomposedStringWithCanonicalMapping } == "Żółty", "match range fits the name")
    check(names(run("ŻÓŁTY K").hits) == ["Żółty kot.md"], "search is case-insensitive")
    found = run("zolty", hidden: true).hits
    check(names(found) == ["Żółty kot.md", ".ukryte/zolty.md"] + usual.dropFirst(), "hidden files only when asked, .git and node_modules never: \(names(found))")
    found = run("zolty", markdownOnly: false).hits
    check(Set(names(found)) == Set(usual + ["sub/żółty.txt", "sub/zolty.py"]), "without .md only, text and code are found too: \(names(found))")
    check(run("zolty", cancelled: { true }).hits.isEmpty, "a cancelled search returns nothing")
    for n in 0..<600 { put("wiele/zolty\(n).md", nothing) }
    let many = run("zolty")
    check(many.hits.count == 500 && many.capped, "search stops at 500: \(many.hits.count)")
}

// MARK: - end to end in the real WKWebView

private let tableDoc = "| a | b |\n|:--|--:|\n| 1 | 2 |\n"

func wait(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9)) }

func until(_ condition: () -> Bool) async -> Bool {
    for _ in 0..<100 {
        if condition() { return true }
        await wait(0.1)
    }
    return false
}

/// Uses a control of the settings window the way a person does, and says what it shows then; "missing" when there is none.
@MainActor
@discardableResult
func useSetting(_ key: String, _ value: Any? = nil) async -> String {
    guard let settings = appDelegate?.settings, let page = settings.web, await until({ settings.ready }) else { return "no window" }
    let shown = try? await page.callAsyncJavaScript("""
        for (const tab of [...document.querySelectorAll('nav button')].map((b) => b.id)) {
            document.getElementById(tab).click();
            const control = document.getElementById(key);
            if (!control) continue;
            if (value !== null) {
                if (control.type === 'checkbox') { if (control.checked !== value) control.click(); }
                else {
                    if (control.tagName === 'SELECT') control.selectedIndex = value; else control.value = value;
                    control.dispatchEvent(new Event('change'));
                }
            }
            const now = document.getElementById(key);
            return now.type === 'checkbox' ? String(now.checked) : now.tagName === 'SELECT' ? now.selectedOptions[0].textContent : now.value;
        }
        return 'missing';
        """, arguments: ["key": key, "value": value ?? NSNull()], contentWorld: .page) as? String
    await wait(0.2)
    return shown ?? "failed"
}

@MainActor
func js(_ controller: EditorWindowController, _ body: String) async -> Any? {
    await withCheckedContinuation { done in controller.js(body) { done.resume(returning: $0) } }
}

func save(_ image: NSImage?, _ url: URL) {
    guard let tiff = image?.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])
    else { return check(false, "snapshot \(url.lastPathComponent)") }
    try? png.write(to: url)
    print("snapshot \(url.path)")
}

/// `file` is a throwaway copy: the run edits it and writes siblings next to it.
func runUITest(_ file: URL) {
    Task { @MainActor in
        let folder = file.deletingLastPathComponent()
        let second = folder.appendingPathComponent("second.md")
        let original = (try? Data(contentsOf: file)) ?? Data()
        let secondData = Data("\u{FEFF}# Drugi\r\n\r\ntekst  \r\n".utf8)
        try? secondData.write(to: second)
        func disk(_ url: URL) -> String { String(decoding: (try? Data(contentsOf: url)) ?? Data(), as: UTF8.self) }

        openInNewWindow(file)
        _ = await until { editorControllers.first?.ready == true }
        guard let wc = editorControllers.first else { exit(1) }
        await wait(2.5)

        let out = ProcessInfo.processInfo.environment["MARKPAD_SNAPSHOTS"].map { URL(fileURLWithPath: $0) } ?? folder
        for theme in ["github", "night"] {
            NSApp.appearance = NSAppearance(named: theme == "night" ? .darkAqua : .aqua)
            _ = await js(wc, "window.markpad.setTheme('\(theme)')")
            _ = await js(wc, "window.markpad.view.dispatch({selection:{anchor: window.markpad.view.state.doc.length}}); window.markpad.view.scrollDOM.scrollTop = 0")
            await wait(2)
            save(try? await wc.web.takeSnapshot(configuration: nil), out.appendingPathComponent("web-\(theme).png"))
            _ = await js(wc, "window.markpad.view.scrollDOM.scrollTop = 1e6")
            await wait(1)
            save(try? await wc.web.takeSnapshot(configuration: nil), out.appendingPathComponent("web-\(theme)-end.png"))
            _ = await js(wc, "const v = window.markpad.view; v.dispatch({selection:{anchor: v.state.doc.toString().indexOf('Nagłówek drugi') + 3}, scrollIntoView: true}); v.scrollDOM.scrollTop = 0")
            await wait(1)
            save(try? await wc.web.takeSnapshot(configuration: nil), out.appendingPathComponent("web-\(theme)-heading.png"))
            if let root = wc.window?.contentView, let rep = root.bitmapImageRepForCachingDisplay(in: root.bounds) {
                root.cacheDisplay(in: root.bounds, to: rep)
                let image = NSImage(size: root.bounds.size)
                image.addRepresentation(rep)
                save(image, out.appendingPathComponent("window-\(theme).png"))
            }
        }
        NSApp.appearance = NSAppearance(named: .aqua)
        _ = await js(wc, "window.markpad.setTheme('github')")

        check((try? Data(contentsOf: file)) == original && wc.markdown?.isDocumentEdited == false,
              "viewing, scrolling and theming leave the file untouched")
        appDelegate?.set("outline", true)
        await wait(0.5)
        let headings = await js(wc, "return document.querySelectorAll('#outline .heading').length") as? Int ?? 0
        check(headings >= 4 && wc.outlineButton.isOn, "outline lists the headings: \(headings)")
        appDelegate?.set("outline", false)
        // the copy may sit under a hidden folder, so the tree is checked on a visible system path
        wc.sidebar.reveal(URL(fileURLWithPath: "/Applications/Utilities"))
        @MainActor func selected() -> String? { (wc.sidebar.tree.item(atRow: wc.sidebar.tree.selectedRow) as? Node)?.url.path }
        check(selected() == "/Applications/Utilities", "tree expands to a path and selects it: \(selected() ?? "-")")
        wc.sidebar.refresh()
        check(selected() == "/Applications/Utilities", "tree keeps expansion and selection on refresh")

        // bold -> save -> disk
        _ = await js(wc, "window.markpad.gotoLine(1); const v = window.markpad.view; v.dispatch({changes:{from:0, insert:'słowo\\n\\n'}, selection:{anchor:0, head:5}}); window.markpad.cmd('bold')")
        _ = await until { wc.markdown?.file.text.hasPrefix("**słowo**") == true }
        if let document = wc.markdown {
            try? await document.save(to: file, ofType: markdownType, for: .saveOperation)
        }
        check(disk(file).hasPrefix("**słowo**\n\n") && disk(file).hasSuffix(String(decoding: original, as: UTF8.self)),
              "cmd bold reaches the disk, rest of the file intact")

        // same-window swap saves the edited document first
        _ = await js(wc, "window.markpad.view.dispatch({changes:{from:0, insert:'przed zmianą pliku\\n'}})")
        wc.open(second)
        check(await until { wc.markdown?.fileURL?.lastPathComponent == "second.md" }, "swap in the same window")
        check(disk(file).hasPrefix("przed zmianą pliku\n"), "edited document was saved before the swap")
        check(editorControllers.count == 1 && NSDocumentController.shared.documents.count == 1, "old document closed")
        await wait(1.5)
        check((try? Data(contentsOf: second)) == secondData, "never edited BOM+CRLF file not rewritten")
        check(await js(wc, "return window.markpad.getText()") as? String == "# Drugi\n\ntekst  \n", "editor shows the new document")
        check(await js(wc, "return document.body.inert") as? Bool == false, "editor unlocked after swap")

        // outside change is picked up
        try? Data("# Z zewnątrz\r\n".utf8).write(to: second)
        await wait(2.5)
        check(await js(wc, "return window.markpad.getText()") as? String == "# Z zewnątrz\n", "external change reloaded")
        check(wc.markdown?.isDocumentEdited == false, "reload is not an edit")

        // table cell typing, alignment, undo
        try? Data(tableDoc.utf8).write(to: second)
        await wait(2.5)
        _ = await js(wc, """
            const s = document.querySelector('.cm-atomic-table td .cm-atomic-table-cell-source');
            s.focus();
            const range = document.createRange(); range.selectNodeContents(s); range.collapse(false);
            getSelection().removeAllRanges(); getSelection().addRange(range);
            for (const ch of ' dwa słowa') document.execCommand('insertText', false, ch);
            """)
        await wait(0.5)
        check(wc.markdown?.file.text == "| a | b |\n|:--|--:|\n| 1 dwa słowa | 2 |\n", "typing words in a table cell keeps alignment")
        _ = await js(wc, "document.activeElement.blur(); window.markpad.cmd('undo')")
        await wait(0.5)
        let cell = await js(wc, "return document.querySelector('.cm-atomic-table td').textContent") as? String
        check(wc.markdown?.file.text == tableDoc && cell == "1", "undo restores the table and its widget")

        _ = await js(wc, "window.markpad.cmd('source')")
        await wait(0.3)
        check(await js(wc, "return !document.querySelector('.cm-atomic-table')") as? Bool == true, "source mode shows raw text")
        _ = await js(wc, "window.markpad.cmd('source')")

        // nothing may navigate away
        _ = await js(wc, "location.href = 'markpad://app/index.html?again'")
        await wait(0.5)
        check(await js(wc, "return location.href") as? String == "markpad://app/index.html", "navigation blocked")

        let errors = await js(wc, "return window.errors") as? [String] ?? ["no error log"]
        check(errors.isEmpty, "no script, CSP or console errors: \(errors.prefix(5))")
        if let document = wc.markdown {
            try? await document.save(to: second, ofType: markdownType, for: .saveOperation)
        }
        let exports = ProcessInfo.processInfo.environment["MARKPAD_EXPORTS"].map { URL(fileURLWithPath: $0) } ?? folder
        await checkRound2(wc, folder: folder, out: exports)

        wc.open(second)
        _ = await until { wc.markdown?.fileURL?.lastPathComponent == "second.md" }
        await wait(1)

        await checkPlus(wc, out: exports)
        await checkConflicts(wc, folder: folder)
        await checkSettings(wc, folder: folder, out: exports)

        check(visibleWindows.isEmpty && !NSApp.isActive, "nothing was shown on screen: \(visibleWindows)")

        print(failures == 0 ? "ui selftest passed" : "ui selftest: \(failures) failed")
        exit(failures == 0 ? 0 : 1)
    }
}

@MainActor
private func checkLive(_ wc: EditorWindowController) async {
    let marks = await js(wc, """
        const v = window.markpad.view, out = [];
        const at = (needle) => {
            v.dispatch({selection:{anchor: v.state.doc.toString().indexOf(needle) + 2}, scrollIntoView: true});
            const node = v.domAtPos(v.state.selection.main.head).node;
            return (node.nodeType === 3 ? node.parentElement : node).closest('.cm-line').textContent;
        };
        for (const needle of ['Nagłówek pierwszy', 'Nagłówek drugi', 'Cytat w jednym', 'punkt drugi', 'def f(x)']) out.push(at(needle));
        out.push([...v.contentDOM.querySelectorAll('.cm-line')].map(l => l.textContent).filter(t => /^(```|---$|#|> )/.test(t)).join('|'));
        return out;
        """) as? [String] ?? []
    check(marks == ["Nagłówek pierwszy", "Nagłówek drugi", "Cytat w jednym wierszu", "•punkt drugi", "def f(x):", ""],
          "no block marks with the caret inside: \(marks)")

    let gap = await js(wc, "return document.querySelector('.cm-gap')?.getBoundingClientRect().height ?? 0") as? Double ?? 0
    check(gap > 8 && gap < 20, "a blank line between blocks is paragraph spacing: \(gap) px")

    let walk = """
        const v = window.markpad.view, text = v.state.doc.toString();
        const press = (key) => v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {key, code: key, bubbles: true, cancelable: true}));
        const frame = () => new Promise(r => requestAnimationFrame(() => r()));
        const head = () => v.state.selection.main.head;
        const problems = [];
        for (const [key, from, to] of [['ArrowRight', 0, text.length], ['ArrowLeft', text.length, 0], ['ArrowDown', 0, text.length], ['ArrowUp', text.length, 0]]) {
            v.dispatch({selection: {anchor: from}, scrollIntoView: true});
            const dir = to > from ? 1 : -1;
            const goal = () => dir > 0 ? head() >= v.state.doc.length : head() <= v.state.doc.lineAt(0).from + 4;
            let steps = 0;
            while (!goal() && steps <= text.length) {
                const before = head();
                press(key); steps++;
                if (key === 'ArrowDown' || key === 'ArrowUp') await frame();
                if ((head() - before) * dir <= 0) { problems.push(key + ' stuck at ' + before + ' -> ' + head() + ' ' + JSON.stringify(text.slice(before - 12, before + 12))); break; }
            }
            if (!goal()) problems.push(key + ' ended at ' + head());
        }
        if (v.state.doc.toString() !== text) problems.push('text changed');
        return problems;
        """
    let problems = await js(wc, walk) as? [String] ?? ["walk failed to run"]
    check(problems.isEmpty, "arrow keys walk the whole document and back: \(problems)")
}

@MainActor
private func checkLiveTyping(_ wc: EditorWindowController) async {
    // typing a fence and a table header in the real view
    let typed = await js(wc, """
        const v = window.markpad.view, key = (k) => v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {key: k, code: k, bubbles: true, cancelable: true}));
        const before = v.state.doc.toString(), end = before.length;
        const add = (text) => v.dispatch({changes: {from: v.state.doc.length, insert: text}, selection: {anchor: v.state.doc.length + text.length}, userEvent: 'input.type'});
        add('\\n\\n```js'); key('Enter'); add.length;
        v.dispatch(v.state.replaceSelection('x'));
        const fence = v.state.doc.toString().slice(end);
        v.dispatch({selection: {anchor: v.state.doc.length}});
        add('\\n\\n| a | b |'); key('Enter');
        await new Promise(r => setTimeout(r, 500));
        document.execCommand('insertText', false, 'k');
        document.activeElement.blur();
        await new Promise(r => setTimeout(r, 300));
        const table = v.state.doc.toString().slice(end);
        v.dispatch({changes: {from: end, to: v.state.doc.length}, selection: {anchor: 0}});
        return [fence, table.slice(table.indexOf('| a'))];
        """) as? [String] ?? []
    check(typed == ["\n\n```js\nx\n```", "| a | b |\n| --- | --- |\n| k |  |"], "Enter completes a fence and a table: \(typed)")
}

@MainActor
private func checkConflicts(_ wc: EditorWindowController, folder: URL) async {
    var number = 0
    var file = folder
    func disk() -> String { String(decoding: (try? Data(contentsOf: file)) ?? Data(), as: UTF8.self) }
    /// A document with an unsaved edit while another program has rewritten its file.
    func conflict(_ answer: String) async -> MarkdownDocument? {
        number += 1
        file = folder.appendingPathComponent("konflikt-\(number).md")
        try? Data("start\n".utf8).write(to: file)
        wc.open(file)
        _ = await until { wc.markdown?.fileURL?.lastPathComponent == file.lastPathComponent && wc.markdown?.file.text == "start\n" }
        await wait(1)
        Dialogs.answer = answer
        Dialogs.seen = []
        _ = await js(wc, "window.markpad.view.dispatch({changes:{from:0, insert:'moje\\n'}})")
        _ = await until { wc.markdown?.isDocumentEdited == true }
        await wait(1.1)
        try? Data("cudze\n".utf8).write(to: file)
        return wc.markdown
    }
    func autosave(_ document: MarkdownDocument?) async {
        document?.autosave(withDelegate: nil, didAutosave: nil, contextInfo: nil)
        await wait(2)
    }
    func kept(_ document: MarkdownDocument?) -> Bool {
        disk() == "cudze\n" && document?.file.text == "moje\nstart\n" && document?.isDocumentEdited == true && wc.markdown === document
    }

    /// NSDocument autosaves again only after another edit; this one leaves the text as it was.
    func touch() async {
        _ = await js(wc, "const v = window.markpad.view; v.dispatch({changes:{from:0, insert:'q'}}); v.dispatch({changes:{from:0, to:1}})")
        await wait(1.1)
    }

    var document = await conflict("Anuluj")
    await autosave(document)
    check(kept(document) && Dialogs.seen.count == 1 && Dialogs.seen[0].hasSuffix("Zachowaj mimo to | Przywróć | Zachowaj jako… | Anuluj"),
          "autosave conflict asks once, Anuluj changes nothing: \(Dialogs.seen)")
    await touch()
    await autosave(document)
    check(kept(document) && Dialogs.seen.count == 1, "autosave does not ask again about the same version: \(Dialogs.seen.count)")
    try? await Task.sleep(nanoseconds: 1_100_000_000)
    try? Data("cudze\n".utf8).write(to: file)
    await wait(2.5)
    check(kept(document) && Dialogs.seen.count == 2, "a new outside change is asked about again: \(Dialogs.seen.count)")
    document?.save(nil)
    await wait(2)
    check(kept(document) && Dialogs.seen.count == 3, "Cmd+S asks again: \(Dialogs.seen)")
    wc.open(folder.appendingPathComponent("second.md"))
    await wait(3)
    check(kept(document) && Dialogs.seen.count == 4, "swap asks, Anuluj keeps the document: \(Dialogs.seen.count)")
    check(await js(wc, "return document.body.inert") as? Bool == false, "editor unlocked after a cancelled swap")
    _ = await js(wc, "window.markpad.view.dispatch({changes:{from:0, insert:'x'}})")
    check(await until { document?.file.text == "xmoje\nstart\n" }, "typing works after Anuluj")
    Dialogs.seen = []
    wc.window?.performClose(nil)
    await wait(2)
    check(editorControllers.contains { $0 === wc } && disk() == "cudze\n" && Dialogs.seen.count == 1, "close asks, Anuluj keeps it open: \(Dialogs.seen)")

    // the system's own three answers
    Dialogs.answer = "Zachowaj mimo to"
    document?.save(nil)
    check(await until { disk() == "xmoje\nstart\n" && document?.isDocumentEdited == false }, "Zachowaj mimo to writes ours: \(disk().debugDescription)")
    check(NSFileVersion.otherVersionsOfItem(at: file)?.isEmpty == false, "the other program's content is kept as a version")

    document = await conflict("Przywróć")
    await autosave(document)
    check(await until { document?.file.text == "cudze\n" && document?.isDocumentEdited == false }, "Przywróć takes theirs: \(document?.file.text.debugDescription ?? "-")")
    check(disk() == "cudze\n", "Przywróć writes nothing over theirs")
    check(NSFileVersion.otherVersionsOfItem(at: file)?.isEmpty == false, "our content is kept as a version")

    document = await conflict("Zachowaj jako…")
    await autosave(document)
    check(disk() == "cudze\n" && document?.file.text == "moje\nstart\n" && Dialogs.seen.contains("panel"), "Zachowaj jako… opens the save panel, nothing written: \(Dialogs.seen)")
    Dialogs.answer = "Anuluj"
    // leave nothing unsaved behind
    document?.updateChangeCount(.changeCleared)
    wc.open(folder.appendingPathComponent("second.md"))
    _ = await until { wc.markdown?.fileURL?.lastPathComponent == "second.md" }
}

@MainActor
private func checkPlus(_ wc: EditorWindowController, out: URL) async {
    let text = wc.markdown?.file.text, edited = wc.markdown?.isDocumentEdited
    if let frame = wc.window?.contentView?.superview, let rep = frame.bitmapImageRepForCachingDisplay(in: frame.bounds) {
        frame.cacheDisplay(in: frame.bounds, to: rep)
        let image = NSImage(size: frame.bounds.size)
        image.addRepresentation(rep)
        save(image, out.appendingPathComponent("window-plus.png"))
    }
    wc.plus.performClick(nil)
    _ = await until { editorControllers.count == 2 && editorControllers.allSatisfy(\.ready) }
    guard let new = editorControllers.first(where: { $0 !== wc }) else { return check(false, "+ opens a document") }
    await wait(1.5)
    check(wc.window?.tabbedWindows?.contains { $0 === new.window } == true && new.markdown?.fileURL == nil,
          "+ adds a new document as a tab")
    let focused = await js(new, "return document.activeElement === window.markpad.view.contentDOM") as? Bool
    _ = await js(new, "document.execCommand('insertText', false, 'nowy')")
    check(await until { new.markdown?.file.text == "nowy" } && new.window?.firstResponder === new.web && focused == true,
          "the new document has the caret and takes typing")
    check(wc.markdown?.file.text == text && wc.markdown?.isDocumentEdited == edited, "the first document is left as it was")
    new.markdown?.updateChangeCount(.changeCleared)
    new.markdown?.close()
}

@MainActor
private func checkSettings(_ wc: EditorWindowController, folder: URL, out: URL) async {
    guard let app = NSApp.delegate as? AppDelegate else { return check(false, "app delegate") }
    var dark = false
    systemIsDark = { dark }
    var revealed: [URL] = []
    revealFile = { revealed.append($0) }
    app.applyTheme()

    let content = "# Ustawienia\n\nAkapit z `kodem`.\n\n## Drugi\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```js\nconst x = 1;\n```\n\n- punkt\n\n> cytat\n"
    let one = folder.appendingPathComponent("ust-1.md"), two = folder.appendingPathComponent("ust-2.md")
    try? Data(content.utf8).write(to: one)
    try? Data(content.utf8).write(to: two)
    wc.open(one)
    _ = await until { wc.markdown?.fileURL?.lastPathComponent == "ust-1.md" }
    openInNewWindow(two)
    _ = await until { editorControllers.count == 2 && editorControllers.allSatisfy(\.ready) }
    guard let other = editorControllers.first(where: { $0 !== wc }) else { return check(false, "second document") }
    await wait(1.5)
    let both = [wc, other]
    func untouched() -> Bool { both.allSatisfy { $0.markdown?.file.text == content && $0.markdown?.isDocumentEdited == false } }
    func ask(_ body: String) async -> [String] {
        var answers: [String] = []
        for controller in both { answers.append(String(describing: await js(controller, body) ?? "-")) }
        return answers
    }

    // the window
    check(!Prefs.openLastFile && Prefs.lightTheme == "github" && Prefs.darkTheme == "github" && Prefs.textSize == 16
          && Prefs.flag("autoPairs") && !Prefs.flag("relativeImages") && !Prefs.flag("revealExport"), "defaults")
    let menuItem = NSApp.mainMenu?.items.first?.submenu?.items.first { $0.title == "Ustawienia…" }
    check(menuItem?.keyEquivalent == "," && menuItem?.keyEquivalentModifierMask == .command, "Cmd+, menu item")
    app.showSettings(nil)
    let settings = app.settings
    guard let window = settings.window else { return check(false, "settings window") }
    app.showSettings(nil)
    check(NSApp.windows.filter { $0.title == "Ustawienia" }.count == 1 && !window.styleMask.contains(.resizable) && window.isVisible,
          "one settings window, not resizable")
    var shown: [String] = []
    for key in ["openLastFile", "lightTheme", "darkTheme", "textSize", "autoPairs", "relativeImages", "revealExport"] { shown.append(await useSetting(key)) }
    check(shown == ["Nowy dokument", "GitHub", "GitHub", "16", "true", "false", "false"], "controls show the defaults: \(shown)")
    func snapshot(_ name: String) async { save(try? await settings.web?.takeSnapshot(configuration: nil), out.appendingPathComponent(name)) }
    await wait(0.3)
    await snapshot("settings-github.png")

    // themes
    let themeJS = "return document.documentElement.dataset.theme"
    // section headings have no action
    let entries = (NSApp.mainMenu?.items.compactMap(\.submenu).first { $0.title == "Motyw" }?.items ?? []).filter { $0.action != nil }
    let github = entries.first { $0.title == "GitHub" }!, night = entries.first { $0.title == "Night" }!
    func checked() -> [String] { entries.filter { _ = app.validateMenuItem($0); return $0.state == .on }.map(\.title) }
    func shows(_ theme: String) async -> Bool {
        await wait(0.3)
        let pages = await ask(themeJS)
        return pages == [theme, theme] && NSApp.appearance?.name == (theme == "night" ? .darkAqua : .aqua)
    }
    var ok = await shows("github")
    check(ok && checked() == ["GitHub"], "light mode shows GitHub")
    dark = true
    Prefs.darkTheme = "night"
    app.systemThemeChanged()
    ok = await shows("night")
    check(ok && checked() == ["Night"], "both documents follow the system into dark mode")
    await snapshot("settings-night.png")
    app.setTheme(github)
    ok = await shows("github")
    check(ok && Prefs.darkTheme == "github" && Prefs.lightTheme == "github"
          && checked() == ["GitHub"], "menu in dark mode sets the dark theme")
    let darkShown = await useSetting("darkTheme")
    check(darkShown == "GitHub", "the open settings follow the menu: \(darkShown)")
    dark = false
    app.systemThemeChanged()
    await wait(0.3)
    app.setTheme(night)
    ok = await shows("night")
    let lightShown = await useSetting("lightTheme")
    check(ok && Prefs.lightTheme == "night" && Prefs.darkTheme == "github" && lightShown == "Night", "menu in light mode sets the light theme")
    await useSetting("lightTheme", 0)
    await useSetting("darkTheme", Theme.all.count - 1)
    ok = await shows("github")
    check(ok && Prefs.lightTheme == "github" && Prefs.darkTheme == "night", "theme popups apply at once")
    check(untouched(), "themes leave the documents alone")

    // text size
    let metrics = """
        const v = window.markpad.view;
        const px = (s) => Math.round(parseFloat(getComputedStyle(v.dom.querySelector(s)).fontSize) * 10) / 10;
        return [px('.cm-scroller'), px('.cm-h1'), px('.cm-fenced-code-line'), px('.cm-atomic-table td')].join();
        """
    // no line cuts its text, and the caret lands where the text is
    let fits = """
        const v = window.markpad.view;
        await new Promise(r => setTimeout(r, 400));
        const bad = [...v.contentDOM.querySelectorAll('.cm-line:not(.cm-gap, .cm-fence-closed)')].filter(l => l.scrollHeight > l.clientHeight * 1.1).map(l => l.textContent);
        for (const needle of ['Akapit', 'Drugi', 'const x', 'punkt', 'cytat']) {
            const pos = v.state.doc.toString().indexOf(needle) + 3, c = v.coordsAtPos(pos);
            if (v.posAtCoords({x: c.left + 0.5, y: (c.top + c.bottom) / 2}) !== pos) bad.push('caret ' + needle);
            const r = document.createRange(), at = v.domAtPos(pos);
            r.setStart(at.node, at.offset);
            const real = r.getBoundingClientRect();
            if (Math.abs(real.top - c.top) > 3 || Math.abs(real.left - c.left) > 3) bad.push('drift ' + needle);
        }
        return bad.join('|');
        """
    let zoom = wc.web.pageZoom
    var got = await ask(metrics)
    check(got == ["16,36,14.4,16", "16,36,14.4,16"], "text size 16 by default: \(got)")
    for (points, want) in [(12, "12,27,10.8,12"), (28, "28,63,25.2,28")] {
        let shown = await useSetting("textSize", points)
        await wait(0.8)
        got = await ask(metrics)
        check(got == [want, want] && shown == "\(points)", "text size \(points): \(got)")
        let bad = await ask(fits)
        check(bad == ["", ""], "nothing clipped or misplaced at \(points) px: \(bad)")
        save(try? await wc.web.takeSnapshot(configuration: nil), out.appendingPathComponent("web-size-\(points).png"))
    }
    await useSetting("textSize", 99)
    check(Prefs.textSize == 28, "text size is limited to 12-28")
    check(wc.web.pageZoom == zoom && untouched(), "text size leaves zoom and documents alone")
    await useSetting("textSize", 16)

    // pairing: typed at the end of each document, then undone
    let typeParen = """
        const v = window.markpad.view;
        v.focus();
        v.dispatch({selection: {anchor: v.state.doc.length}});
        document.execCommand('insertText', false, '(');
        await new Promise(r => setTimeout(r, 200));
        const got = v.state.doc.toString().slice(-3);
        window.markpad.cmd('undo');
        return got;
        """
    got = await ask(typeParen)
    check(got == ["\n()", "\n()"], "brackets pair by default: \(got)")
    _ = await ask("window.markpad.view.dispatch({changes:{from:0, insert:'Z'}})")
    await useSetting("autoPairs", false)
    await wait(0.3)
    got = await ask(typeParen)
    check(!Prefs.flag("autoPairs") && got.allSatisfy { $0.hasSuffix("\n(") }, "no pairing when switched off: \(got)")
    _ = await ask("window.markpad.cmd('undo')")
    await wait(0.3)
    check(both.allSatisfy { $0.markdown?.file.text == content }, "undo history survives the switch")
    await useSetting("autoPairs", true)
    await wait(0.3)
    got = await ask(typeParen)
    check(Prefs.flag("autoPairs") && got == ["\n()", "\n()"], "brackets pair again: \(got)")
    await wait(0.5)
    for controller in both { controller.markdown?.updateChangeCount(.changeCleared) }

    // image paths
    let pictures = folder.appendingPathComponent("zdjęcia (ł) 1")
    try? FileManager.default.createDirectory(at: pictures, withIntermediateDirectories: true)
    let picture = pictures.appendingPathComponent("żółw (2).png")
    try? FileManager.default.removeItem(at: picture)
    try? FileManager.default.copyItem(at: folder.appendingPathComponent("pic.png"), to: picture)
    await useSetting("relativeImages", true)
    check(Prefs.flag("relativeImages") && untouched(), "relative paths chosen, documents untouched")
    let end = "const v = window.markpad.view; v.dispatch({selection:{anchor: v.state.doc.length}})"
    _ = await ask(end)
    for controller in both { controller.accept([picture]) }
    let relative = imageLink(picture, from: folder)
    check(await until { both.allSatisfy { $0.markdown?.file.text == content + relative } } && !relative.contains("](/"),
          "dropped image is relative to the document: \(relative)")
    await useSetting("relativeImages", false)
    _ = await ask("window.markpad.cmd('undo')")
    await wait(0.5)
    _ = await ask(end)
    for controller in both { controller.accept([picture]) }
    let full = imageLink(picture, from: nil)
    check(await until { both.allSatisfy { $0.markdown?.file.text == content + full } } && full.contains("](/")
          && !full.components(separatedBy: "](")[1].contains(" ") && full.hasSuffix("%20%282%29.png)"), "dropped image has the full encoded path: \(full)")
    await wait(1)
    got = await ask("const v = window.markpad.view; v.dispatch({selection:{anchor: 0}}); await new Promise(r => setTimeout(r, 500)); return [...document.querySelectorAll('.cm-image img')].some(i => i.naturalWidth > 0)")
    check(got == ["1", "1"], "full path image is displayed: \(got)")

    let pdf = out.appendingPathComponent("full.pdf")
    try? await wc.export(.pdf, to: pdf)
    let page = PDFDocument(url: pdf)
    check((0..<(page?.pageCount ?? 0)).contains { page?.page(at: $0).map { hasMagenta($0.thumbnail(of: NSSize(width: 1190, height: 1684), for: .mediaBox)) } == true },
          "full path image is in the PDF")
    let png = out.appendingPathComponent("full.png")
    try? await wc.export(.png, to: png)
    check(NSImage(contentsOf: png).map(hasMagenta) == true, "full path image is in the PNG")
    let src = full.components(separatedBy: "](")[1].dropLast()
    for (url, prefix) in [(out.appendingPathComponent("full.html"), "file://"), (folder.appendingPathComponent("full.html"), "")] {
        try? await wc.export(.html, to: url)
        let html = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        check(html.contains("src=\"\(prefix)\(src)\""), "full path image in HTML \(prefix.isEmpty ? "next to" : "away from") the document")
    }
    check(revealed.isEmpty, "exports do not reveal by default")

    // reveal after export
    await useSetting("revealExport", true)
    let html = out.appendingPathComponent("reveal.html")
    try? await wc.export(.html, to: html)
    check(Prefs.flag("revealExport") && revealed == [html], "successful export is revealed")
    try? await wc.export(.html, to: one)
    check(revealed == [html], "a failed export reveals nothing")
    Dialogs.seen = []
    wc.printExport(nil)
    check(await until { Dialogs.seen == ["print"] } && revealed == [html], "printing reveals nothing")
    await useSetting("revealExport", false)
    try? await wc.export(.html, to: html)
    check(!Prefs.flag("revealExport") && revealed == [html], "reveal off again")
    check(both.allSatisfy { $0.markdown?.file.text == content + full }, "settings and exports leave the documents alone")

    // an untitled document has no folder to be relative to
    await useSetting("relativeImages", true)
    other.newWindowForTab(nil)
    _ = await until { editorControllers.count == 3 && editorControllers.allSatisfy(\.ready) }
    if let new = editorControllers.first(where: { $0 !== wc && $0 !== other }) {
        await wait(1)
        new.accept([picture])
        check(await until { new.markdown?.file.text == full }, "untitled document gets the full path")
        new.markdown?.updateChangeCount(.changeCleared)
        new.markdown?.close()
    } else {
        check(false, "untitled tab")
    }
    await useSetting("relativeImages", false)

    // closing: Escape, then Cmd+W's action
    _ = try? await settings.web?.callAsyncJavaScript("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))", contentWorld: .page)
    check(await until { !window.isVisible }, "Escape closes the settings")
    app.showSettings(nil)
    window.performClose(nil)
    check(!window.isVisible, "performClose (Cmd+W) closes the settings")

    // launch: only the untitled-file path asks
    for controller in both { controller.markdown?.updateChangeCount(.changeCleared) }
    other.markdown?.close()
    func launched() async -> EditorWindowController? {
        let before = editorControllers.map(ObjectIdentifier.init)
        _ = app.applicationOpenUntitledFile(NSApp)
        _ = await until { editorControllers.count == before.count + 1 }
        return editorControllers.first { !before.contains(ObjectIdentifier($0)) }
    }
    Prefs.lastDocument = two.path
    var new = await launched()
    check(new != nil && new?.markdown?.fileURL == nil, "launch opens a new document by default")
    new?.markdown?.close()
    app.showSettings(nil)
    await useSetting("openLastFile", 1)
    Prefs.lastDocument = two.path
    new = await launched()
    check(Prefs.openLastFile && new?.markdown?.fileURL?.lastPathComponent == "ust-2.md", "launch opens the last file when asked")
    new?.markdown?.close()
    Prefs.lastDocument = folder.appendingPathComponent("nie-ma.md").path
    new = await launched()
    check(new != nil && new?.markdown?.fileURL == nil, "a missing last file gives a new document")
    new?.markdown?.close()
    window.close()
}

private let cells = ["a \\* b", "`__init__`", "`a\\|b`", "\\\\", "**x** \\_y\\_", "``a`b``", "x \\*"]

@MainActor
private func checkRound2(_ wc: EditorWindowController, folder: URL, out: URL) async {
    var file = folder.appendingPathComponent("round2.md")
    var opened = 0
    func text() -> String { wc.markdown?.file.text ?? "" }
    func open(_ content: String) async {
        // a new name each time: rewriting an open document would be an outside change
        opened += 1
        file = folder.appendingPathComponent("round2-\(opened).md")
        try? Data(content.utf8).write(to: file)
        wc.open(file)
        _ = await until { wc.markdown?.fileURL?.lastPathComponent == file.lastPathComponent && text() == content }
        await wait(1)
    }

    // table cells with escapes and code
    let table = "| c |\n|:-:|\n" + cells.map { "| \($0) |\n" }.joined()
    await open(table)
    let shown = await js(wc, "return [...document.querySelectorAll('.cm-atomic-table td .cm-atomic-table-cell-source')].map(e => e.textContent)") as? [String] ?? []
    check(shown == cells, "cell DOM text equals the raw source: \(shown)")
    let type = """
        const s = document.querySelectorAll('.cm-atomic-table td .cm-atomic-table-cell-source')[n];
        s.focus();
        const range = document.createRange(); range.selectNodeContents(s); range.collapse(!atEnd);
        getSelection().removeAllRanges(); getSelection().addRange(range);
        document.execCommand('insertText', false, 'z');
        s.blur();
        """
    var expected = cells
    for (n, atEnd) in [(0, true), (1, true), (2, false), (4, true), (5, true), (6, true), (3, false)] {
        _ = await js(wc, "const n = \(n), atEnd = \(atEnd);" + type)
        expected[n] = ["", "`__init__z`", "`za\\|b`", "z\\\\", "**x** \\_y\\_z", "``a`bz``", "x \\*z"][n]
        if n == 0 { expected[0] = cells[0] + "z" }
        await wait(0.3)
        let want = "| c |\n|:-:|\n" + expected.map { "| \($0) |\n" }.joined()
        check(text() == want, "typing in cell \(n) keeps the rest: \(text().debugDescription)")
    }
    // typing next to the hidden backslash, then deleting again, leaves the source as it was
    let before = text()
    _ = await js(wc, """
        const s = document.querySelectorAll('.cm-atomic-table td .cm-atomic-table-cell-source')[0];
        s.focus();
        const star = s.querySelector('.cm-atomic-escape-wrap').lastChild;
        getSelection().collapse(star, star.length);
        document.execCommand('insertText', false, 'q');
        document.execCommand('delete');
        s.blur();
        """)
    await wait(0.3)
    check(text() == before, "insert and delete next to an escape: \(text().debugDescription)")

    // WYSIWYG: nothing but edits may change the text
    let sample = (try? String(contentsOf: folder.appendingPathComponent("long.md"), encoding: .utf8)) ?? ""
    let prose = (try? String(contentsOf: folder.appendingPathComponent("live.md"), encoding: .utf8)) ?? sample
    await open(prose)
    await checkLive(wc)
    check(text() == prose && wc.markdown?.isDocumentEdited == false, "walking the text edits nothing")
    await checkLiveTyping(wc)

    // empty selection: copy and cut leave everything alone
    await open("abc\n\n> [!WARNING]\n> uwaga\n")
    let copied = await js(wc, """
        window.markpad.gotoLine(1);
        return ['copy', 'cut'].map(type => {
            const data = new DataTransfer();
            const event = new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true });
            window.markpad.view.contentDOM.dispatchEvent(event);
            return event.defaultPrevented + ':' + data.getData('text/plain');
        }).join();
        """) as? String
    check(copied == "true:,true:" && text() == "abc\n\n> [!WARNING]\n> uwaga\n", "copy/cut without a selection does nothing: \(copied ?? "-")")
    check(await js(wc, "return document.querySelector('.cm-alert-warning .cm-alert-title')?.textContent") as? String == "Warning", "alert title")

    // settings
    let app = NSApp.delegate as? AppDelegate
    check(Prefs.wordCount && !Prefs.showHidden, "the counter is on and hidden files off by default")
    app?.toggleWordCount(nil)
    check(!Prefs.wordCount && wc.counter.isHidden, "word count toggles")
    app?.toggleWordCount(nil)
    let hidden = folder.appendingPathComponent(".ukryte")
    try? FileManager.default.createDirectory(at: hidden, withIntermediateDirectories: true)
    try? Data().write(to: folder.appendingPathComponent(".DS_Store"))
    let node = Node(url: folder, name: "t", isDir: true)
    check(!node.list().contains { $0.name == ".ukryte" }, "hidden files not listed")
    app?.toggleHidden(nil)
    let names = node.list().map(\.name)
    check(names.contains(".ukryte") && !names.contains(".DS_Store"), "hidden files listed, .DS_Store not")
    wc.sidebar.reveal(URL(fileURLWithPath: "/usr/share/zoneinfo"))
    let selected = (wc.sidebar.tree.item(atRow: wc.sidebar.tree.selectedRow) as? Node)?.url.path
    check(selected == "/usr/share/zoneinfo", "with hidden files on, a path under hidden folders is selected: \(selected ?? "-")")
    app?.toggleHidden(nil)

    // dropped files
    let pictures = folder.appendingPathComponent("o b (1)")
    try? FileManager.default.createDirectory(at: pictures, withIntermediateDirectories: true)
    let picture = pictures.appendingPathComponent("a b (2).png")
    try? FileManager.default.copyItem(at: folder.appendingPathComponent("pic.png"), to: picture)
    check(imageLink(picture, from: folder) == "![a b (2)](o%20b%20%281%29/a%20b%20%282%29.png)", "image link: \(imageLink(picture, from: folder))")
    check(imageLink(folder.appendingPathComponent("pic.png"), from: pictures) == "![pic](../pic.png)", "image link upwards")
    check(imageLink(picture, from: nil).hasPrefix("![a b (2)](/"), "image link for an unsaved document")
    _ = await js(wc, "const v = window.markpad.view; v.dispatch({selection:{anchor: v.state.doc.length}})")
    wc.accept([picture, folder.appendingPathComponent("secret.bin")])
    check(await until { text().hasSuffix(imageLink(picture, from: nil)) }, "dropped image inserted at the caret")
    await wait(1)
    check(await js(wc, "return [...document.querySelectorAll('.cm-image img')].some(i => i.naturalWidth > 0)") as? Bool == true, "dropped image renders")
    let broken = await js(wc, """
        const v = window.markpad.view, end = v.state.doc.length;
        v.dispatch({ changes: { from: end, insert: '\\n\\n![film](brak.png)\\n\\nx' }, selection: { anchor: end }, scrollIntoView: true });
        await new Promise((r) => setTimeout(r, 500));
        const note = document.querySelector('.cm-image-broken');
        const seen = [note?.textContent, note?.dataset.href].join('|');
        v.dispatch({ changes: { from: end, to: v.state.doc.length } });
        return seen;
        """) as? String
    check(broken == "Nie można wyświetlić obrazka: brak.png|brak.png", "an image that cannot load is named: \(broken ?? "")")
    wc.accept([folder.appendingPathComponent("second.md")])
    check(await until { wc.markdown?.fileURL?.lastPathComponent == "second.md" }, "dropped .md opens")

    await checkSearchPanel(wc, folder: folder, out: out)
    await checkExports(wc, folder: folder, out: out)
}

@MainActor
private func checkSearchPanel(_ wc: EditorWindowController, folder: URL, out: URL) async {
    let tree = folder.appendingPathComponent("szukaj")
    try? FileManager.default.createDirectory(at: tree.appendingPathComponent("sub"), withIntermediateDirectories: true)
    let target = tree.appendingPathComponent("sub/igła w stogu.md")
    let content = "# Cel\n\n" + String(repeating: "wiersz\n\n", count: 80) + "## Tu jest igła\n\nkoniec\n"
    try? Data(content.utf8).write(to: target)
    let start = tree.appendingPathComponent("start.md")
    try? Data("start\n".utf8).write(to: start)
    wc.open(start)
    _ = await until { wc.markdown?.fileURL?.lastPathComponent == "start.md" }
    wc.sidebar.tree.deselectAll(nil)
    wc.showSearch(nil)
    let panel = wc.sidebar.search
    check(panel.scope?.path == NSHomeDirectory() && !wc.sidebar.filters.isHidden, "search goes through the home folder: \(panel.scope?.path ?? "-")")
    check(panel.rows.isEmpty && !panel.running, "nothing is scanned before a name is typed")
    panel.setScope(tree)  // never the user's own files
    let many = tree.appendingPathComponent("jabłka")
    try? FileManager.default.createDirectory(at: many, withIntermediateDirectories: true)
    for n in 0..<300 { try? Data().write(to: many.appendingPathComponent("jabłko \(n).md")) }
    // a search that is replaced must not bring its results into the next one
    panel.field.stringValue = "jabłko"
    panel.start()
    Thread.sleep(forTimeInterval: 0.5)  // its results now wait for the main thread
    panel.field.stringValue = "tego nie ma"
    panel.start()
    _ = await until { !panel.running }
    await wait(1)
    check(panel.rows.isEmpty, "a replaced search leaves no results: \(panel.rows.count)")
    // names on the disk may be composed, the ones shown are not
    let odd = tree.appendingPathComponent("żaba łódka ćma.md").path.precomposedStringWithCanonicalMapping
    close(open(odd, O_CREAT | O_WRONLY, 0o644))
    panel.field.stringValue = "cma"
    panel.start()
    _ = await until { !panel.running }
    let bold = panel.rows.first.map { ($0.url.lastPathComponent as NSString).substring(with: $0.match).precomposedStringWithCanonicalMapping }
    check(bold == "ćma", "the match is on the letters shown: \(bold ?? "-")")
    unlink(odd)
    try? FileManager.default.removeItem(at: many)
    panel.field.stringValue = "igla"
    panel.start()
    check(await until { !panel.running } && panel.rows.count == 1, "search results arrive: \(panel.rows.count)")
    let tall = (panel.tableView(NSTableView(), viewFor: nil, row: 0) as? NSTextField)?.cell?.cellSize(forBounds: NSRect(x: 0, y: 0, width: 40, height: 500)).height ?? 99
    check(tall > 24 && tall <= 38, "a result is two lines, the name and the folder, each cut and never wrapped: \(tall)")
    let list = panel.subviews.compactMap { ($0 as? NSScrollView)?.documentView as? NSTableView }.first
    check((list?.tableColumns[0].width ?? 0) > panel.bounds.width - 30, "results use the whole panel: \(list?.tableColumns[0].width ?? 0) of \(panel.bounds.width)")
    panel.open(row: 0)
    check(await until { wc.markdown?.fileURL?.lastPathComponent.hasPrefix("ig") == true }, "a result opens")
    await wait(1)

    // the outline beside the text takes the caret to its heading
    appDelegate?.set("outline", true)
    await wait(0.5)
    _ = await js(wc, "[...document.querySelectorAll('#outline .heading')].at(-1).click()")
    await wait(1)
    let line = await js(wc, "const v = window.markpad.view, l = v.state.doc.lineAt(v.state.selection.main.head); return l.text + '|' + (v.lineBlockAt(l.from).top - v.scrollDOM.scrollTop < v.scrollDOM.clientHeight) + '|' + (v.scrollDOM.scrollTop > 100)") as? String
    check(line == "## Tu jest igła|true|true", "a heading in the outline leads to its line: \(line ?? "-")")
    save(try? await wc.web.takeSnapshot(configuration: nil), out.appendingPathComponent("web-outline.png"))
    appDelegate?.set("outline", false)

    // focus and typewriter modes change how it looks, never the text
    let app = NSApp.delegate as? AppDelegate
    app?.toggleFocusMode(nil)
    app?.toggleTypewriter(nil)
    await wait(1)
    let looks = await js(wc, """
        const v = window.markpad.view;
        const lines = [...v.contentDOM.querySelectorAll('.cm-line')];
        const dim = (l) => Number(getComputedStyle(l).opacity) < 0.5;
        const current = lines.find(l => l.textContent.includes('Tu jest'));
        const middle = () => { const c = v.coordsAtPos(v.state.selection.main.head), r = v.scrollDOM.getBoundingClientRect(); return Math.abs((c.top + c.bottom) / 2 - (r.top + r.bottom) / 2) < 40; };
        return [dim(current), lines.some(dim), middle()].join();
        """) as? String
    check(looks == "false,true,true", "focus dims other blocks, typewriter centres the caret: \(looks ?? "-")")
    save(try? await wc.web.takeSnapshot(configuration: nil), out.appendingPathComponent("web-focus.png"))
    app?.toggleFocusMode(nil)
    app?.toggleTypewriter(nil)
    await wait(0.5)
    check(await js(wc, "return !document.querySelector('.cm-focus-mode, .cm-typewriter')") as? Bool == true
          && wc.markdown?.file.text == content && wc.markdown?.isDocumentEdited == false, "modes off again, text untouched")
    wc.showFiles(nil)
}

@MainActor
private func checkExports(_ wc: EditorWindowController, folder: URL, out: URL) async {
    let file = folder.appendingPathComponent("eksport.md")
    let sample = (try? String(contentsOf: folder.appendingPathComponent("long.md"), encoding: .utf8)) ?? ""
    try? Data(sample.utf8).write(to: file)
    wc.open(file)
    _ = await until { wc.markdown?.fileURL?.lastPathComponent == "eksport.md" && wc.markdown?.file.text == sample }
    await wait(1)
    func stamp() -> Date? { (try? FileManager.default.attributesOfItem(atPath: file.path))?[.modificationDate] as? Date }
    let modified = stamp()

    func run(_ kind: ExportKind, _ url: URL) async -> String? {
        do { try await wc.export(kind, to: url); return nil } catch { return "\(error.localizedDescription) \(error)" }
    }
    let pdf = out.appendingPathComponent("eksport.pdf")
    try? Data("stary".utf8).write(to: pdf)
    var error = await run(.pdf, pdf)
    let document = PDFDocument(url: pdf)
    check(error == nil && (document?.pageCount ?? 0) > 1, "PDF export, \(document?.pageCount ?? 0) pages \(error ?? "")")
    let extracted = (document?.string ?? "").precomposedStringWithCanonicalMapping
    check(extracted.contains("Zażółć gęślą jaźń") && extracted.contains("Nagłówek pierwszy"), "PDF text is selectable, with Polish letters")
    var magenta = false
    for index in 0..<(document?.pageCount ?? 0) {
        guard let page = document?.page(at: index) else { continue }
        let image = page.thumbnail(of: NSSize(width: 1190, height: 1684), for: .mediaBox)
        magenta = magenta || hasMagenta(image)
        save(image, out.appendingPathComponent("pdf-\(index + 1).png"))
    }
    check(magenta, "local image is in the PDF")

    for (kind, name) in [(ExportKind.html, "eksport.html"), (.bare, "eksport-bare.html"), (.png, "eksport.png")] {
        error = await run(kind, out.appendingPathComponent(name))
        check(error == nil, "\(kind) export \(error ?? "")")
    }
    let html = (try? String(contentsOf: out.appendingPathComponent("eksport.html"), encoding: .utf8)) ?? ""
    check(html.contains("<style>") && html.contains("src=\"file://") && html.contains("<svg"), "HTML away from the document has absolute links and diagrams")
    let near = folder.appendingPathComponent("obok.html")
    _ = await run(.html, near)
    check((try? String(contentsOf: near, encoding: .utf8))?.contains("src=\"pic.png\"") == true, "HTML next to the document keeps relative links")
    let png = NSImage(contentsOf: out.appendingPathComponent("eksport.png"))
    let pixels = png?.representations.first
    check((pixels?.pixelsWide ?? 0) == 1800 && (pixels?.pixelsHigh ?? 0) > 2000, "PNG is 2x and full height: \(pixels?.pixelsWide ?? 0)x\(pixels?.pixelsHigh ?? 0)")
    check(png.map(hasMagenta) == true, "local image at the bottom is in the PNG")

    // too tall: an error and no file
    _ = await js(wc, "const v = window.markpad.view; v.dispatch({changes:{from: v.state.doc.length, insert: '\\n\\nx'.repeat(600)}})")
    await wait(0.5)
    let tall = out.appendingPathComponent("za-dlugi.png")
    error = await run(.png, tall)
    check(error != nil && !FileManager.default.fileExists(atPath: tall.path), "too tall PNG is refused: \(error ?? "-")")
    _ = await js(wc, "window.markpad.cmd('undo')")
    await wait(0.5)

    // pandoc, faked
    let docx = out.appendingPathComponent("eksport.docx")
    let real = pandocCandidates
    pandocCandidates = [folder.appendingPathComponent("no-pandoc").path]
    try? Data("stary".utf8).write(to: docx)
    error = await run(.docx, docx)
    check(error?.contains("pandoc") == true && (try? Data(contentsOf: docx)) == Data("stary".utf8), "without pandoc: message, old file kept")
    let fake = folder.appendingPathComponent("pandoc")
    let script = """
        #!/bin/sh
        dir=$(dirname "$0")
        [ "$4" = plain ] && exit 0
        printf '%s\\n' "$@" > "$dir/argv.txt"
        cat > "$dir/stdin.txt"
        [ -e "$dir/fail" ] && { echo boom >&2; exit 1; }
        while [ $# -gt 0 ]; do [ "$1" = -o ] && echo fake > "$2"; shift; done
        """
    try? Data(script.utf8).write(to: fake)
    try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: fake.path)
    pandocCandidates = [fake.path]
    error = await run(.docx, docx)
    let argv = (try? String(contentsOf: folder.appendingPathComponent("argv.txt"), encoding: .utf8)) ?? ""
    check(error == nil && (try? String(contentsOf: docx, encoding: .utf8)) == "fake\n", "pandoc export replaces the file \(error ?? "")")
    check(argv.hasPrefix("-f\ngfm+tex_math_dollars-yaml_metadata_block\n-t\ndocx\n-s\n-o\n") && argv.contains("--resource-path\n"), "pandoc arguments")
    check((try? String(contentsOf: folder.appendingPathComponent("stdin.txt"), encoding: .utf8)) == wc.markdown?.file.text, "pandoc reads the current text")
    try? Data().write(to: folder.appendingPathComponent("fail"))
    error = await run(.docx, docx)
    check(error != nil && (try? String(contentsOf: docx, encoding: .utf8)) == "fake\n", "failed export keeps the old file")
    pandocCandidates = real
    check(await run(.html, file) != nil, "export refuses to overwrite a .md")

    check((try? Data(contentsOf: file)) == Data(sample.utf8) && stamp() == modified, "exporting does not write the document")
}

func hasMagenta(_ image: NSImage) -> Bool {
    guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff) else { return false }
    for y in stride(from: 0, to: bitmap.pixelsHigh, by: 4) {
        for x in stride(from: 0, to: bitmap.pixelsWide, by: 4) {
            if let c = bitmap.colorAt(x: x, y: y)?.usingColorSpace(.sRGB),
               c.redComponent > 0.8, c.greenComponent < 0.35, c.blueComponent > 0.85 { return true }
        }
    }
    return false
}
