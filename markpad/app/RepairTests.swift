import AppKit
import WebKit

// --selftest-ui FILE --repairs: regressions that need the real app. Quit and crash run in child processes (--child).

@MainActor
func openDocument(_ url: URL, _ content: String) async -> EditorWindowController {
    try? Data(content.utf8).write(to: url)
    openInNewWindow(url)
    func mine() -> EditorWindowController? {
        editorControllers.first { $0.markdown?.fileURL?.lastPathComponent == url.lastPathComponent }
    }
    _ = await until { mine()?.ready == true }
    await wait(1.2)
    return mine()!
}

@MainActor
private func untitled() async -> EditorWindowController {
    let before = editorControllers.map(ObjectIdentifier.init)
    _ = try? NSDocumentController.shared.openUntitledDocumentAndDisplay(true)
    func mine() -> EditorWindowController? { editorControllers.first { !before.contains(ObjectIdentifier($0)) } }
    _ = await until { mine()?.ready == true }
    await wait(1)
    return mine()!
}

private func disk(_ url: URL) -> String { String(decoding: (try? Data(contentsOf: url)) ?? Data(), as: UTF8.self) }

private func typeAtEnd(_ text: String) -> String {
    "window.markpad.view.dispatch({changes:{from: window.markpad.view.state.doc.length, insert: '\(text)'}})"
}
private let hang = "setTimeout(() => { const t = Date.now(); while (Date.now() - t < 9000); }, 0)"

func runRepairTest(_ file: URL) {
    Task { @MainActor in
        if let at = args.firstIndex(of: "--child") {
            await child(args[at + 1], file)
        } else {
            await repairs(file.deletingLastPathComponent())
        }
        check(visibleWindows.isEmpty && !NSApp.isActive, "nothing was shown on screen: \(visibleWindows)")
        print(failures == 0 ? "repair selftest passed" : "repair selftest: \(failures) failed")
        exit(failures == 0 ? 0 : 1)
    }
}

/// From the run loop, as a menu or the Dock would: called inside a main-queue job it would block that queue.
private func quit() { NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0) }

/// One life of the app that ends by quitting or being killed; the parent looks at what is left.
@MainActor
private func child(_ scenario: String, _ file: URL) async {
    switch scenario {
    case "quit", "quit-hung":
        let wc = await openDocument(file, "start\n")
        _ = await js(wc, typeAtEnd("ostatnie słowa"))
        await wait(0.5)
        if scenario == "quit-hung" {
            wc.js(hang)
        }
        // typed and quit in the same tick
        wc.js(typeAtEnd(scenario == "quit" ? " i jeszcze" : " zgubione"))
        quit()
    case "quit-empty":
        quit()
    case "quit-untitled":
        let wc = await untitled()
        wc.js(typeAtEnd("bez nazwy"))
        quit()
        await wait(4)
        print("asked \(Dialogs.seen)")
        return
    case "crash":
        let wc = await untitled()
        _ = await js(wc, typeAtEnd("tekst sprzed awarii"))
        await wait(0.5)
        wc.markdown?.autosave(withImplicitCancellability: false) { _ in }
        _ = await until { wc.markdown?.autosavedContentsFileURL.map { disk($0) == "tekst sprzed awarii" } == true }
        print("autosaved \(wc.markdown?.autosavedContentsFileURL?.path ?? "-")")
        fflush(stdout)
        kill(getpid(), SIGKILL)
    case "recover":
        await wait(3)
        let texts = editorControllers.compactMap { $0.markdown?.file.text }
        print("recovered \(texts) edited \(editorControllers.map { $0.markdown?.isDocumentEdited == true })")
        return
    default:
        break
    }
    await wait(20)
    check(false, "\(scenario): the app did not quit")
}

private func launch(_ scenario: String, _ folder: URL) -> (status: Int32, output: String, seconds: Double) {
    let home = folder.appendingPathComponent("home-\(scenario == "recover" ? "crash" : scenario)")
    try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
    let process = Process()
    process.executableURL = Bundle.main.executableURL
    process.arguments = ["--selftest-ui", folder.appendingPathComponent("\(scenario).md").path, "--child", scenario]
    process.environment = ProcessInfo.processInfo.environment.merging(
        ["CFFIXED_USER_HOME": home.path]) { $1 }
    let pipe = Pipe()
    process.standardOutput = pipe
    let start = Date()
    try? process.run()
    let output = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
    process.waitUntilExit()
    print("child \(scenario): status \(process.terminationStatus), \(output.split(separator: "\n").joined(separator: " / "))")
    return (process.terminationStatus, output, Date().timeIntervalSince(start))
}

