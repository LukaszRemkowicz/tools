import AppKit
import WebKit

// --selftest-ui FILE --themes: the strip with the counter and its buttons, and the six themes.

private let themeDocument = """
    # Nagłówek pierwszy

    Zażółć gęślą jaźń, ZAŻÓŁĆ GĘŚLĄ JAŹŃ, **pogrubienie**, *kursywa*, `kod` i [odnośnik](https://example.com).

    ## Nagłówek drugi

    - punkt listy
    - [ ] zadanie do zrobienia
    - [x] zadanie zrobione

    > Cytat: pchnąć w tę łódź jeża lub ośm skrzyń fig.

    ### Nagłówek trzeci

    ```js
    const liczba = 42; // komentarz
    function f(x) { return "napis" + x; }
    ```

    | Kolumna | Wartość |
    |---|---|
    | żółw | 1 |
    | łoś | 2 |

    #### Nagłówek czwarty

    ---

    Koniec.

    """

/// Saves the window as the screen would show it and checks that the page's text is really there.
@MainActor
private func picture(_ wc: EditorWindowController, _ url: URL) async {
    guard let window = wc.window, let shot = photograph(window) else { return check(false, "no picture of \(url.lastPathComponent)") }
    try? shot.representation(using: .png, properties: [:])?.write(to: url)
    let scale = CGFloat(shot.pixelsWide) / window.frame.width
    let page = wc.web.convert(wc.web.bounds, to: nil)
    let top = CGFloat(shot.pixelsHigh) - page.maxY * scale
    func color(_ x: CGFloat, _ y: CGFloat) -> NSColor? { shot.colorAt(x: Int(page.minX * scale + x), y: Int(top + y)) }
    guard let empty = color(8, 8) else { return check(false, "no page in \(url.lastPathComponent)") }
    var ink = 0
    for x in stride(from: CGFloat(8), to: page.width * scale - 8, by: 5) {
        for y in stride(from: CGFloat(8), to: page.height * scale - 8, by: 5) {
            guard let c = color(x, y) else { continue }
            if abs(c.redComponent - empty.redComponent) + abs(c.greenComponent - empty.greenComponent) > 0.4 { ink += 1 }
        }
    }
    check(ink > 200, "the text is visible in \(url.lastPathComponent): \(ink)")
}

