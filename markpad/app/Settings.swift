import AppKit

private final class SettingsWindow: NSWindow {
    override func cancelOperation(_ sender: Any?) { close() }
    // a plain window gets Escape as an ordinary key
    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 { close() } else { super.keyDown(with: event) }
    }
}

/// Cmd+, : every control writes its preference and applies it to the open windows at once.
final class SettingsWindowController: NSWindowController {
    let launch = NSPopUpButton()
    let light = NSPopUpButton()
    let dark = NSPopUpButton()
    let size = NSStepper()
    let sizeLabel = NSTextField(labelWithString: "")
    let pairs = NSButton(checkboxWithTitle: L("Domykaj nawiasy i cudzysłowy", "Close brackets and quotes"), target: nil, action: nil)
    let images = NSPopUpButton()
    let reveal = NSButton(checkboxWithTitle: L("Po eksporcie pokaż plik w Finderze", "Show exported files in Finder"), target: nil, action: nil)

    init() {
        let window = SettingsWindow(contentRect: .zero, styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init(window: window)
        window.title = L("Ustawienia", "Settings")
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        window.tabbingMode = .disallowed

        launch.addItems(withTitles: [L("Nowy dokument", "New document"), L("Ostatni plik", "Last file")])
        light.addItems(withTitles: Theme.all.map(\.title))
        dark.addItems(withTitles: Theme.all.map(\.title))
        images.addItems(withTitles: [L("Pełna", "Full"), L("Względna do dokumentu", "Relative to the document")])
        size.minValue = Double(Prefs.textSizes.lowerBound)
        size.maxValue = Double(Prefs.textSizes.upperBound)
        size.valueWraps = false
        let sizes = NSStackView(views: [sizeLabel, size])

        for (control, name) in [(launch, L("Po uruchomieniu", "On launch")), (light, L("Motyw w trybie jasnym", "Theme in light mode")), (dark, L("Motyw w trybie ciemnym", "Theme in dark mode")),
                                (size, L("Rozmiar tekstu", "Text size")), (images, L("Ścieżka wstawianych obrazów", "Path of inserted images"))] as [(NSControl, String)] {
            control.setAccessibilityLabel(name)
        }
        for control in [launch, light, dark, size, pairs, images, reveal] as [NSControl] {
            control.target = self
            control.action = #selector(changed(_:))
        }

        func label(_ text: String) -> NSTextField { NSTextField(labelWithString: text) }
        let grid = NSGridView(views: [
            [label(L("Po uruchomieniu:", "On launch:")), launch],
            [label(L("Motyw w trybie jasnym:", "Theme in light mode:")), light],
            [label(L("Motyw w trybie ciemnym:", "Theme in dark mode:")), dark],
            [label(L("Rozmiar tekstu:", "Text size:")), sizes],
            [NSGridCell.emptyContentView, pairs],
            [label(L("Ścieżka wstawianych obrazów:", "Path of inserted images:")), images],
            [NSGridCell.emptyContentView, reveal],
        ])
        grid.rowSpacing = 10
        grid.columnSpacing = 8
        grid.rowAlignment = .firstBaseline
        grid.column(at: 0).xPlacement = .trailing
        grid.translatesAutoresizingMaskIntoConstraints = false
        let content = NSView()
        content.addSubview(grid)
        NSLayoutConstraint.activate([
            grid.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 20),
            grid.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -20),
            grid.topAnchor.constraint(equalTo: content.topAnchor, constant: 20),
            grid.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -20),
        ])
        window.contentView = content
        window.setContentSize(content.fittingSize)
        window.center()
        if uiTestFile != nil { hide(window) }
        refresh()
    }

    required init?(coder: NSCoder) { fatalError() }

    override func showWindow(_ sender: Any?) {
        refresh()
        if uiTestFile != nil { window?.orderBack(nil) } else { super.showWindow(sender) }
    }

    func refresh() {
        launch.selectItem(at: Prefs.openLastFile ? 1 : 0)
        light.selectItem(at: Theme.all.firstIndex { $0.id == Prefs.lightTheme } ?? 0)
        dark.selectItem(at: Theme.all.firstIndex { $0.id == Prefs.darkTheme } ?? Theme.all.count - 1)
        size.integerValue = Prefs.textSize
        sizeLabel.stringValue = "\(Prefs.textSize) px"
        size.setAccessibilityValueDescription(sizeLabel.stringValue)
        pairs.state = Prefs.autoPairs ? .on : .off
        images.selectItem(at: Prefs.relativeImages ? 1 : 0)
        reveal.state = Prefs.revealExport ? .on : .off
    }

    @objc private func changed(_ sender: NSControl) {
        switch sender {
        case launch: Prefs.openLastFile = launch.indexOfSelectedItem == 1
        case light: Prefs.lightTheme = Theme.all[light.indexOfSelectedItem].id
        case dark: Prefs.darkTheme = Theme.all[dark.indexOfSelectedItem].id
        case size: Prefs.textSize = size.integerValue
        case pairs: Prefs.autoPairs = pairs.state == .on
        case images: Prefs.relativeImages = images.indexOfSelectedItem == 1
        case reveal: Prefs.revealExport = reveal.state == .on
        default: break
        }
        refresh()
        if sender === light || sender === dark { (NSApp.delegate as? AppDelegate)?.applyTheme() }
        if sender === size || sender === pairs { editorControllers.forEach { $0.applyOptions() } }
    }
}
