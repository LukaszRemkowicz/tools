import AppKit
import UniformTypeIdentifiers
import WebKit

/// Cmd+, : the window itself is web/settings.html, one for all systems. Every change comes here and applies to the open windows at once.
final class SettingsWindowController: NSWindowController, WKScriptMessageHandler, WKNavigationDelegate {
    /// Made when the window is first shown.
    private(set) var web: WKWebView?
    private(set) var ready = false

    init() {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 560), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init(window: window)
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        window.tabbingMode = .disallowed
        window.center()
        if uiTestFile != nil { hide(window) }
    }

    required init?(coder: NSCoder) { fatalError() }

    override func showWindow(_ sender: Any?) {
        if web == nil, let window {
            let config = WKWebViewConfiguration()
            config.setURLSchemeHandler(SchemeHandler(), forURLScheme: "markpad")
            config.userContentController.add(self, name: "settings")
            let page = WKWebView(frame: NSRect(x: 0, y: 0, width: 760, height: 560), configuration: config)
            window.contentView = page
            window.initialFirstResponder = page
            page.navigationDelegate = self
            if uiTestFile != nil { keepRendering(page) }
            page.load(URLRequest(url: URL(string: "markpad://app/settings.html")!))
            web = page
        }
        refresh()
        if uiTestFile != nil { window?.orderBack(nil) } else { super.showWindow(sender) }
    }

    /// The page shows what is set now; a change made elsewhere (a menu, the tree) shows up here too.
    func refresh() {
        window?.title = L("Ustawienia", "Settings")
        guard ready, let web else { return }
        let state: [String: Any] = ["values": Prefs.options, "english": english, "platform": "mac", "pandoc": findPandoc() ?? "", "section": Prefs.settingsSection]
        web.callAsyncJavaScript("window.markpadSettings.show(state)", arguments: ["state": state], in: nil, in: .page)
    }

    /// Only our own page: something dropped here must not take its place.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.absoluteString == "markpad://app/settings.html" ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "ready":
            ready = true
            refresh()
        case "set":
            if let key = body["key"] as? String, let value = body["value"], key != "pandocPath" || value as? String == "" {
                appDelegate?.set(key, value) // a program to run is chosen only in the panel
            }
        case "section":
            Prefs.settingsSection = body["id"] as? String ?? "files"
        case "close":
            close()
        case "action":
            act(body["name"] as? String)
        default:
            break
        }
    }

    private func act(_ name: String?) {
        guard let window else { return }
        switch name {
        case "clearRecent":
            NSDocumentController.shared.clearRecentDocuments(nil)
        case "shortcuts":
            if let url = URL(string: "x-apple.systempreferences:com.apple.Keyboard-Settings.extension?Shortcuts") { NSWorkspace.shared.open(url) }
        case "choosePandoc":
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.unixExecutable]
            panel.showsHiddenFiles = true
            panel.message = L("Wskaż program pandoc.", "Choose the pandoc program.")
            panel.beginSheetModal(for: window) { response in
                if response == .OK, let url = panel.url { appDelegate?.set("pandocPath", url.path) }
            }
        case "reset":
            let alert = NSAlert()
            alert.messageText = L("Przywrócić ustawienia domyślne?", "Restore the default settings?")
            alert.informativeText = L("Wszystkie opcje w tym oknie wrócą do stanu początkowego. Dokumenty zostaną bez zmian.",
                                      "Every option in this window goes back to how it was at first. Documents stay as they are.")
            alert.addButton(withTitle: L("Przywróć", "Restore"))
            alert.addButton(withTitle: L("Anuluj", "Cancel"))
            alert.beginSheetModal(for: window) { response in
                if response == .alertFirstButtonReturn { appDelegate?.resetOptions() }
            }
        default:
            break
        }
    }
}
