import AppKit

/// Set like a document in Markpad: a heading with its rule, then plain paragraphs. Our own window, because the system's panel
/// stays in the language of the launch.
final class AboutWindowController: NSWindowController {
    init() {
        let window = NSWindow(contentRect: .zero, styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: true)
        window.title = L("O programie Markpad", "About Markpad")
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = true
        window.isReleasedWhenClosed = false
        super.init(window: window)

        let icon = NSImageView(image: NSApp.applicationIconImage)
        icon.setAccessibilityElement(false)
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let line = NSBox()
        line.boxType = .separator
        let name = label("Markpad", 28, .bold)
        let what = label(L("Edytor plików Markdown. Znaczniki znikają podczas pisania, więc od razu widzisz gotowy dokument: nagłówki, listy, tabele i wzory.",
                           "An editor for Markdown files. The markup disappears as you type, so you see the finished document: headings, lists, tables and formulas."), 14)
        let does = label(L("Po lewej masz swoje foldery, obok tekstu możesz mieć spis treści, a całość zapiszesz też jako PDF, HTML albo obraz.",
                           "Your folders are on the left, the outline can be beside the text, and you can also save it all as PDF, HTML or an image."), 14)
        let text = NSStackView(views: [
            name, line, what, does,
            label(L("Wersja \(version)", "Version \(version)"), 12, .regular, .secondaryLabelColor),
            label(L("Programista: Lukasz Remkowicz", "Developer: Lukasz Remkowicz"), 12, .regular, .secondaryLabelColor),
        ])
        text.orientation = .vertical
        text.alignment = .leading
        text.spacing = 12
        text.setCustomSpacing(6, after: name)
        text.setCustomSpacing(18, after: line)
        text.setCustomSpacing(24, after: does)
        text.setCustomSpacing(4, after: text.views[4])

        let content = NSView()
        for view in [icon, text] {
            view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(view)
        }
        NSLayoutConstraint.activate([
            icon.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 36),
            icon.topAnchor.constraint(equalTo: content.topAnchor, constant: 48),
            icon.widthAnchor.constraint(equalToConstant: 112), icon.heightAnchor.constraint(equalToConstant: 112),
            text.leadingAnchor.constraint(equalTo: icon.trailingAnchor, constant: 32),
            text.topAnchor.constraint(equalTo: content.topAnchor, constant: 48),
            text.widthAnchor.constraint(equalToConstant: 340),
            text.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -40),
            text.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -36),
            line.widthAnchor.constraint(equalTo: text.widthAnchor),
        ])
        window.contentView = content
        window.setContentSize(content.fittingSize)
        window.center()
    }

    required init?(coder: NSCoder) { fatalError() }

    private func label(_ words: String, _ size: CGFloat, _ weight: NSFont.Weight = .regular, _ color: NSColor = .labelColor) -> NSTextField {
        let field = NSTextField(wrappingLabelWithString: words)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineHeightMultiple = 1.15
        field.attributedStringValue = NSAttributedString(string: words, attributes: [
            .font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color, .paragraphStyle: paragraph])
        field.isSelectable = false
        field.preferredMaxLayoutWidth = 340
        return field
    }
}