@MainActor
private func repairs(_ folder: URL) async {
    func path(_ name: String) -> URL { folder.appendingPathComponent(name) }
    check(FileManager.default.homeDirectoryForCurrentUser.path.hasSuffix("/home"), "the test has a home of its own")

    // 3: the other delete keys
    let wc = await openDocument(path("klawisze.md"), "x\n")
    let keys = """
        const v = window.markpad.view;
        const cases = [
            ['# T\\n\\nabc', 'abc', 0, {key: 'h', ctrlKey: true}],
            ['> q', 'q', 0, {key: 'Backspace', shiftKey: true}],
            ['- a\\n- foo', 'foo', 3, {key: 'Backspace', metaKey: true}],
            ['- a\\n- foo', 'foo', 0, {key: 'Backspace', altKey: true}],
            ['## ab ##', 'ab', 2, {key: 'k', ctrlKey: true}],
            ['## ab ##', 'ab', 2, {key: 'Delete', metaKey: true}],
            ['```\\nx\\n```\\n\\ntail', 'x', 1, {key: 'd', ctrlKey: true}],
            ['```\\nx\\n```\\n\\ntail', 'x', 1, {key: 'k', ctrlKey: true}],
            ['```\\nx\\n```\\n\\ntail', 'x', 1, {key: 'Delete', altKey: true}],
            ['```\\nxy\\n```', 'xy', 0, {key: 'Backspace', metaKey: true}],
            ['T\\n===\\n\\ny', 'T', 1, {key: 'k', ctrlKey: true}],
            ['---\\na: 1\\n---\\n\\ny', 'a: 1', 0, {key: 'Backspace', altKey: true}],
            ['ab\\n\\n| a |\\n|---|\\n| 1 |', 'ab', 2, {key: 'k', ctrlKey: true}],
            ['ab cd', 'cd', 0, {key: 'Backspace', altKey: true}],
        ];
        return cases.map(([doc, needle, offset, key]) => {
            v.dispatch({changes: {from: 0, to: v.state.doc.length, insert: doc}});
            v.dispatch({selection: {anchor: doc.indexOf(needle) + offset}});
            v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {...key, bubbles: true, cancelable: true}));
            return v.state.doc.toString();
        });
        """
    let want = ["# Tabc", "q", "- a\n- ", "- a\n\nfoo", "## ab ##", "## ab ##", "```\nx\n```\n\ntail", "```\nx\n```\n\ntail",
                "```\nx\n```\n\ntail", "```\nxy\n```", "T\n===\n\ny", "---\na: 1\n---\n\ny", "ab\n\n| a |\n|---|\n| 1 |", "cd"]
    let got = await js(wc, keys) as? [String] ?? []
    for (index, expected) in want.enumerated() {
        let actual = index < got.count ? got[index] : "-"
        check(actual == expected, "delete key case \(index): \(actual.debugDescription)")
    }

    // 4: undo belongs to whatever is being typed in
    _ = await js(wc, "window.markpad.view.dispatch({changes:{from:0, to: window.markpad.view.state.doc.length, insert:'dokument'}})")
    await wait(0.8)
    _ = await js(wc, typeAtEnd(" zmieniony"))
    await wait(0.3)
    let undo = NSMenuItem(), redo = NSMenuItem()
    undo.representedObject = "undo"
    redo.representedObject = "redo"
    wc.showSearch(nil)
    wc.sidebar.search.setScope(folder)  // typing searches: never the user's own files
    let field = wc.sidebar.search.field
    let other = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 200, height: 50), styleMask: [.titled], backing: .buffered, defer: false)
    hide(other)
    let otherField = NSTextField(frame: NSRect(x: 0, y: 0, width: 200, height: 22))
    other.contentView?.addSubview(otherField)
    other.delegate = wc
    for (target, name, place) in [(field, "sidebar field", wc.window!), (otherField, "field in another window", other as NSWindow)] {
        keyWindow = { place }
        place.makeFirstResponder(target)
        (target.currentEditor() as? NSTextView)?.insertText("abc", replacementRange: NSRange(location: NSNotFound, length: 0))
        await wait(0.3)
        wc.webCmd(undo)
        await wait(0.3)
        check(target.currentEditor()?.string == "" && wc.markdown?.file.text == "dokument zmieniony",
              "undo in a \(name): \(target.currentEditor()?.string.debugDescription ?? "-"), document \(wc.markdown?.file.text ?? "")")
        wc.webCmd(redo)
        await wait(0.3)
        check(target.currentEditor()?.string == "abc", "redo in a \(name)")
    }
    keyWindow = { wc.window }
    wc.window?.makeFirstResponder(wc.web)
    wc.webCmd(undo)
    await wait(0.5)
    check(wc.markdown?.file.text != "dokument zmieniony", "undo in the editor still undoes the document")
    wc.showFiles(nil)

    wc.markdown?.updateChangeCount(.changeCleared)
    wc.markdown?.close()

    // 11: the web process dies with unsaved text
    let dying = await untitled()
    _ = await js(dying, typeAtEnd("niezapisane"))
    await wait(0.3)
    let edited = dying.markdown?.isDocumentEdited
    // this view's own content process, killed as a crash would
    if let pid = dying.web.value(forKey: "_webProcessIdentifier") as? pid_t, pid > 0 { kill(pid, SIGKILL) }
    _ = await until { !dying.ready }
    _ = await until { dying.ready }
    await wait(1)
    let reloaded = await js(dying, "return window.markpad.getText()") as? String
    check(reloaded == "niezapisane" && edited == true && dying.markdown?.isDocumentEdited == true,
          "a killed web process reloads the unsaved text, still edited: \(reloaded ?? "-") \(edited == true) \(dying.markdown?.isDocumentEdited == true)")
    dying.markdown?.updateChangeCount(.changeCleared)
    dying.markdown?.close()

    // 12: reload after an outside change
    let long = (1...200).map { "wiersz \($0)" }.joined(separator: "\n\n") + "\n"
    let calm = await openDocument(path("zewnatrz.md"), long)
    _ = await js(calm, "const v = window.markpad.view; v.dispatch({selection:{anchor: 900}}); v.scrollDOM.scrollTop = 1500; v.contentDOM.blur()")
    await wait(0.5)
    let top = "const v = window.markpad.view; return v.state.doc.lineAt(v.lineBlockAtHeight(v.scrollDOM.scrollTop).from).number"
    let before = await js(calm, top) as? Int ?? 0
    try? Data((long + "dopisane\n").utf8).write(to: path("zewnatrz.md"))
    await wait(3)
    let place = await js(calm, "const v = window.markpad.view; return [v.state.doc.toString().endsWith('dopisane\\n'), v.state.selection.main.head, document.activeElement === v.contentDOM].join()") as? String
    let after = await js(calm, top) as? Int ?? 0
    check(before > 30 && abs(after - before) <= 1 && place == "true,900,false", "reload keeps caret, scroll and focus: line \(before) -> \(after), \(place ?? "-")")
    _ = await js(calm, "window.markpad.view.focus()")
    try? Data("krótko\n".utf8).write(to: path("zewnatrz.md"))
    await wait(3)
    let clamped = await js(calm, "const v = window.markpad.view; return [v.state.selection.main.head, document.activeElement === v.contentDOM].join()") as? String
    check(clamped == "7,true", "caret clamped, focus stays with the editor: \(clamped ?? "-")")
    calm.markdown?.close()

    // 9: closing while the last keystrokes are still on their way
    let quick = await openDocument(path("zamknij.md"), "start\n")
    quick.js(typeAtEnd("ostatnie słowa"))
    quick.window?.performClose(nil)
    check(await until { !editorControllers.contains { $0 === quick } } && disk(path("zamknij.md")) == "start\nostatnie słowa",
          "close right after typing saves it: \(disk(path("zamknij.md")).debugDescription)")
    let fresh = await untitled()
    Dialogs.seen = []
    fresh.js(typeAtEnd("bez nazwy"))
    fresh.window?.performClose(nil)
    await wait(2)
    check(!Dialogs.seen.isEmpty && editorControllers.contains { $0 === fresh } && fresh.markdown?.file.text == "bez nazwy",
          "closing untitled text right after typing asks: \(Dialogs.seen)")
    fresh.markdown?.updateChangeCount(.changeCleared)
    fresh.markdown?.close()
    let stuck = await openDocument(path("zawieszony.md"), "start\n")
    _ = await js(stuck, typeAtEnd("doszło"))
    await wait(0.3)
    stuck.js(hang)
    await wait(0.3)
    let start = Date()
    stuck.window?.performClose(nil)
    _ = await until { !editorControllers.contains { $0 === stuck } }
    let took = Date().timeIntervalSince(start)
    check(took > 2.5 && took < 6 && disk(path("zawieszony.md")) == "start\ndoszło", "a hung web process delays closing 3 s, no more: \(took)")

    // a file deleted by another program: the window may hold the last copy
    let lost = await openDocument(path("zniknie.md"), "ostatnia kopia\n")
    try? FileManager.default.removeItem(at: path("zniknie.md"))
    Dialogs.seen = []
    lost.window?.performClose(nil)
    await wait(1)
    let stays = editorControllers.contains { $0 === lost } && disk(path("zniknie.md")).isEmpty
    check(stays && Dialogs.seen == ["Pliku „zniknie.md” nie ma już na dysku. Zachować go ponownie? | Zachowaj | Nie zachowuj | Anuluj"],
          "closing a document deleted outside asks: \(stays) \(Dialogs.seen)")
    Dialogs.answer = "Zachowaj"
    lost.window?.performClose(nil)
    check(await until { !editorControllers.contains { $0 === lost } } && disk(path("zniknie.md")) == "ostatnia kopia\n", "and can bring the file back")
    let dropped = await openDocument(path("zniknie.md"), "ostatnia kopia\n")
    try? FileManager.default.removeItem(at: path("zniknie.md"))
    Dialogs.answer = "Nie zachowuj"
    dropped.window?.performClose(nil)
    check(await until { !editorControllers.contains { $0 === dropped } } && disk(path("zniknie.md")).isEmpty, "or let it go")
    Dialogs.answer = "Anuluj"

    // 8: the document that replaces a trashed one
    let trashed = await openDocument(path("kosz.md"), "do kosza\n")
    let bin = path("bin")
    try? FileManager.default.createDirectory(at: bin, withIntermediateDirectories: true)
    recycleFile = { url, done in
        do { try FileManager.default.moveItem(at: url, to: bin.appendingPathComponent(url.lastPathComponent)); done(nil) } catch { done(error) }
    }
    // through a link to the folder: the same file under another name
    let alias = path("skrót")
    try? FileManager.default.createSymbolicLink(at: alias, withDestinationURL: path("kosz.md").deletingLastPathComponent())
    trashed.sidebar.moveToTrash(alias.appendingPathComponent("kosz.md"))
    check(await until { trashed.markdown != nil && trashed.markdown?.fileURL == nil }, "trashing leaves an untitled document")
    await wait(1.5)
    _ = await js(trashed, typeAtEnd("po koszu"))
    await wait(0.5)
    check(trashed.markdown?.fileType == markdownType, "it has a type: \(trashed.markdown?.fileType ?? "-")")
    var failure: Error?
    trashed.markdown?.autosave(withImplicitCancellability: false) { failure = $0 }
    check(await until { trashed.markdown?.autosavedContentsFileURL.map { disk($0) == "po koszu" } == true },
          "text typed there autosaves: \(failure?.localizedDescription ?? "")")
    trashed.markdown?.save(to: path("po-koszu.md"), ofType: trashed.markdown?.fileType ?? "", for: .saveAsOperation) { failure = $0 }
    check(await until { disk(path("po-koszu.md")) == "po koszu" }, "and can be saved: \(failure?.localizedDescription ?? "")")
    trashed.markdown?.close()

    // plain text: shown and saved as it is, until the file becomes Markdown
    let note = "# nie nagłówek\r\n**gwiazdki** i `kod`\r\n"
    let plain = await openDocument(path("notatka.txt"), note)
    let shape = "return [!!document.querySelector('.cm-live, .cm-h1'), document.querySelector('.cm-content').innerText.includes('**gwiazdki** i `kod`')].join()"
    var shown = await js(plain, shape) as? String
    check(shown == "false,true", ".txt shows its characters: \(shown ?? "-")")
    plain.js("window.markpad.cmd('bold')")
    _ = await js(plain, typeAtEnd("koniec"))
    await wait(0.5)
    plain.markdown?.save(nil)
    check(await until { disk(path("notatka.txt")) == note + "koniec" }, ".txt is saved as it was, formatting commands do nothing: \(disk(path("notatka.txt")).debugDescription)")
    try? await plain.export(.bare, to: path("notatka.html"))
    let page = disk(path("notatka.html"))
    check(page.contains("# nie nagłówek") && page.contains("**gwiazdki**") && !page.contains("<h1"), ".txt is exported as it is")
    plain.open(path("klawisze.md"))
    _ = await until { plain.markdown?.fileURL?.lastPathComponent == "klawisze.md" }
    await wait(1)
    shown = await js(plain, "return String(!!document.querySelector('.cm-live'))") as? String
    check(shown == "true", "a Markdown file in the same window is live again")
    plain.open(path("notatka.txt"))
    check(await until { plain.markdown?.fileURL?.lastPathComponent == "notatka.txt" }, ".txt opens in the same window")
    await wait(1)
    let renamed = path("notatka.md")
    try? await plain.markdown?.move(to: renamed)
    await wait(1)
    shown = await js(plain, "return String(!!document.querySelector('.cm-h1'))") as? String
    check(shown == "true" && plain.markdown?.fileURL?.lastPathComponent == "notatka.md", "renamed to .md it becomes Markdown: \(shown ?? "-")")
    check(plain.markdown?.fileType == markdownType && plain.markdown?.fileNameExtension(forType: markdownType, saveOperation: .saveAsOperation) == "md",
          "and so does the type the save panel goes by: \(plain.markdown?.fileType ?? "-")")
    // Save As to the other kind
    let copied = path("notatka-kopia.txt")
    if let note = plain.markdown {
        let failed: Error? = await withCheckedContinuation { done in note.save(to: copied, ofType: markdownType, for: .saveAsOperation) { done.resume(returning: $0) } }
        await wait(0.5)
        check(failed == nil && note.fileType == plainType && note.isPlain, "Save As .txt makes it text for the save panel too: \(note.fileType ?? "-")")
        let bold = NSMenuItem(title: "", action: #selector(EditorWindowController.webCmd(_:)), keyEquivalent: "")
        bold.representedObject = "bold"
        let undo = NSMenuItem(title: "", action: #selector(EditorWindowController.webCmd(_:)), keyEquivalent: "")
        undo.representedObject = "undo"
        check(!plain.validateMenuItem(bold) && plain.validateMenuItem(undo), "in text the Markdown commands are off, Undo stays")
    }
    let site = path("strona.HTML"), html = Data("<p>a</p>\n".utf8)
    try? html.write(to: site)
    plain.open(site)
    _ = await until { plain.markdown?.fileURL?.lastPathComponent == "strona.HTML" }
    await wait(0.5)
    var refused = false
    do { try await plain.export(.html, to: path("strona.html")) } catch { refused = true }
    check(refused && (try? Data(contentsOf: site)) == html, "a page is never exported onto itself, whatever the case of its extension")
    try? Data([0x89, 0x50, 0x4e, 0x47]).write(to: path("obraz.png"))
    // code: its language by the name, its own indentation, the file's rights kept
    let script = path("skrypt.py")
    try? Data("def f():\n    return 1\n".utf8).write(to: script)
    try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: script.path)
    plain.open(script)
    _ = await until { plain.markdown?.fileURL?.lastPathComponent == "skrypt.py" }
    await wait(1.5)
    shown = await js(plain, "return [!!document.querySelector('.tok-keyword'), !!document.querySelector('.cm-lineNumbers'), !!document.querySelector('.cm-live')].join()") as? String
    check(shown == "true,true,false", "code has colours and line numbers: \(shown ?? "-")")
    _ = await js(plain, """
        const v = window.markpad.view;
        v.dispatch({changes: {from: v.state.doc.length, insert: 'def g():'}, selection: {anchor: v.state.doc.length + 8}});
        v.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', keyCode: 13, bubbles: true, cancelable: true}));
        v.dispatch(v.state.replaceSelection('pass'));
        """)
    await wait(0.5)
    plain.markdown?.save(nil)
    check(await until { disk(script) == "def f():\n    return 1\ndef g():\n    pass" }, "Enter indents as the language does: \(disk(script).debugDescription)")
    check((try? FileManager.default.attributesOfItem(atPath: script.path))?[.posixPermissions] as? Int == 0o755, "a script stays executable")
    check(plain.markdown?.fileNameExtension(forType: plainType, saveOperation: .saveAsOperation) == "py", "a copy keeps the extension")
    let copy = try? plain.markdown?.duplicate() as? MarkdownDocument
    if let copy, let twin = copy.windowControllers.first as? EditorWindowController {
        await wait(2)
        shown = await js(twin, "return [!!document.querySelector('.tok-keyword'), !!document.querySelector('.cm-live')].join()") as? String
        check(shown == "true,false" && copy.fileURL == nil
              && copy.fileNameExtension(forType: plainType, saveOperation: .saveAsOperation) == "py", "a duplicate of code is code: \(shown ?? "-")")
        copy.updateChangeCount(.changeCleared)
        copy.close()
    } else { check(false, "duplicate") }
    let codeBefore = plain.markdown?.file.text
    plain.accept([path("obraz.png")])
    await wait(0.5)
    check(plain.markdown?.file.text == codeBefore, "a picture dropped on code writes nothing into it")
    let typed = await openDocument(path("typy.ts"), "const a: number = 1\n")
    check(typed.markdown?.isPlain == true, ".ts opens as code, not as a video")
    typed.markdown?.close()
    plain.markdown?.close()

    // 7: large files
    let paragraph = String(repeating: "zdanie z **pogrubieniem** i `kodem`. ", count: 8) + "\n\n"
    let table = "| a | b |\n|---|---|\n| 1 | 2 |\n\n"
    func document(_ size: Int) -> String {
        "# Duży\n\n" + String(repeating: paragraph, count: size / paragraph.utf16.count)
    }
    let huge = await openDocument(path("ogromny.md"), table + document(1_100_000))
    let source = NSMenuItem(title: "", action: #selector(EditorWindowController.webCmd(_:)), keyEquivalent: "")
    source.representedObject = "source"
    let mode = "return [!!document.querySelector('.cm-raw'), !!document.querySelector('.cm-atomic-table')].join()"
    huge.js("window.markpad.cmd('source')")
    var looks = await js(huge, mode) as? String
    check(looks == "true,false" && !huge.validateMenuItem(source) && !huge.bigNote.isHidden, "a huge file opens as source, live mode disabled: \(looks ?? "-")")
    huge.open(path("klawisze.md"))
    _ = await until { huge.markdown?.fileURL?.lastPathComponent == "klawisze.md" }
    await wait(1)
    looks = await js(huge, "return String(!!document.querySelector('.cm-raw'))") as? String
    check(looks == "false" && huge.validateMenuItem(source) && huge.bigNote.isHidden, "a small one is live again")
    huge.markdown?.close()

    // typing time, and a cell edit while the parser is behind
    for size in [300_000, 900_000] {
        let big = await openDocument(path("perf-\(size).md"), document(size))
        await wait(2)
        let time = await js(big, """
            const v = window.markpad.view, times = [];
            for (let i = 0; i < 30; i++) {
                const at = performance.now();
                v.dispatch({changes: {from: 20, insert: 'a'}, selection: {anchor: 21}, userEvent: 'input.type'});
                times.push(performance.now() - at);
                await new Promise(r => setTimeout(r, 30));
            }
            times.sort((a, b) => a - b);
            return 'median ' + times[15].toFixed(1) + ' ms, max ' + times[29].toFixed(1) + ' ms';
            """) as? String
        print("PERF keystroke at \(size) characters: \(time ?? "-")")
        big.markdown?.updateChangeCount(.changeCleared)
        big.markdown?.close()
    }
    // 9 and 10: separate lives of the app
    var result = launch("quit", folder)
    check(result.status == 0 && disk(path("quit.md")) == "start\nostatnie słowa i jeszcze", "quit right after typing: \(disk(path("quit.md")).debugDescription)")
    result = launch("quit-hung", folder)
    check(result.status == 0 && result.seconds < 15 && disk(path("quit-hung.md")).hasPrefix("start\nostatnie słowa"),
          "quit with a hung web process ends in \(result.seconds) s")
    result = launch("quit-empty", folder)
    check(result.status == 0 && result.seconds < 10, "quit with no document at all")
    result = launch("quit-untitled", folder)
    check(result.status == 0 && result.output.contains("asked [") && !result.output.contains("asked []"), "quit with fresh untitled text asks")
    result = launch("crash", folder)
    check(result.status == SIGKILL && result.output.contains("autosaved /") && result.output.contains("home-crash"), "killed after autosave, in a private home")
    result = launch("recover", folder)
    check(result.status == 0 && result.output.contains("recovered [\"tekst sprzed awarii\"] edited [true]"), "the untitled text is back after a crash")
}
