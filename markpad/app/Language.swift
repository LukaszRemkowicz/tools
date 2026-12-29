import AppKit

/// macOS chooses the language of its own words once, when the program starts: "bez nazwy", the questions before closing,
/// error messages, the items it adds to our menus. This makes them follow the PL | EN switch at once.
enum SystemWords {
    private static let launched = Bundle.main.preferredLocalizations.first == "en" ? "en" : "pl"
    static var chosen: String { english ? "en" : "pl" }

    /// Every bundle but ours answers in the chosen language. Once, at launch.
    static func follow() {
        guard let own = class_getInstanceMethod(Bundle.self, #selector(Bundle.localizedString(forKey:value:table:))),
              let ours = class_getInstanceMethod(Bundle.self, #selector(Bundle.markpadString(forKey:value:table:))) else { return }
        _ = launched
        method_exchangeImplementations(own, ours)
    }

    fileprivate static var differs: Bool { chosen != launched }

    /// Items macOS has already put in the menus keep their old name: renamed by its own tables, where it has them.
    static func rename(_ items: [NSMenuItem]) {
        let folder = Bundle(for: NSWindow.self).resourceURL
        var names: [String: String] = [:]
        // the menu and the table can differ in the kind of space ("Emoji i symbole")
        func plain(_ name: String) -> String { name.replacingOccurrences(of: "\u{a0}", with: " ") }
        for table in ["TextTouchBar", "Toolbar", "DictationManager", "InputManager", "WritingTools", "MenuCommands"] {
            guard let url = folder?.appendingPathComponent(table + ".loctable"),
                  let words = NSDictionary(contentsOf: url) as? [String: Any],
                  let from = words[english ? "pl" : "en"] as? [String: Any], let to = words[chosen] as? [String: Any] else { continue }
            for (key, name) in from { if let name = name as? String, let new = to[key] as? String { names[plain(name)] = new } }
        }
        for item in items { if let name = names[plain(item.title)] { item.title = name } }
        for menu in items.compactMap(\.submenu) { if let name = names[plain(menu.title)] { menu.title = name } }
    }
}

extension Bundle {
    @objc fileprivate func markpadString(forKey key: String, value: String?, table: String?) -> String {
        // the exchange makes this name the original method
        guard SystemWords.differs, self !== Bundle.main, #available(macOS 15.4, *) else { return markpadString(forKey: key, value: value, table: table) }
        return localizedString(forKey: key, value: value, table: table, localizations: [Locale.Language(identifier: SystemWords.chosen)])
    }
}