/// The PL | EN switch: at once, with no Polish left, and back again.
@MainActor
private func languages(_ app: AppDelegate, _ wc: EditorWindowController, _ out: URL) async {
    func titles(_ menu: NSMenu?) -> [String] { (menu?.items ?? []).flatMap { [$0.title] + titles($0.submenu) } }
    func texts(_ view: NSView?) -> [String] {
        guard let view else { return [] }
        var own = [view.toolTip ?? "", view.accessibilityLabel() ?? ""]
        if let popup = view as? NSPopUpButton { own += popup.itemTitles } else if let button = view as? NSButton { own.append(button.title) }
        if let field = view as? NSTextField { own += [field.stringValue, field.placeholderString ?? ""] }
        if let tabs = view as? NSSegmentedControl { own += (0..<tabs.segmentCount).map { tabs.label(forSegment: $0) ?? "" } }
        return own + (view is NSSearchField ? [] : view.subviews.flatMap(texts))
    }
    func all() -> [String] {
        titles(NSApp.mainMenu) + texts(app.settings.window?.contentView) + [app.settings.window?.title ?? ""]
            + texts(app.about.window?.contentView) + [app.about.window?.title ?? "", system()]
            + texts(wc.strip) + texts(wc.sidebar.search) + texts(wc.sidebar.view).filter { ["Files", "Pliki", "Hidden", "Ukryte"].contains($0) } + titles(wc.statsMenu())
    }
    // words macOS chooses itself: an unnamed document, an error, undo
    func system() -> String {
        [MarkdownDocument().displayName, CocoaError(.fileReadNoPermission, userInfo: [NSFilePathErrorKey: "/a.md"]).localizedDescription, UndoManager().undoMenuItemTitle].joined(separator: "|")
    }
    func click(_ segment: Int) async {
        wc.language.selectedSegment = segment
        wc.language.sendAction(wc.language.action, to: wc.language.target)
        await wait(0.5)
    }
    func page() async -> String {
        await js(wc, """
            const { view } = window.markpad;
            window.markpad.cmd('find');
            await new Promise(r => setTimeout(r, 200));
            const field = document.querySelector('.cm-search input');
            return document.documentElement.lang + ' ' + field?.placeholder;
            """) as? String ?? "-"
    }
    /// Every section of the settings window.
    func settingsText() async -> String {
        (try? await app.settings.web?.callAsyncJavaScript("""
            return [...document.querySelectorAll('nav button')].map((b) => b.id).map((id) => {
                document.getElementById(id).click();
                return document.body.innerText + [...document.querySelectorAll('input')].map((i) => i.placeholder).join(' ');
            }).join('\\n');
            """, contentWorld: .page) as? String) ?? "-"
    }
    app.showSettings(nil)
    _ = await until { app.settings.ready }
    await wait(0.3)
    let polishSettings = await settingsText()
    let before = all(), text = wc.markdown?.file.text, windows = titles(NSApp.windowsMenu)
    let polishPage = await page()
    await click(1)
    let after = all()
    let left = after.filter { $0.range(of: "[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]|Plik|Okno|Widok|Motyw|Kopiuj|Ustawienia|Szukaj|Wersja|Programista|Cofnij|nazwy|Emoji i|Kontakty|Przenie", options: .regularExpression) != nil }
    check(before.filter { $0 == "Udostępnij" || $0 == "Ostatnio otwarte" || $0 == "Otwórz ostatnie" }.count == 2
          && ["Share", "Revert To", "Start Dictation…"].allSatisfy(after.contains), "one list of recent files, and what macOS added follows too")
    check(left.isEmpty && after.count == before.count && ["Settings…", "Settings", "Outline", "Hidden", "Files"].allSatisfy(after.contains),
          "English has no Polish left: \(left) \(before.count) \(after.count)")
    check(wc.counter.title.hasSuffix(" words "), "English counter: \(wc.counter.title)")
    let englishPage = await page(), englishSettings = await settingsText()
    check(polishSettings.contains("Rozmiar tekstu") && englishSettings.contains("Text size") && englishSettings.contains("Restore the defaults")
          && englishSettings.range(of: "[ąćęłńóśźż]|Pliki|Edytor|Obrazy", options: .regularExpression) == nil, "the open settings follow the switch")
    check(polishPage == "pl Znajdź" && englishPage == "en Find", "the page follows: \(polishPage), \(englishPage)")
    check(titles(NSApp.windowsMenu).count == windows.count, "the Window menu still lists the windows: \(windows) \(titles(NSApp.windowsMenu))")
    await picture(wc, out.appendingPathComponent("window-english.png"))
    await click(0)
    _ = await js(wc, "document.querySelector('.cm-search [name=close]')?.click()")
    func plain(_ words: [String]) -> [String] { words.map { $0.replacingOccurrences(of: "\u{a0}", with: " ") } }
    let back = plain(all())
    check(back == plain(before), "and back to Polish: \(Set(back).symmetricDifference(plain(before)))")
    check(wc.markdown?.file.text == text && wc.markdown?.isDocumentEdited == false, "the switch leaves the document alone")
}

