import AppKit
import PDFKit
import WebKit

// --selftest-ui FILE --options: every option of the settings window, changed through the window itself.

private let optionDocument = """
    # Opcje

    Zwykły akapit H~2~O x^2^ ==ważne== $a^2$ i www.example.com na końcu.

    ```js
    const pierwszy = 1;
    const bardzoDlugi = "\(String(repeating: "abcdefghij ", count: 40))";
    ```

    > [!NOTE]
    > uwaga

    ## Drugi

    ### Trzeci

    Koniec
    """

@MainActor
func runOptionTest(_ file: URL) {
    Task { @MainActor in
        await options(file.deletingLastPathComponent())
        check(visibleWindows.isEmpty && !NSApp.isActive, "nothing was shown on screen: \(visibleWindows)")
        print(failures == 0 ? "option selftest passed" : "option selftest: \(failures) failed")
        exit(failures == 0 ? 0 : 1)
    }
}

@MainActor
private func options(_ folder: URL) async {
    guard let app = appDelegate else { return check(false, "app delegate") }
    systemIsDark = { false }
    clipboard = NSPasteboard(name: NSPasteboard.Name("markpad-test-\(getpid())"))
    defer { clipboard.releaseGlobally() }
    let out = ProcessInfo.processInfo.environment["MARKPAD_SNAPSHOTS"].map { URL(fileURLWithPath: $0) } ?? folder
    let wc = await openDocument(folder.appendingPathComponent("opcje.md"), optionDocument)
    app.showSettings(nil)
    check(await until { app.settings.ready }, "the settings window loads")
    func ask(_ body: String) async -> String { String(describing: await js(wc, body) ?? "-") }
    func text() -> String { wc.markdown?.file.text ?? "-" }
    let count = "return [...'%'.split('|')].map((s) => document.querySelectorAll('.cm-content ' + s).length).join()"
    func seen(_ classes: String) async -> String { await ask(count.replacingOccurrences(of: "%", with: classes)) }

    // every option of the list has its control, and shows its default
    let known = Prefs.defaults
    check(known.count > 45, "options read: \(known.count)")
    var missing: [String] = []
    for key in known.keys where !["pandocPath", "autosave"].contains(key) { if await useSetting(key) == "missing" { missing.append(key) } }
    check(missing.isEmpty, "every option has a control: \(missing)")
    let hiddenHere = await useSetting("autosave") == "missing"
    check(hiddenHere, "the Mac always saves by itself, so it does not ask about it")
    check(!Prefs.store("nieznana", true) && !Prefs.store("textSize", true) && !Prefs.store("autoPairs", 1), "unknown options and wrong kinds are refused")

    // syntax
    var got = await seen(".cm-subscript|.cm-superscript|.cm-highlight|.cm-rendered-formula|.cm-alert-title|.cm-numbered|.cm-indented")
    check(got == "0,0,0,0,1,0,0", "extra syntax is off by default: \(got)")
    for key in ["subscript", "superscript", "highlight", "inlineMath", "lineNumbers", "paragraphIndent"] { await useSetting(key, true) }
    await useSetting("alerts", false)
    await wait(0.5)
    got = await seen(".cm-subscript|.cm-superscript|.cm-highlight|.cm-rendered-formula .katex|.cm-alert-title|.cm-numbered|.cm-indented")
    check(got == "1,1,1,1,0,2,2", "extra syntax appears at once: \(got)")
    got = await ask("return document.querySelector('.cm-indented').textContent.slice(0, 27)")
    check(got == "Zwykły akapit H2O x2 ważne ", "its marks are hidden: \(got)")
    got = await ask("return [...document.querySelectorAll('.cm-numbered')].map((l) => l.dataset.line).join()")
    check(got == "1,2", "lines of code are numbered: \(got)")
    got = await ask("""
        const v = window.markpad.view, bad = [];
        for (const needle of ['akapit', 'ważne', 'const pierwszy', 'Koniec']) {
            const pos = v.state.doc.toString().indexOf(needle) + 3, c = v.coordsAtPos(pos);
            if (v.posAtCoords({ x: c.left + 0.5, y: (c.top + c.bottom) / 2 }) !== pos) bad.push(needle);
        }
        return bad.join();
        """)
    check(got == "", "a click lands where the text is: \(got)")
    await useSetting("alerts", true)

    // long lines of code
    let tall = "return document.querySelectorAll('.cm-numbered')[1].getBoundingClientRect().height > 40"
    check(await js(wc, tall) as? Bool == true, "long lines of code wrap")
    await useSetting("wrapCode", false)
    await wait(0.4)
    check(await js(wc, tall) as? Bool == false, "long lines of code stay on one line")
    got = await ask("""
        const [short, long] = document.querySelectorAll('.cm-numbered'), v = window.markpad.view, seen = [];
        const settle = () => new Promise((r) => setTimeout(r, 250));
        long.scrollLeft = 200; await settle();
        seen.push(long.scrollLeft, short.scrollLeft, short.scrollWidth - long.scrollWidth);
        short.scrollLeft = 90; await settle();
        seen.push(long.scrollLeft);
        const text = v.state.doc.toString(), end = text.indexOf('";', text.indexOf('bardzo')) + 2;
        for (const pos of [end, text.indexOf('const bardzo')]) {
            v.dispatch({ selection: { anchor: pos } }); await settle();
            const caret = v.coordsAtPos(pos), box = long.getBoundingClientRect();
            seen.push(caret.left > box.left && caret.left < box.right);
        }
        long.scrollLeft = 0; await settle();
        return seen.join(' ');
        """)
    check(got == "200 200 0 90 true true", "a long line moves its whole block and the caret stays in sight: \(got)")
    await useSetting("toolbar", true)
    await wait(0.4)
    save(try? await wc.web.takeSnapshot(configuration: nil), out.appendingPathComponent("options.png"))

    // the row of buttons
    got = await ask("""
        const v = window.markpad.view, at = v.state.doc.toString().indexOf('akapit');
        v.dispatch({ selection: { anchor: at, head: at + 6 } });
        const bar = document.getElementById('toolbar');
        bar.querySelector('[data-cmd=bold]').click();
        return bar.querySelectorAll('button').length + ' ' + v.state.sliceDoc(at - 2, at + 10) + ' ' + bar.querySelector('button').title;
        """)
    check(got.hasPrefix("17 y **akapit** ") && got.hasSuffix("Nagłówek 1"), "formatting buttons work: \(got)")
    _ = await js(wc, "window.markpad.cmd('undo')")
    await useSetting("toolbar", false)
    check(await ask("return document.getElementById('toolbar').getBoundingClientRect().height") == "0", "the buttons go away")
    check(await until { text() == optionDocument }, "options leave the document alone")

    // what typing does: the characters go through the page, as from the keyboard
    func type(_ chars: String) async -> String {
        await ask("""
            const v = window.markpad.view, end = v.state.doc.length;
            v.focus();
            v.dispatch({ changes: { from: end, insert: '\\n\\n' }, selection: { anchor: end + 2 } });
            for (const ch of \(String(reflecting: chars))) { document.execCommand('insertText', false, ch); await new Promise((r) => setTimeout(r, 30)); }
            const got = v.state.sliceDoc(end + 2);
            v.dispatch({ changes: { from: end, to: v.state.doc.length } });
            return got;
            """)
    }
    got = await type("a **b \"c\" -- d")
    check(got == "a **b \"c\" -- d", "typing is left alone by default: \(got)")
    for key in ["pairMarks", "smartQuotes", "smartDashes"] { await useSetting(key, true) }
    got = await type("a **b** \"c\" -- d")
    check(got == "a **b** „c” – d", "marks close, quotes and dashes turn: \(got)")
    got = await ask("""
        const v = window.markpad.view, end = v.state.doc.length;
        v.dispatch({ changes: { from: end, insert: '\\n\\na ' }, selection: { anchor: end + 4 } });
        document.execCommand('insertText', false, '"');
        await new Promise((r) => setTimeout(r, 50));
        const smart = v.state.sliceDoc(end + 4);
        window.markpad.cmd('undo');
        const plain = v.state.sliceDoc(end + 4);
        v.dispatch({ changes: { from: end, to: v.state.doc.length } });
        return smart + plain;
        """)
    check(got == "„\"", "one undo gives back the straight quote: \(got)")
    for key in ["pairMarks", "smartQuotes", "smartDashes"] { await useSetting(key, false) }
    let suggest = """
        const v = window.markpad.view, end = v.state.doc.length;
        v.focus();
        v.dispatch({ changes: { from: end, insert: '\\n\\n' }, selection: { anchor: end + 2 } });
        for (const ch of ':smile') { document.execCommand('insertText', false, ch); await new Promise((r) => setTimeout(r, 40)); }
        await new Promise((r) => setTimeout(r, 500));
        const first = document.querySelector('.cm-tooltip-autocomplete li[aria-selected]')?.textContent ?? 'none';
        v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 100));
        const got = first + ' ' + v.state.sliceDoc(end + 2);
        v.dispatch({ changes: { from: end, to: v.state.doc.length } });
        return got;
        """
    got = await ask(suggest)
    check(got == "😄:smile: 😄", "emoji are suggested: \(got)")
    await useSetting("emoji", false)
    got = await ask(suggest)
    check(got.hasPrefix("none :smile"), "no emoji when switched off: \(got)")

    // copying
    let copy = """
        const v = window.markpad.view, at = v.state.doc.toString().indexOf('==ważne==');
        v.dispatch({ selection: { anchor: at, head: at + 9 } });
        const data = new DataTransfer(), event = new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true });
        v.contentDOM.dispatchEvent(event);
        return data.getData('text/plain');
        """
    check(await ask(copy) == "==ważne==", "copying takes the Markdown by default")
    await useSetting("copyMarkdown", false)
    _ = await ask(copy)
    check(await until { clipboard.string(forType: .string) == "ważne" } && clipboard.string(forType: .html)?.contains("<mark>ważne</mark>") == true,
          "copying takes the finished text: \(clipboard.string(forType: .html) ?? "-")")
    await useSetting("copyMarkdown", true)
    check(await until { text() == optionDocument }, "typing tests leave nothing behind")

    // with nothing selected
    func bare(_ kind: String) async -> String {
        await ask("""
            const v = window.markpad.view, before = v.state.doc.toString();
            v.dispatch({ selection: { anchor: before.indexOf('Trzeci') + 2 } });
            const data = new DataTransfer();
            v.contentDOM.dispatchEvent(new ClipboardEvent('\(kind)', { clipboardData: data, bubbles: true, cancelable: true }));
            const gone = before.length - v.state.doc.length;
            if (gone) window.markpad.cmd('undo');
            return JSON.stringify(data.getData('text/plain')) + gone;
            """)
    }
    let nothing = await bare("copy") + bare("cut")
    await useSetting("copyLine", true)
    let line = await bare("copy") + bare("cut")
    check(nothing == "\"\"0\"\"0" && line.contains("### Trzeci") && !line.hasSuffix("0"), "copying and cutting a whole line: \(nothing) \(line)")
    await useSetting("copyLine", false)

    // Tab in code
    let tabbed = """
        const v = window.markpad.view, at = v.state.doc.toString().indexOf('const pierwszy');
        v.focus();
        v.dispatch({ selection: { anchor: at } });
        v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true, cancelable: true }));
        const got = v.state.doc.toString().indexOf('const pierwszy') - at;
        window.markpad.cmd('undo');
        return got;
        """
    let two = await ask(tabbed)
    await useSetting("codeIndent", 2)
    got = await ask(tabbed)
    check(two == "2" && got == "8", "Tab in code: \(two), \(got)")

    // diagrams
    let diagram = """
        const v = window.markpad.view, end = v.state.doc.length;
        v.dispatch({ changes: { from: end, insert: '\\n\\n```mermaid\\ngraph TD; A-->B\\n```\\n' }, selection: { anchor: 0 } });
        v.scrollDOM.scrollTop = 1e6;
        let found = false;
        for (let i = 0; i < 40 && !found; i++) { await new Promise((r) => setTimeout(r, 100)); found = !!document.querySelector('.cm-rendered-mermaid svg'); }
        window.markpad.cmd('undo');
        return found;
        """
    let drawn = await js(wc, diagram) as? Bool
    await useSetting("mermaid", false)
    let left = await js(wc, diagram) as? Bool
    check(drawn == true && left == false, "diagrams are drawn, or left as code: \(drawn ?? false) \(left ?? true)")
    check(await until { text() == optionDocument }, "the document is as it was")

    // lists, headings, code
    await useSetting("headingStyle", 1)
    await useSetting("bullet", 1)
    await useSetting("codeLanguage", "python")
    got = await ask("""
        const v = window.markpad.view, end = v.state.doc.length;
        const make = (name) => { v.dispatch({ changes: { from: end, to: v.state.doc.length, insert: '\\n\\nabc' }, selection: { anchor: end + 3 } }); window.markpad.cmd(name); return v.state.sliceDoc(end + 2).replaceAll('\\n', '/'); };
        const got = ['h1', 'ul', 'fence'].map(make).join(' ');
        v.dispatch({ changes: { from: end, to: v.state.doc.length } });
        return got;
        """)
    check(got == "abc/=== * abc abc//```python//```", "headings, bullets and code are written as chosen: \(got)")
    got = await useSetting("codeLanguage", "zły `język`")
    check(got == "python" && Prefs.text("codeLanguage") == "python", "a bad language name is not taken: \(got)")

    // dropped files
    let pictures = folder.appendingPathComponent("zrzuty")
    try? FileManager.default.createDirectory(at: pictures, withIntermediateDirectories: true)
    let picture = pictures.appendingPathComponent("obraz.png")
    try? FileManager.default.copyItem(at: folder.appendingPathComponent("pic.png"), to: picture)
    let assets = folder.appendingPathComponent("assets")
    try? FileManager.default.createDirectory(at: assets, withIntermediateDirectories: true)
    try? Data("inny".utf8).write(to: assets.appendingPathComponent("obraz.png"))
    func drop(_ url: URL) async -> String {
        _ = await js(wc, "const v = window.markpad.view; v.dispatch({ selection: { anchor: v.state.doc.length } })")
        wc.accept([url])
        _ = await until { text() != optionDocument }
        let added = String(text().dropFirst(optionDocument.count))
        _ = await js(wc, "window.markpad.cmd('undo')")
        _ = await until { text() == optionDocument }
        return added
    }
    await useSetting("relativeImages", true)
    await useSetting("dotSlash", true)
    got = await drop(picture)
    check(got == "![obraz](./zrzuty/obraz.png)", "a path can start with ./: \(got)")
    await useSetting("imageCopy", 2)
    got = await drop(picture)
    check(got == "![obraz 2](./assets/obraz%202.png)" && FileManager.default.contentsEqual(atPath: picture.path, andPath: assets.appendingPathComponent("obraz 2.png").path)
          && (try? Data(contentsOf: assets.appendingPathComponent("obraz.png"))) == Data("inny".utf8), "a dropped image is copied, never over another file: \(got)")
    got = await drop(picture)
    check(got == "![obraz 2](./assets/obraz%202.png)" && (try? FileManager.default.contentsOfDirectory(atPath: assets.path))?.count == 2, "the same image is copied once: \(got)")
    let alias = pictures.appendingPathComponent("skrót.png")
    try? FileManager.default.createSymbolicLink(atPath: alias.path, withDestinationPath: "obraz.png")
    got = await drop(alias)
    let kind = (try? FileManager.default.attributesOfItem(atPath: assets.appendingPathComponent("skrót.png").path))?[.type] as? FileAttributeType
    check(kind == .typeRegular, "a link to a picture is copied as the picture: \(got)")
    check(imageLink(folder, from: folder, picture: false).contains("](/"), "the document's own folder gets its full path")
    await useSetting("imageCopy", 3)
    got = await drop(picture)
    check(got == "![obraz](./opcje.assets/obraz.png)", "or to a folder named after the document: \(got)")
    await useSetting("imageCopy", 0)
    await useSetting("dropMarkdown", 1)
    await useSetting("dropFolder", 1)
    got = await drop(folder.appendingPathComponent("sample.md"))
    check(got == "[sample](./sample.md)", "a dropped document can become a link: \(got)")
    got = await drop(pictures)
    check(got.hasPrefix("[zrzuty](./zrzuty"), "so can a folder: \(got)")

    // the counter, the outline, zoom
    func readingTime() -> String { wc.statsMenu().items.first { $0.title.hasPrefix("Czas") }?.title ?? "-" }
    _ = await js(wc, "const v = window.markpad.view; v.dispatch({ changes: { from: v.state.doc.length, insert: '\\n\\n' + 'słowo '.repeat(500) } })")
    _ = await until { readingTime() == "Czas czytania: 2 min" }
    let usual = readingTime()
    await useSetting("readingSpeed", 100)
    check(usual == "Czas czytania: 2 min" && readingTime() == "Czas czytania: 6 min", "reading time follows the speed: \(usual), \(readingTime())")
    _ = await js(wc, "window.markpad.cmd('undo')")
    _ = await until { text() == optionDocument }
    await useSetting("wordCount", false)
    let without = wc.counter.isHidden
    await useSetting("wordCount", true)
    check(without && !wc.counter.isHidden, "the counter goes away and comes back")

    // the tree
    let node = Node(url: folder, name: "t", isDir: true)
    node.load()
    let onlyMarkdown = node.shown.contains { $0.name == "pic.png" }
    await useSetting("markdownOnly", false)
    node.filter()
    check(!onlyMarkdown && node.shown.contains { $0.name == "pic.png" }, "the tree shows other files when asked")
    await useSetting("markdownOnly", true)
    wc.showOutline(nil)
    await useSetting("foldOutline", true)
    await wait(0.3)
    func tables(_ view: NSView) -> [NSTableView] { view.subviews.flatMap { ($0 as? NSTableView).map { [$0] } ?? tables($0) } }
    func arrows(_ view: NSView) -> [NSButton] { view.subviews.flatMap { (($0 as? NSButton).map { [$0] } ?? []) + arrows($0) } }
    if let outline = tables(wc.sidebar.view).first(where: { !($0 is NSOutlineView) && !$0.isHiddenOrHasHiddenAncestor }) {
        outline.layoutSubtreeIfNeeded()
        check(outline.numberOfRows == 3, "outline: \(outline.numberOfRows)")
        let top = outline.view(atColumn: 0, row: 0, makeIfNecessary: true)
        top.flatMap { arrows($0).first }?.performClick(nil)
        check(outline.numberOfRows == 1, "a heading folds what is under it: \(outline.numberOfRows)")
        outline.view(atColumn: 0, row: 0, makeIfNecessary: true).flatMap { arrows($0).first }?.performClick(nil)
        check(outline.numberOfRows == 3, "and unfolds it: \(outline.numberOfRows)")
    } else { check(false, "outline table") }
    await useSetting("wheelZoom", true)
    _ = await js(wc, "window.dispatchEvent(new WheelEvent('wheel', { deltaY: -60, metaKey: true, cancelable: true }))")
    check(await until { abs(wc.web.pageZoom - 1.1) < 0.01 }, "the wheel zooms: \(wc.web.pageZoom)")
    await useSetting("zoom", 100)
    check(wc.web.pageZoom == 1 && Prefs.zoom == 1, "zoom from the window: \(wc.web.pageZoom)")

    // themes
    systemIsDark = { true }
    await useSetting("darkTheme", 5)
    check(Theme.current.id == "night", "dark mode has its own theme")
    await useSetting("separateDark", false)
    check(Theme.current.id == "github", "or the one theme always")
    let off = try? await app.settings.web?.callAsyncJavaScript("document.getElementById('tab-look').click(); return document.getElementById('darkTheme').disabled", contentWorld: .page) as? Bool
    check(off == true, "a setting without effect is greyed out")
    await useSetting("lightTheme", 4)
    await wait(0.4)

    // export
    let page = out.appendingPathComponent("theme.html")
    try? await wc.export(.html, to: page)
    var html = (try? String(contentsOf: page, encoding: .utf8)) ?? ""
    check(!html.contains("Vollkorn") && html.contains("<sub>2</sub>") && html.contains("line-number"), "exports look like GitHub by default")
    await useSetting("exportTheme", 1)
    try? await wc.export(.html, to: page)
    html = (try? String(contentsOf: page, encoding: .utf8)) ?? ""
    check(html.contains("Vollkorn") && html.contains("data:font/woff2;base64,") && html.utf8.count < 1_500_000, "or like the editor, with its type inside: \(html.utf8.count)")
    try? await wc.export(.png, to: out.appendingPathComponent("theme.png"))
    check(NSImage(contentsOf: out.appendingPathComponent("theme.png")) != nil, "PNG in the theme")
    let tool = folder.appendingPathComponent("moj-pandoc")
    try? Data("#!/bin/sh\n".utf8).write(to: tool)
    try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: tool.path)
    _ = try? await app.settings.web?.callAsyncJavaScript("webkit.messageHandlers.settings.postMessage({ type: 'set', key: 'pandocPath', value: '/bin/sh' }); location.href = 'https://example.com'", contentWorld: .page)
    await wait(0.4)
    check(Prefs.text("pandocPath") == "" && app.settings.web?.url?.absoluteString == "markpad://app/settings.html", "the page cannot choose a program or go elsewhere")
    app.set("pandocPath", tool.path)
    check(findPandoc() == tool.path, "the chosen pandoc comes first")
    await wait(0.3)
    save(try? await app.settings.web?.takeSnapshot(configuration: nil), out.appendingPathComponent("settings-options.png"))

    // the export's folder, recent files, quitting
    let document = folder.appendingPathComponent("opcje.md")
    Prefs.exportFolder = pictures.path
    let beside = exportFolder(beside: document)?.lastPathComponent
    await useSetting("exportFolder", 1)
    check(beside == folder.lastPathComponent && exportFolder(beside: document)?.lastPathComponent == "zrzuty", "an export starts beside the document or where the last one went")
    DocumentController.testNoted = []
    NSDocumentController.shared.noteNewRecentDocumentURL(document)
    await useSetting("keepRecent", false)
    NSDocumentController.shared.noteNewRecentDocumentURL(document)
    check(DocumentController.testNoted == [document], "recent files are noted only when wanted")
    let stays = app.applicationShouldTerminateAfterLastWindowClosed(NSApp)
    await useSetting("quitLast", true)
    check(!stays && app.applicationShouldTerminateAfterLastWindowClosed(NSApp), "the last window can quit the program")
    await useSetting("quitLast", false)

    // new documents
    let new = MarkdownDocument()
    await useSetting("newExtension", 1)
    check(new.fileNameExtension(forType: markdownType, saveOperation: .saveOperation) == "markdown", "a new document gets the chosen extension")

    app.resetOptions()
    await wait(0.6)
    let kept = Prefs.defaults.keys.filter { (Prefs.options[$0] as? NSObject) != (Prefs.defaults[$0] as? NSObject) }
    got = await seen(".cm-subscript|.cm-numbered|.cm-indented")
    let shown = await useSetting("bullet")
    check(kept.isEmpty && got == "0,0,0" && shown == "-" && wc.web.pageZoom == 1, "everything goes back to the defaults: \(kept) \(got) \(shown)")
    got = await ask("return (window.errors ?? []).join()")
    check(text() == optionDocument && got == "", "no errors in the page, the document untouched: \(got)")

    // HTML in the text: a page until it is clicked, and nothing in it runs
    let written = """
        <p align="center"><img src="pic.png" alt="i" width="40"></p>

        # T

        <table>
          <tr><td><img src="pic.png" onerror="window.bad=1" onload="window.bad=1"></td><td><a href="second.md" id="editor" class="cm-gap">x</a></td></tr>
        </table>

        <style>body { display: none }</style><script>window.bad = 1</script>

        <div align="center">

        A <kbd>Ctrl</kbd> and <a href="second.md"><img src="pic.png"></a> <img src="none.png"> end

        </div>

        A <a href="second.md"
         title="t">split tag</a>

        <div style="display: none">hidden</div>

        last

        """
    let shownPage = await openDocument(folder.appendingPathComponent("strona.md"), written)
    let look = """
        const v = window.markpad.view, q = (s) => [...document.querySelectorAll(s)];
        const got = { caret: v.state.doc.lineAt(v.state.selection.main.head).text,
          pictures: q('.cm-rendered-html img, .cm-rendered-picture img').filter((i) => i.naturalWidth === 200).length,
          middle: (() => { const i = q('.cm-rendered-html img')[0].getBoundingClientRect(), c = v.contentDOM.getBoundingClientRect(); return i.left - c.left > 100; })(),
          safe: !window.bad && document.body.offsetHeight > 0 && q('.cm-rendered-html [id], .cm-rendered-html [class], .cm-rendered-html style, .cm-rendered-html script').length === 0,
          source: q('.cm-html-source').map((e) => e.textContent.slice(0, 5)).join(), kbd: q('.cm-content kbd').map((e) => e.textContent).join(),
          line: q('.cm-line').find((l) => l.textContent.includes('Ctrl'))?.textContent, broken: q('.cm-image-broken').map((e) => e.dataset.href).join(),
          links: q('.cm-content [data-href]:not(.cm-image-broken)').map((e) => e.dataset.href).join() };
        const cell = q('.cm-rendered-html td')[1];
        cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        got.click = v.state.doc.lineAt(v.state.selection.main.head).text + (q('.cm-rendered-html table').length ? ' closed' : ' open');
        v.dispatch({ selection: { anchor: v.state.doc.length } });
        got.back = q('.cm-rendered-html table').length;
        return JSON.stringify(got);
        """
    save(try? await shownPage.web.takeSnapshot(configuration: nil), out.appendingPathComponent("html.png"))
    let raw = String(describing: await js(shownPage, look) ?? "-")
    let seenPage = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any] ?? [:]
    let expected: [String: Any] = ["caret": "# T", "pictures": 3, "middle": true, "safe": true, "source": "<styl,<div ,</div,<div ", "kbd": "Ctrl",
                                   "broken": "none.png", "links": "second.md", "click": "<table> open", "back": 1]
    let wrong = expected.filter { "\($0.value)" != "\(seenPage[$0.key] ?? "-")" && ($0.value as? NSObject) != (seenPage[$0.key] as? NSObject) }.keys.sorted()
    check(wrong.isEmpty && shownPage.markdown?.file.text == written, "HTML is shown as a page, and nothing in it runs: \(wrong) \(raw)")
}
