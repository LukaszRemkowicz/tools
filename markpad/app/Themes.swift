import AppKit

/// One list for the menus, the settings and the window. The page's own colours and type are in style.css, by `id`.
struct Theme {
    let id, title: String
    let isDark: Bool
    /// Window (title bar and strip), then the sidebar.
    let background, panel, text, selection, divider: Int

    static let all = [
        Theme(id: "github", title: "GitHub", isDark: false,
              background: 0xFFFFFF, panel: 0xFAFAFA, text: 0x777777, selection: 0xE8E8E8, divider: 0xE4E4E4),
        Theme(id: "gothic", title: "Gothic", isDark: false,
              background: 0xFCFCFC, panel: 0xF5F5F5, text: 0x666666, selection: 0xE6E6E6, divider: 0xE4E4E4),
        Theme(id: "newsprint", title: "Newsprint", isDark: false,
              background: 0xF3F2EE, panel: 0xE9E7E1, text: 0x5C5150, selection: 0xD9D6CD, divider: 0xD5D2C9),
        Theme(id: "pixyll", title: "Pixyll", isDark: false,
              background: 0xFFFFFF, panel: 0xF9F9F9, text: 0x6B6B6B, selection: 0xEBEBEB, divider: 0xE6E6E6),
        Theme(id: "whitey", title: "Whitey", isDark: false,
              background: 0xFEFEFE, panel: 0xF7F7F7, text: 0x6F6F6F, selection: 0xE9E9E9, divider: 0xE6E6E6),
        Theme(id: "night", title: "Night", isDark: true,
              background: 0x363B40, panel: 0x2E3033, text: 0xB8BFC6, selection: 0x44484D, divider: 0x1F2123),
    ]

    /// The theme for the mode macOS is in now.
    static var current: Theme { all.first { $0.id == Prefs.theme } ?? all[0] }

    /// "Jasne" and "Ciemne" sections; choosing one sets the theme for the mode macOS is in now.
    static func menuItems() -> [NSMenuItem] {
        [(L("Jasne", "Light"), false), (L("Ciemne", "Dark"), true)].flatMap { heading, dark in
            [NSMenuItem.sectionHeader(title: heading)] + all.filter { $0.isDark == dark }.map { theme in
                let item = NSMenuItem(title: theme.title, action: #selector(AppDelegate.setTheme(_:)), keyEquivalent: "")
                item.target = NSApp.delegate
                item.representedObject = theme.id
                item.state = theme.id == current.id ? .on : .off
                return item
            }
        }
    }
}

extension NSColor {
    convenience init(hex: Int) {
        self.init(srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255,
                  blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
}