/// A double click on the bar fills the screen and goes back; the next window opens as this one was left.
@MainActor
private func frames(_ wc: EditorWindowController, _ folder: URL) async {
    guard let window = wc.window as? EditorWindow else { return check(false, "editor window") }
    func click(_ point: NSPoint) async {
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            guard let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                 windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 2, pressure: 1) else { continue }
            window.sendEvent(event)
        }
        await wait(0.3)
    }
    let area = screenArea(window), small = NSRect(x: area.minX + 100, y: area.minY + 60, width: 900, height: 640)
    let bars = { [("title bar", NSPoint(x: window.frame.width / 2, y: window.frame.height - 5)),
                  ("strip", wc.strip.convert(NSPoint(x: 20, y: 16), to: nil))] }
    for n in 0..<2 {
        window.setFrame(small, display: true)
        await click(bars()[n].1)
        check(window.frame == area && !window.styleMask.contains(.fullScreen), "double click on the \(bars()[n].0) fills the screen: \(window.frame)")
        await click(bars()[n].1)
        check(window.frame == small, "and another one goes back: \(window.frame)")
    }
    await click(wc.web.convert(NSPoint(x: 300, y: 200), to: nil))
    check(window.frame == small, "a double click in the text changes nothing")
    window.zoom(nil)
    await wait(0.3)
    check(window.frame == area, "the Zoom command does the same: \(window.frame)")
    window.setFrame(small, display: true)
    let next = await openDocument(folder.appendingPathComponent("okno.md"), "tekst\n")
    check(next.window?.frame.size == small.size, "a new window has the last size: \(next.window?.frame ?? .zero)")
    next.markdown?.close()
    Prefs.windowFrame = "\(Int(area.minX) + 140) \(Int(area.minY) - 51) 1512 949 0 0 1512 949 "
    window.restore(Prefs.windowFrame)
    check(window.frame == area, "a saved frame off the screen comes back onto it: \(window.frame)")
    window.setFrame(NSRect(x: area.minX, y: area.minY, width: 1100, height: 780), display: true)
}

func runThemeTest(_ file: URL) {
    Task { @MainActor in
        await themes(file.deletingLastPathComponent())
        check(visibleWindows.isEmpty && !NSApp.isActive, "nothing was shown on screen: \(visibleWindows)")
        print(failures == 0 ? "theme selftest passed" : "theme selftest: \(failures) failed")
        exit(failures == 0 ? 0 : 1)
    }
}

