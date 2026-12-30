import AppKit

let markdownType = "net.daringfireball.markdown"

struct TextFile {
    var text = ""  // LF only when the file was uniformly CRLF
    var bom = false
    var crlf = false

    init() {}

    init(data: Data) throws {
        var bytes = [UInt8](data)
        bom = bytes.starts(with: [0xEF, 0xBB, 0xBF])
        if bom { bytes.removeFirst(3) }
        guard let decoded = String(validating: bytes, as: UTF8.self) else {
            throw NSError(domain: NSCocoaErrorDomain, code: NSFileReadInapplicableStringEncodingError, userInfo: [
                NSLocalizedDescriptionKey: L("Plik nie jest poprawnym UTF-8.", "This file is not valid UTF-8."),
                NSLocalizedRecoverySuggestionErrorKey: L("Markpad nie otworzy go, żeby niczego w nim nie uszkodzić.", "Markpad will not open it, so that nothing in it gets damaged."),
            ])
        }
        // "uniform" = every LF follows a CR; mixed files go to the editor untouched
        let feeds = bytes.indices.filter { bytes[$0] == 10 }
        crlf = !feeds.isEmpty && feeds.allSatisfy { $0 > 0 && bytes[$0 - 1] == 13 }
        text = crlf ? decoded.replacingOccurrences(of: "\r\n", with: "\n", options: .literal) : decoded
    }

    var data: Data {
        let body = crlf ? text.replacingOccurrences(of: "\n", with: "\r\n", options: .literal) : text
        return Data((bom ? [0xEF, 0xBB, 0xBF] : []) + Array(body.utf8))
    }
}

@objc(MarkdownDocument)
final class MarkdownDocument: NSDocument {
    var file = TextFile()

    override class var autosavesInPlace: Bool { true }

    override init() {
        super.init()
        hasUndoManager = false  // the editor owns undo; we count changes ourselves
    }

    override func read(from data: Data, ofType typeName: String) throws { file = try TextFile(data: data) }

    override func data(ofType typeName: String) throws -> Data { file.data }

    /// The outside version the user last answered "Anuluj" to; autosave stays quiet about it.
    private var declined: Date?

    private var diskDate: Date? {
        fileURL.flatMap { try? FileManager.default.attributesOfItem(atPath: $0.path)[.modificationDate] as? Date }
    }

    /// Deleted by another program: the window may hold the last copy.
    var isGone: Bool { fileURL.map { !FileManager.default.fileExists(atPath: $0.path) } == true && !file.text.isEmpty }

    // Cmd+S, closing, swapping and quitting are the user asking, so they get the question again
    override func save(_ sender: Any?) {
        declined = nil
        super.save(sender)
    }

    override func canClose(withDelegate delegate: Any, shouldClose: Selector?, contextInfo: UnsafeMutableRawPointer?) {
        declined = nil
        let close = { super.canClose(withDelegate: delegate, shouldClose: shouldClose, contextInfo: contextInfo) }
        let ask = {
            guard self.isGone, let window = self.windowControllers.first?.window else { return close() }
            let name = self.fileURL?.lastPathComponent ?? ""
            let alert = NSAlert()
            alert.messageText = L("Pliku „\(name)” nie ma już na dysku. Zachować go ponownie?", "The file “\(name)” is no longer on the disk. Save it again?")
            alert.addButton(withTitle: L("Zachowaj", "Save"))
            alert.addButton(withTitle: L("Nie zachowuj", "Don’t Save"))
            alert.addButton(withTitle: L("Anuluj", "Cancel")).keyEquivalent = "\u{1b}"
            alert.beginSheetModal(for: window) { response in
                alert.window.orderOut(nil)
                if response == .alertThirdButtonReturn {
                    guard let target = delegate as? NSObject, let shouldClose else { return }
                    typealias Reply = @convention(c) (AnyObject, Selector, NSDocument, Bool, UnsafeMutableRawPointer?) -> Void
                    return unsafeBitCast(target.method(for: shouldClose), to: Reply.self)(target, shouldClose, self, false, contextInfo)
                }
                self.updateChangeCount(response == .alertFirstButtonReturn ? .changeDone : .changeCleared)
                close()
            }
        }
        // what was typed last may still be on its way: whether there is anything to save depends on it
        guard let editor = windowControllers.first as? EditorWindowController else { return ask() }
        editor.settle(ask)
    }

