import AppKit
import UniformTypeIdentifiers
import WebKit

enum ExportKind: String, CaseIterable {
    case pdf, html, bare, png, docx, odt, rtf, epub
    var ext: String { self == .bare ? "html" : rawValue }
    var needsPandoc: Bool { [.docx, .odt, .rtf, .epub].contains(self) }
}

struct ExportError: LocalizedError {
    let errorDescription: String?
    var recoverySuggestion: String?
    init(_ message: String, _ suggestion: String? = nil) {
        errorDescription = message
        recoverySuggestion = suggestion
    }
}

/// The self test points this at a fake script.
var pandocCandidates = ["/opt/homebrew/bin/pandoc", "/usr/local/bin/pandoc",
                        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/bin/pandoc").path]

/// The program chosen in the settings, else the first one found.
func findPandoc() -> String? {
    ([Prefs.text("pandocPath")] + pandocCandidates).first { !$0.isEmpty && FileManager.default.isExecutableFile(atPath: $0) }
}

/// Where the save window of an export starts.
func exportFolder(beside document: URL?) -> URL? {
    if Prefs.text("exportFolder") == "last", let last = Prefs.exportFolder, FileManager.default.fileExists(atPath: last) {
        return URL(fileURLWithPath: last)
    }
    return document?.deletingLastPathComponent()
}

/// The self test replaces this, so Finder is never opened.
var revealFile: (URL) -> Void = { NSWorkspace.shared.activateFileViewerSelecting([$0]) }

private func markpadURL(folder: URL) -> URL {
    var parts = URLComponents()
    parts.scheme = "markpad"
    parts.host = "file"
    parts.path = folder.path.hasSuffix("/") ? folder.path : folder.path + "/"
    return parts.url!
}

/// An invisible page with scripts off, used for PDF, printing and PNG.
@MainActor
final class PrintPage: NSObject, WKNavigationDelegate {
    private let web: WKWebView
    private let window: NSWindow
    private var loading: CheckedContinuation<Void, Error>?
    private var printing: CheckedContinuation<Bool, Never>?
    private var started = false

    static let width: CGFloat = 900

    override init() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(SchemeHandler(), forURLScheme: "markpad")
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let frame = NSRect(x: 0, y: 0, width: Self.width, height: 1200)
        web = WKWebView(frame: frame, configuration: config)
        window = NSWindow(contentRect: frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        if uiTestFile != nil { keepRendering(web) }
        window.appearance = NSAppearance(named: .aqua)
        super.init()
        window.contentView = web
        web.navigationDelegate = self
    }

    func load(_ html: String, folder: URL) async throws {
        try await withCheckedThrowingContinuation { done in
            loading = done
            web.loadHTMLString(html, baseURL: markpadURL(folder: folder))
        }
        _ = try await web.callAsyncJavaScript(
            "await Promise.all([...document.images].map(i => i.decode().catch(() => {})))", contentWorld: .page)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // raw HTML in the document may try to redirect; frames may load, the page itself may not move
        let allowed = !started || action.targetFrame?.isMainFrame == false
        started = true
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish(nil) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(error)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(WKError(.webContentProcessTerminated)) }
    private func finish(_ error: Error?) {
        if let error { loading?.resume(throwing: error) } else { loading?.resume() }
        loading = nil
    }

    /// A4. With `file` the PDF is written without any panel; without it the print panel is shown.
    func print(to file: URL?, over host: NSWindow) async -> Bool {
        // the print panel cannot be intercepted like the other dialogs
        if file == nil && uiTestFile != nil {
            Dialogs.seen.append("print")
            return false
        }
        let info = NSPrintInfo(dictionary: NSPrintInfo.shared.dictionary() as! [NSPrintInfo.AttributeKey: Any])
        info.paperSize = NSSize(width: 595.28, height: 841.89)
        info.topMargin = 48
        info.bottomMargin = 48
        info.leftMargin = 44
        info.rightMargin = 44
        info.horizontalPagination = .fit
        info.verticalPagination = .automatic
        info.isHorizontallyCentered = false
        info.isVerticallyCentered = false
        if let file {
            info.jobDisposition = .save
            info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = file
        }
        let operation = web.printOperation(with: info)
        operation.showsPrintPanel = file == nil
        operation.showsProgressPanel = false
        // WebKit prints nothing unless its print view has a size
        operation.view?.frame = NSRect(origin: .zero, size: info.paperSize)
        return await withCheckedContinuation { done in
            printing = done
            operation.runModal(for: host, delegate: self,
                               didRun: #selector(printDidRun(_:success:context:)), contextInfo: nil)
        }
    }

    @objc private func printDidRun(_ operation: NSPrintOperation, success: Bool, context: UnsafeMutableRawPointer?) {
        printing?.resume(returning: success)
        printing = nil
    }

    /// The whole page at 2x, or an error: never a cropped picture.
    func png() async throws -> Data {
        let height = try await web.callAsyncJavaScript(
            "return Math.ceil(document.documentElement.getBoundingClientRect().height)", contentWorld: .page) as? Double ?? 0
        let tooTall = ExportError(L("Dokument jest za długi na jeden obraz PNG.", "The document is too long for a single PNG image."), L("Wyeksportuj go do PDF.", "Export it as PDF instead."))
        // shortcut: one snapshot only (16000 pt = 32000 px), stitch tiles if longer documents are needed
        guard height > 0, height <= 16000 else { throw tooTall }
        window.setContentSize(NSSize(width: Self.width, height: height))
        try await Task.sleep(nanoseconds: 500_000_000)
        let config = WKSnapshotConfiguration()
        config.rect = NSRect(x: 0, y: 0, width: Self.width, height: height)
        config.snapshotWidth = NSNumber(value: Double(Self.width * 2 / window.backingScaleFactor))
        let image = try await web.takeSnapshot(configuration: config)
        guard let pixels = image.cgImage(forProposedRect: nil, context: nil, hints: nil),
              abs(Double(pixels.height) - height * 2) <= 4,
              let data = NSBitmapImageRep(cgImage: pixels).representation(using: .png, properties: [:])
        else { throw tooTall }
        return data
    }
}

private func runPandoc(_ pandoc: String, _ arguments: [String], input: URL, folder: URL) throws {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: pandoc)
    process.arguments = arguments
    process.currentDirectoryURL = folder
    process.standardInput = try FileHandle(forReadingFrom: input)
    let errors = Pipe()
    process.standardError = errors
    process.standardOutput = FileHandle.nullDevice
    try process.run()
    // a picture on a server that never answers would hold the export for ever
    DispatchQueue.global().asyncAfter(deadline: .now() + 60) { if process.isRunning { process.terminate() } }
    let message = errors.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    if process.terminationStatus != 0 {
        throw ExportError(L("pandoc zakończył się błędem.", "pandoc reported an error."), String(decoding: message.prefix(2000), as: UTF8.self))
    }
}

extension EditorWindowController {
    /// Writes `destination` from the text in the editor. An existing file is replaced only on success.
    func export(_ kind: ExportKind, to destination: URL) async throws {
        guard let markdown else { return }
        let source = markdown.fileURL
        // most disks take page.HTML and page.html for one file
        func place(_ url: URL?) -> String? { url?.resolvingSymlinksInPath().path.lowercased() }
        guard place(destination) != place(source), !isMarkdown(destination) else {
            throw ExportError(L("Eksport nie może nadpisać otwartego dokumentu ani pliku Markdown.", "An export cannot replace the open document or a Markdown file."))
        }
        let files = FileManager.default
        let folder = source?.deletingLastPathComponent() ?? files.homeDirectoryForCurrentUser
        let scratch = try files.url(for: .itemReplacementDirectory, in: .userDomainMask,
                                    appropriateFor: destination, create: true)
        defer { try? files.removeItem(at: scratch) }
        let result = scratch.appendingPathComponent("export." + kind.ext)
        let name = source?.deletingPathExtension().lastPathComponent ?? L("Dokument", "Document")

        if kind.needsPandoc {
            guard let pandoc = findPandoc() else {
                throw ExportError(L("Do tego formatu potrzebny jest pandoc", "This format needs pandoc"),
                                  L("Zainstaluj go poleceniem:\n\nbrew install pandoc\n\nJeśli już go masz, wskaż go w ustawieniach.", "Install it with:\n\nbrew install pandoc\n\nIf you have it already, choose it in the settings."))
            }
            let input = scratch.appendingPathComponent("input.md")
            var fence = "```", text = markdown.file.text
            while text.contains(fence) { fence += "`" }
            if markdown.isPlain { text = "\(fence)\n\(text)\n\(fence)" }
            try Data(text.utf8).write(to: input)
            try await Task.detached {
                var format = "gfm+tex_math_dollars-yaml_metadata_block"
                let empty = URL(fileURLWithPath: "/dev/null")
                if (try? runPandoc(pandoc, ["-f", format, "-t", "plain"], input: empty, folder: folder)) == nil {
                    format = "gfm"
                }
                var arguments = ["-f", format, "-t", kind.ext, "-s", "-o", result.path, "--resource-path", folder.path]
                if kind == .epub { arguments.append("--metadata=title:\(name)") }
                try runPandoc(pandoc, arguments, input: input, folder: folder)
            }.value
        } else {
            let fileBase = folder.absoluteString
            let onScreen = kind == .pdf || kind == .png
            // next to the document relative links keep working as they are
            let moved = destination.deletingLastPathComponent().standardizedFileURL.path != folder.standardizedFileURL.path
            var options: [String: Any] = ["styled": kind != .bare, "title": name]
            if moved || onScreen { options["linkBase"] = fileBase }
            // the offscreen page reads local images through markpad://, so they stay relative there
            if moved && !onScreen { options["imageBase"] = fileBase }
            let html = try await renderHTML(options)
            switch kind {
            case .html, .bare:
                try Data(html.utf8).write(to: result)
            default:
                let page = PrintPage()
                try await page.load(html, folder: folder)
                if kind == .png {
                    try await page.png().write(to: result)
                } else {
                    guard let window, await page.print(to: result, over: window),
                          files.fileExists(atPath: result.path) else { throw ExportError(L("Nie udało się utworzyć PDF.", "The PDF could not be created.")) }
                }
            }
        }
        if files.fileExists(atPath: destination.path) {
            _ = try files.replaceItemAt(destination, withItemAt: result)
        } else {
            try files.moveItem(at: result, to: destination)
        }
        if Prefs.flag("revealExport") { revealFile(destination) }
    }

    private func renderHTML(_ options: [String: Any]) async throws -> String {
        let value = try await web.callAsyncJavaScript("return await window.markpad.exportHTML(options)",
                                                      arguments: ["options": options], contentWorld: .page)
        guard let html = value as? String else { throw ExportError(L("Nie udało się przygotować dokumentu.", "The document could not be prepared.")) }
        return html
    }

    @objc func exportDocument(_ sender: NSMenuItem) {
        guard let kind = ExportKind(rawValue: sender.representedObject as? String ?? ""), let window else { return }
        let panel = NSSavePanel()
        let source = markdown?.fileURL
        panel.directoryURL = exportFolder(beside: source)
        let own = source?.pathExtension.lowercased() == kind.ext  // page.html as HTML: not onto itself
        panel.nameFieldStringValue = (source?.deletingPathExtension().lastPathComponent ?? L("Dokument", "Document")) + (own ? "-export." : ".") + kind.ext
        if let type = UTType(filenameExtension: kind.ext) { panel.allowedContentTypes = [type] }
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let url = panel.url else { return }
            Prefs.exportFolder = url.deletingLastPathComponent().path
            Task { @MainActor in
                do { try await self.export(kind, to: url) } catch { _ = self.presentError(error) }
            }
        }
    }

    @objc func printExport(_ sender: Any?) {
        guard let window else { return }
        let folder = markdown?.fileURL?.deletingLastPathComponent() ?? FileManager.default.homeDirectoryForCurrentUser
        Task { @MainActor in
            do {
                let html = try await renderHTML(["styled": true, "linkBase": folder.absoluteString])
                let page = PrintPage()
                try await page.load(html, folder: folder)
                _ = await page.print(to: nil, over: window)
            } catch {
                _ = presentError(error)
            }
        }
    }
}