@MainActor
private func themes(_ folder: URL) async {
    guard let app = NSApp.delegate as? AppDelegate else { return check(false, "app delegate") }
    var dark = false
    systemIsDark = { dark }
    Prefs.darkTheme = "night"
    app.applyTheme()
    let out = ProcessInfo.processInfo.environment["MARKPAD_SNAPSHOTS"].map { URL(fileURLWithPath: $0) } ?? folder
    let wc = await openDocument(folder.appendingPathComponent("motywy.md"), themeDocument)
    await wait(1.5)
    guard let window = wc.window, let pane = wc.strip.superview else { return check(false, "window") }
    let buttons = [wc.plus, wc.appearanceButton, wc.sidebarButton, wc.outlineButton]

    // the version, from package.json through build_macos.sh
    let known = Set(NSApp.windows.map(ObjectIdentifier.init))
    app.showAbout(nil)
    let about = NSApp.windows.first { !known.contains(ObjectIdentifier($0)) }
    if let about { hide(about) }
    func texts(_ view: NSView?) -> [String] {
        [(view as? NSTextField)?.stringValue, (view as? NSTextView)?.string].compactMap { $0 } + (view?.subviews ?? []).flatMap(texts)
    }
    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "-"
    let shown = texts(about?.contentView)
    check(version.range(of: "^\\d+\\.\\d+\\.\\d+$", options: .regularExpression) != nil && shown.contains { $0.contains(version) && !$0.contains("(") }
          && shown.contains("Programista: Lukasz Remkowicz"), "About shows version \(version) and the author: \(shown)")
    about?.close()

    // the strip and what is in it
    func strip(_ when: String) {
        pane.layoutSubtreeIfNeeded()
        let frames = buttons.map(\.frame), counter = wc.counter.frame
        check(wc.strip.frame.height == 32 && wc.strip.frame.width == pane.bounds.width && wc.strip.frame.maxY == pane.bounds.height
              && wc.web.frame.maxY == wc.strip.frame.minY && buttons.allSatisfy { $0.superview === wc.strip && !$0.isHidden }
              && frames[0].maxX == wc.strip.bounds.width - 12 && zip(frames, frames.dropFirst()).allSatisfy { $1.maxX == $0.minX - 12 }
              && frames[3].minX >= 0 && wc.counter.isHidden == (wc.strip.bounds.width < 560)
              && wc.language.frame.maxX == frames[3].minX - 12 && wc.language.frame.minX >= 0
              && (wc.counter.isHidden || (counter.maxX == wc.language.frame.minX - 12 && counter.minX >= 0)),
              "strip \(when): \(wc.strip.frame.width) buttons \(frames.map(\.minX)) counter \(wc.counter.isHidden ? "hidden" : "\(counter)")")
    }
    strip("at full width")
    check(window.titlebarAccessoryViewControllers.allSatisfy { $0 === wc.bigNote }, "nothing of ours in the title bar")
    let names = ["Nowy dokument (⌘T)", "Wygląd", "Pokaż lub ukryj panel boczny (⇧⌘L)", "Spis treści (⌃⌘1)"]
    check(buttons.map(\.toolTip) == names && buttons.map { $0.accessibilityLabel() } == names
          && buttons.allSatisfy { $0.image != nil && $0.action != nil }, "tooltips, labels and symbols")
    check(window.titlebarAppearsTransparent && window.titlebarSeparatorStyle == .none, "the title bar is part of the page")

    // counter
    check([1, 2, 4, 5, 12, 14, 21, 22, 104, 112].map { plural($0, "słowo", "słowa", "słów") }
          == ["słowo", "słowa", "słowa", "słów", "słów", "słów", "słów", "słowa", "słowa", "słów"], "Polish plural forms")
    var long = Counts(); long.words = 383
    check(Stat.time.value(Counts()) == "< 1 min" && Stat.time.value(long) == "2 min", "reading time rounds up")
    func rows() -> [NSMenuItem] { wc.statsMenu().items.filter { $0.action != nil } }
    func number(_ title: String) -> Int { Int(rows().first { $0.title.hasPrefix(title + ": ") }?.title.split(separator: " ").last ?? "") ?? -1 }
    let words = number("Słowa"), chars = number("Znaki"), solid = number("Znaki bez spacji")
    check(rows().count == 5 && words > 40 && solid > 0 && chars > solid && chars < themeDocument.count
          && wc.counter.title.hasPrefix("\(words) sł"), "counter counts the visible text: \(rows().map(\.title)) \(wc.counter.title)")
    check(rows().filter { $0.state == .on }.map(\.title) == ["Słowa: \(words)"], "words are the default, checked")
    _ = await js(wc, """
        const v = window.markpad.view, at = v.state.doc.toString().indexOf('Zażółć');
        v.dispatch({selection: {anchor: at, head: at + 'Zażółć gęślą'.length}});
        """)
    check(await until { wc.counter.title == "2 z \(words) słów " }, "a selection is counted: \(wc.counter.title)")
    check(rows().count == 10 && rows()[5].title == "Słowa: 2" && rows()[6].title == "Znaki: 12" && rows()[7].title == "Znaki bez spacji: 11",
          "the menu has the selection too: \(rows().map(\.title))")
    await picture(wc, out.appendingPathComponent("window-selection-light.png"))
    // the heading with the caret shows its level in the margin
    let levels = await js(wc, """
        const v = window.markpad.view, seen = [], tall = () => document.querySelector('.cm-content').offsetHeight, before = tall();
        for (const name of ['Nagłówek pierwszy', 'Nagłówek trzeci', 'Nagłówek czwarty', 'Koniec']) {
            v.dispatch({selection: {anchor: v.state.doc.toString().indexOf(name) + 3}});
            await new Promise(r => setTimeout(r, 100));
            seen.push([...document.querySelectorAll('.cm-line')].map(l => getComputedStyle(l, '::before').content).filter(c => /h\\d/.test(c)).join('+') || '-');
        }
        v.dispatch({selection: {anchor: v.state.doc.toString().indexOf('Nagłówek trzeci') + 3}});
        const room = document.querySelector('.cm-here').getBoundingClientRect().left - 18;
        return seen.join(' ') + (room >= 0 ? '' : ' cut off') + (tall() === before ? '' : ' moved');
        """) as? String
    check(levels == "- \"h3\" \"h4\" -", "heading levels beside the caret: \(levels ?? "script failed")")
    await wait(0.3)
    await picture(wc, out.appendingPathComponent("window-level.png"))
    dark = true
    app.applyTheme()
    await wait(1)
    await picture(wc, out.appendingPathComponent("window-selection-dark.png"))
    dark = false
    app.applyTheme()
    _ = await js(wc, "window.markpad.view.dispatch({selection: {anchor: 0}})")
    check(await until { wc.counter.title.hasPrefix("\(words) sł") }, "the selection goes away: \(wc.counter.title)")
    var menu = wc.statsMenu()
    menu.performActionForItem(at: menu.items.firstIndex { $0.title.hasPrefix("Znaki: ") }!)
    check(Prefs.stat == .chars && wc.counter.title.hasPrefix("\(chars) znak")
          && rows().filter { $0.state == .on }.map(\.title) == ["Znaki: \(chars)"], "the chosen row is shown and kept: \(wc.counter.title)")
    menu = wc.statsMenu()
    menu.performActionForItem(at: menu.items.firstIndex { $0.title.hasPrefix("Słowa: ") }!)
    app.toggleWordCount(nil)
    check(wc.counter.isHidden, "statistics off: no counter")
    app.toggleWordCount(nil)
    strip("with statistics on again")

    // the sidebar and the outline, each with its button
    func outline() async -> Bool { await js(wc, "return !document.getElementById('outline').hidden") as? Bool ?? false }
    let closed = await outline()
    wc.outlineButton.performClick(nil)
    await wait(0.5)
    let opened = await outline()
    check(!closed && opened && wc.outlineButton.isOn && wc.sidebar.tab == 0, "outline button opens the outline beside the text, the tree stays: \(closed) \(opened)")
    await picture(wc, out.appendingPathComponent("window-outline.png"))
    wc.outlineButton.performClick(nil)
    await wait(0.5)
    check(await !outline() && !wc.outlineButton.isOn && wc.sidebarButton.isOn, "and closes it")
    if let list = wc.sidebar.tree.enclosingScrollView {
        check(list.frame.minX == 8 && wc.sidebar.filters.frame.minX == 12 && abs(list.frame.maxX - wc.sidebar.view.bounds.width) < 1,
              "the tree keeps off the window's edge, the checkboxes in line with it: \(list.frame) \(wc.sidebar.filters.frame)")
    }
    wc.sidebarButton.performClick(nil)
    check(await until { Prefs.sidebarHidden && !wc.sidebarButton.isOn }, "sidebar button hides the panel")
    await wait(0.5)
    strip("with the sidebar hidden")
    await picture(wc, out.appendingPathComponent("window-hidden.png"))
    wc.sidebarButton.performClick(nil)
    check(await until { !Prefs.sidebarHidden && wc.sidebarButton.isOn }, "sidebar button brings it back")
    await wait(0.5)

    // source mode
    _ = await js(wc, "window.markpad.cmd('source')")
    await wait(0.5)
    strip("in source mode")
    check(wc.counter.title.hasPrefix("\(words) sł"), "source mode counts the same: \(wc.counter.title)")
    _ = await js(wc, "window.markpad.cmd('source')")

    // one theme list everywhere
    let titles = ["GitHub", "Gothic", "Newsprint", "Pixyll", "Whitey", "Night"]
    let motyw = NSApp.mainMenu?.items.compactMap(\.submenu).first { $0.title == "Motyw" }
    for (menu, name) in [(wc.appearanceMenu(), "appearance menu"), (motyw ?? NSMenu(), "Motyw menu")] {
        menu.items.filter { $0.action != nil }.forEach { _ = app.validateMenuItem($0) }
        check(menu.items.map(\.title) == ["Jasne"] + titles.dropLast() + ["Ciemne", "Night"]
              && menu.items.filter { $0.state == .on }.map(\.title) == ["GitHub"], "\(name): \(menu.items.map(\.title))")
    }
    app.showSettings(nil)
    _ = await useSetting("lightTheme")
    let offered = try? await app.settings.web?.callAsyncJavaScript(
        "return ['lightTheme', 'darkTheme'].map((id) => [...document.getElementById(id).options].map((o) => o.text).join())", contentWorld: .page) as? [String]
    check(offered == [titles.joined(separator: ","), titles.joined(separator: ",")], "both settings popups offer the six: \(offered ?? [])")
    save(try? await app.settings.web?.takeSnapshot(configuration: nil), out.appendingPathComponent("settings.png"))
    await wait(0.3)
    for (window, name) in [(app.about.window, "about.png")] {
        guard let frame = window?.contentView?.superview, let rep = frame.bitmapImageRepForCachingDisplay(in: frame.bounds) else { continue }
        frame.cacheDisplay(in: frame.bounds, to: rep)
        let image = NSImage(size: frame.bounds.size)
        image.addRepresentation(rep)
        save(image, out.appendingPathComponent(name))
    }
    app.settings.window?.close()

    func hex(_ color: NSColor?) -> Int {
        guard let c = color?.usingColorSpace(.sRGB) else { return -1 }
        return Int((c.redComponent * 255).rounded()) << 16 | Int((c.greenComponent * 255).rounded()) << 8 | Int((c.blueComponent * 255).rounded())
    }
    // a letter drawn the same over two different fallbacks comes from the font itself
    let glyphs = """
        const missing = [], style = getComputedStyle(document.querySelector(selector));
        const families = style.fontFamily.split(',').map(f => f.trim());
        const context = document.createElement('canvas').getContext('2d');
        const has = (font, text) => {
            const width = (fallback) => { context.font = `${font}, ${fallback}`; return context.measureText(text).width; };
            return width('monospace') === width('cursive');
        };
        for (const weight of [style.fontWeight, '700']) {
            const name = families.find(f => has(`${weight} 40px ${f}`, 'mmmmwwww')) ?? families[0];
            await document.fonts.load(`${weight} 40px ${name}`, 'ąćęłńóśźżĄĆĘŁŃÓŚŹŻ');
            for (const letter of 'ąćęłńóśźżĄĆĘŁŃÓŚŹŻ')
                if (!has(`${weight} 40px ${name}`, letter.repeat(20))) missing.push(name + ' ' + weight + ' ' + letter);
        }
        return missing.join(', ');
        """
    // clicks land where the text is, and showing the marks of a word moves no line
    let clicks = """
        const v = window.markpad.view, bad = [];
        v.dispatch({selection: {anchor: 0}});
        v.scrollDOM.scrollTop = 0;
        await new Promise(r => setTimeout(r, 400));
        for (const needle of ['Nagłówek pierwszy', 'Zażółć', 'Nagłówek drugi', 'punkt listy', 'zadanie zrobione', 'Cytat', 'Nagłówek trzeci', 'const liczba', 'Nagłówek czwarty', 'Koniec']) {
            const pos = v.state.doc.toString().indexOf(needle) + 3, c = v.coordsAtPos(pos);
            if (!c) continue;
            if (v.posAtCoords({x: c.left + 0.5, y: (c.top + c.bottom) / 2}) !== pos) bad.push(needle);
        }
        const tops = () => [...v.contentDOM.children].map(e => Math.round(e.getBoundingClientRect().top)).join();
        const before = tops();
        v.dispatch({selection: {anchor: v.state.doc.toString().indexOf('pogrubienie') + 2}});
        await new Promise(r => setTimeout(r, 200));
        if (tops() !== before) bad.push('marks shift lines');
        v.dispatch({selection: {anchor: 0}});
        return bad.join('|');
        """
    for theme in Theme.all {
        for mode in [false, true] {
            dark = mode
            let kept = mode ? Prefs.lightTheme : Prefs.darkTheme
            app.applyTheme()
            let menu = wc.appearanceMenu()
            menu.performActionForItem(at: menu.items.firstIndex { $0.title == theme.title }!)
            await wait(0.4)
            let page = await js(wc, "return document.documentElement.dataset.theme + ' ' + getComputedStyle(document.body).backgroundColor") as? String
            let rgb = "rgb(\(theme.background >> 16 & 255), \(theme.background >> 8 & 255), \(theme.background & 255))"
            let chosen = mode ? Prefs.darkTheme : Prefs.lightTheme, other = mode ? Prefs.lightTheme : Prefs.darkTheme
            let checked = wc.appearanceMenu().items.filter { $0.state == .on }.map(\.title)
            check(page == "\(theme.id) \(rgb)" && NSApp.appearance?.name == (theme.isDark ? .darkAqua : .aqua)
                  && hex(window.backgroundColor) == theme.panel && chosen == theme.id && other == kept && checked == [theme.title],
                  "\(theme.title) in \(mode ? "dark" : "light") mode: \(page ?? "-") \(chosen)/\(other) \(checked)")
        }
        check(wc.markdown?.file.text == themeDocument && wc.markdown?.isDocumentEdited == false, "\(theme.title) leaves the document alone")
        await wait(0.8)
        for selector in [".cm-scroller", ".cm-h2"] {
            let missing = await js(wc, "const selector = '\(selector)';" + glyphs) as? String
            check(missing == "", "\(theme.title) \(selector) has the Polish letters: \(missing ?? "script failed")")
        }
        var bad = await js(wc, clicks) as? String
        check(bad == "", "\(theme.title): clicks and lines: \(bad ?? "script failed")")
        await picture(wc, out.appendingPathComponent("window-\(theme.id).png"))
        _ = await js(wc, "window.markpad.view.scrollDOM.scrollTop = 1e6")
        await wait(0.4)
        await picture(wc, out.appendingPathComponent("window-\(theme.id)-end.png"))

        // sizes follow "Rozmiar tekstu"
        let size = "return Math.round(parseFloat(getComputedStyle(document.querySelector('.cm-scroller')).fontSize) * 10) / 10"
        let at16 = await js(wc, size) as? Double ?? 0
        _ = await js(wc, "window.markpad.view.scrollDOM.scrollTop = 0")
        await wait(0.3)
        let heading = await js(wc, "return parseFloat(getComputedStyle(document.querySelector('.cm-h1')).fontSize)") as? Double ?? 99
        check(at16 == 16 && heading <= 36, "\(theme.title): 16 px means 16 px, headings stay moderate: \(at16) \(heading)")
        _ = Prefs.store("textSize", 24)
        wc.applyOptions()
        await wait(0.5)
        let at24 = await js(wc, size) as? Double ?? 0
        bad = await js(wc, clicks) as? String
        check(abs(at24 - at16 * 1.5) < 0.2 && bad == "", "\(theme.title) at 24 px: \(at16) -> \(at24) \(bad ?? "-")")
        _ = Prefs.store("textSize", 16)
        wc.applyOptions()
        await wait(0.2)
    }

    // text scrolls under the strip, not behind the buttons
    dark = false
    Prefs.lightTheme = "github"
    app.applyTheme()
    await wait(0.5)
    let top = await js(wc, "window.markpad.view.scrollDOM.scrollTop = 0; await new Promise(r => setTimeout(r, 300)); return document.querySelector('.cm-line').getBoundingClientRect().top") as? Double ?? -1
    check(top >= 24 && top <= 36, "the first line has room under the strip: \(top)")

    window.setContentSize(NSSize(width: 500, height: 600))
    await wait(1)
    strip("in a 500 px window")
    check(window.frame.width == 500 && wc.counter.isHidden, "500 px window, counter gone: \(window.frame.width)")
    await picture(wc, out.appendingPathComponent("window-500.png"))
    wc.sidebarButton.performClick(nil)
    await wait(1)
    strip("in a 500 px window without the sidebar")
    await picture(wc, out.appendingPathComponent("window-500-hidden.png"))
    wc.sidebarButton.performClick(nil)

    window.setContentSize(NSSize(width: 1100, height: 750))
    await wait(0.5)
    await languages(app, wc, out)
    // as in Typora: a heading keeps its distance with or without blank lines
    let tight = await openDocument(folder.appendingPathComponent("odstepy.md"), "# One\ntext\n\n## Two\n\ntext\n")
    let gaps = await js(tight, """
        const line = [...document.querySelectorAll('.cm-line')], box = (n) => { const r = document.createRange(); r.selectNodeContents(line[n]); return r.getBoundingClientRect(); };
        return [[1, 0], [3, 1], [5, 3]].map(([a, b]) => Math.round(box(a).top - box(b).bottom)).join(' ')
        """) as? String ?? "-"
    check(gaps.split(separator: " ").compactMap { Int($0) }.allSatisfy { (12...26).contains($0) } && gaps.split(separator: " ").count == 3, "space around headings: \(gaps)")
    tight.markdown?.close()

    // a narrow column next to a long text keeps its words whole; a wide window gives the text more room
    let middle = String(repeating: "long text in the middle ", count: 12)
    let table = await openDocument(folder.appendingPathComponent("tabela.md"), "| Phase | \(middle)| CRITICAL |\n|---|---|---|\n| Phase | \(middle)| 212 |\n\n<table><tr><td>CRITICAL</td><td>\(middle)\(middle)</td></tr></table>\n")
    table.window?.setContentSize(NSSize(width: 1512, height: 800))
    await wait(0.5)
    let cells = await js(table, """
        const lines = [...document.querySelectorAll('.cm-atomic-table-cell-source')].filter((c) => c.textContent.trim().length < 12)
            .map((c) => Math.round(c.clientHeight / 25.6));
        const text = document.createRange(); text.selectNodeContents(document.querySelector('.cm-rendered-html td'));
        return lines.join(' ') + ' ' + (text.getBoundingClientRect().height < 40) + ' ' + (document.querySelector('.cm-content').clientWidth > 1000);
        """) as? String ?? "-"
    check(cells == "1 1 1 1 true true", "words in table cells stay whole, wide text in a wide window: \(cells)")
    table.markdown?.close()

    await frames(wc, folder)

    // two tabs: the title bar and the tab bar in a light and in the dark theme
    window.setContentSize(NSSize(width: 1100, height: 750))
    let before = editorControllers.count
    wc.plus.performClick(nil)
    _ = await until { editorControllers.count == before + 1 && editorControllers.allSatisfy(\.ready) }
    if let tab = editorControllers.first(where: { $0 !== wc && $0.markdown?.fileURL == nil }) {
        window.tabGroup?.selectedWindow = window  // the new one has no text to look for
        for (name, id) in [("newsprint", "newsprint"), ("night", "night")] {
            Prefs.lightTheme = id
            app.applyTheme()
            await wait(1)
            await picture(wc, out.appendingPathComponent("window-tabs-\(name).png"))
        }
        check(tab.window?.tabbedWindows?.count == 2, "the new document is a tab")
        tab.markdown?.updateChangeCount(.changeCleared)
        tab.markdown?.close()
    } else { check(false, "+ opens a document") }
    Prefs.lightTheme = "github"
    app.applyTheme()

    // a big document
    let big = await openDocument(folder.appendingPathComponent("duzy.md"), String(repeating: "słowo ", count: 200_000))
    check(await until { !big.counter.title.hasPrefix("0 ") }, "big document is counted")
    big.counter.superview?.layoutSubtreeIfNeeded()
    check(!big.bigNote.isHidden && big.counter.title == "200000 słów " && big.plus.frame.maxX == big.strip.bounds.width - 12,
          "the strip works under the big file note: \(big.counter.title)")
}