    /// The system's "changed by another application" question has no way out, so we ask it
    /// ourselves with an "Anuluj" added; the other answers still go to the system.
    override func presentError(_ error: Error, modalFor window: NSWindow, delegate: Any?, didPresent: Selector?,
                               contextInfo: UnsafeMutableRawPointer?) {
        let error = error as NSError
        guard error.domain == NSCocoaErrorDomain, error.code == 67000,
              let options = error.localizedRecoveryOptions, let attempter = error.recoveryAttempter as? NSObject else {
            return super.presentError(error, modalFor: window, delegate: delegate, didPresent: didPresent, contextInfo: contextInfo)
        }
        func cancelled() {
            guard let target = delegate as? NSObject, let didPresent else { return }
            typealias Reply = @convention(c) (AnyObject, Selector, Bool, UnsafeMutableRawPointer?) -> Void
            unsafeBitCast(target.method(for: didPresent), to: Reply.self)(target, didPresent, false, contextInfo)
        }
        if let declined, declined == diskDate { return cancelled() }
        let alert = NSAlert()
        alert.messageText = error.localizedDescription
        alert.informativeText = error.localizedRecoverySuggestion ?? ""
        options.forEach { alert.addButton(withTitle: $0) }
        alert.addButton(withTitle: L("Anuluj", "Cancel")).keyEquivalent = "\u{1b}"
        alert.beginSheetModal(for: window) { response in
            let index = response.rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
            alert.window.orderOut(nil)
            guard options.indices.contains(index) else {
                self.declined = self.diskDate
                return cancelled()
            }
            attempter.attemptRecovery(fromError: error, optionIndex: index, delegate: delegate,
                                      didRecoverSelector: didPresent, contextInfo: contextInfo)
        }
    }

    /// What a new document is called; one that has a file keeps its extension.
    override func fileNameExtension(forType typeName: String, saveOperation: NSDocument.SaveOperationType) -> String? {
        fileURL == nil ? Prefs.text("newExtension") : super.fileNameExtension(forType: typeName, saveOperation: saveOperation)
    }

    override func makeWindowControllers() { addWindowController(EditorWindowController()) }

    override var fileURL: URL? {
        didSet { windowControllers.forEach { ($0 as? EditorWindowController)?.documentMoved() } }
    }

    override func revert(toContentsOf url: URL, ofType typeName: String) throws {
        try super.revert(toContentsOf: url, ofType: typeName)
        windowControllers.forEach { ($0 as? EditorWindowController)?.load(keepScroll: true) }
    }

    /// Reload after an outside change, only while there is nothing of ours to lose.
    /// With unsaved edits NSDocument's own conflict sheet handles it.
    func checkDisk() {
        // NSDocument asks about a failed autosave only once, so a newer outside change is ours to raise
        if isDocumentEdited, let declined, let date = diskDate, date != declined, date != fileModificationDate {
            self.declined = nil
            autosave(withImplicitCancellability: false) { error in
                guard let error, let window = self.windowControllers.first?.window else { return }
                self.presentError(error, modalFor: window, delegate: nil, didPresent: nil, contextInfo: nil)
            }
        }
        guard !isDocumentEdited, let url = fileURL,
              let modified = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date,
              modified != fileModificationDate,
              let data = try? Data(contentsOf: url) else { return }
        if data != file.data {
            guard (try? revert(toContentsOf: url, ofType: fileType ?? markdownType)) != nil else { return }
        }
        fileModificationDate = modified
    }
}
