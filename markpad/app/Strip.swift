import AppKit

/// The page's background behind the strip.
class Page: NSView {
    var resized: (() -> Void)?
    /// The bar above the page belongs to the frame: the sidebar's shade and a line below.
    var isBar = false
    override func draw(_ dirtyRect: NSRect) {
        NSColor(hex: isBar ? Theme.current.panel : Theme.current.background).setFill()
        bounds.fill()  // dirtyRect can reach far outside the view and would paint over its neighbours
        guard isBar else { return }
        NSColor(hex: Theme.current.divider).setFill()
        NSRect(x: 0, y: 0, width: bounds.width, height: 1).fill()
    }
    override func resizeSubviews(withOldSize oldSize: NSSize) {
        super.resizeSubviews(withOldSize: oldSize)
        resized?()
    }
}

/// Monochrome and muted, darker under the pointer; a switched-on toggle keeps a tinted background.
final class StripButton: NSButton {
    var isOn = false { didSet { restyle() } }
    private var hovered = false { didSet { restyle() } }

    convenience init() {
        self.init(frame: .zero)
        isBordered = false
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
                                       owner: self))
    }
    override func mouseEntered(with event: NSEvent) { hovered = true }
    override func mouseExited(with event: NSEvent) { hovered = false }
    func restyle() {
        contentTintColor = hovered || isOn ? .labelColor : NSColor(hex: Theme.current.text)
        needsDisplay = true
    }
    override func draw(_ dirtyRect: NSRect) {
        if isOn {
            NSColor.labelColor.withAlphaComponent(0.1).setFill()
            NSBezierPath(roundedRect: bounds, xRadius: 5, yRadius: 5).fill()
        }
        super.draw(dirtyRect)
    }
}

/// Counts of the visible text, as the page reports them.
struct Counts {
    var words = 0, chars = 0, solid = 0, lines = 0

    init() {}
    init?(_ value: Any?) {
        guard let v = value as? [String: Any] else { return nil }
        words = v["words"] as? Int ?? 0
        chars = v["chars"] as? Int ?? 0
        solid = v["solid"] as? Int ?? 0
        lines = v["lines"] as? Int ?? 0
    }
}

func plural(_ n: Int, _ one: String, _ few: String, _ many: String) -> String {
    if n == 1 { return one }
    return (2...4).contains(n % 10) && !(12...14).contains(n % 100) ? few : many
}

enum Stat: String, CaseIterable {
    case words, chars, solid, lines, time

    var title: String {
        switch self {
        case .words: L("Słowa", "Words")
        case .chars: L("Znaki", "Characters")
        case .solid: L("Znaki bez spacji", "Characters without spaces")
        case .lines: L("Wiersze", "Lines")
        case .time: L("Czas czytania", "Reading time")
        }
    }

    func number(_ c: Counts) -> Int {
        switch self {
        case .words, .time: c.words
        case .chars: c.chars
        case .solid: c.solid
        case .lines: c.lines
        }
    }

    func value(_ c: Counts) -> String {
        guard self == .time else { return String(number(c)) }
        let speed = max(1, Int(Prefs.number("readingSpeed")))
        return c.words < speed ? "< 1 min" : "\((c.words + speed - 1) / speed) min"
    }

    /// What the strip shows: "22 słowa", or "12 z 384 słów" with a selection.
    func label(_ total: Counts, _ selection: Counts?) -> String {
        let of = L(" z ", " of ")
        if self == .time { return (selection.map { value($0) + of } ?? "") + value(total) + L(" czytania", " read") }
        let n = number(total)
        let noun: (one: String, few: String, many: String, ofOne: String, suffix: String) = switch self {
        case .chars where english: ("character", "characters", "characters", "character", "")
        case .solid where english: ("character", "characters", "characters", "character", " without spaces")
        case .lines where english: ("line", "lines", "lines", "line", "")
        case .words where english: ("word", "words", "words", "word", "")
        case .chars: ("znak", "znaki", "znaków", "znaku", "")
        case .solid: ("znak", "znaki", "znaków", "znaku", " bez spacji")
        case .lines: ("wiersz", "wiersze", "wierszy", "wiersza", "")
        default: ("słowo", "słowa", "słów", "słowa", "")
        }
        if let selection { return "\(number(selection))\(of)\(n) \(n == 1 ? noun.ofOne : noun.many)\(noun.suffix)" }
        return "\(n) \(plural(n, noun.one, noun.few, noun.many))\(noun.suffix)"
    }
}
