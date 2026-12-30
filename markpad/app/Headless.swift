import AppKit
import WebKit

// Test mode only (--selftest-ui): nothing may show up on the user's screen.

/// Every dialog the app or AppKit tries to show while testing lands here instead.
enum Dialogs {
    static var seen: [String] = []
    /// Title of the button to "press"; anything unexpected is cancelled.
    static var answer = "Anuluj"

    fileprivate static func respond(to alert: NSAlert) -> NSApplication.ModalResponse {
        let titles = alert.buttons.map(\.title)
        seen.append(([alert.messageText] + titles).joined(separator: " | "))
        let index = titles.firstIndex(of: answer) ?? max(titles.count - 1, 0)
        return NSApplication.ModalResponse(rawValue: NSApplication.ModalResponse.alertFirstButtonReturn.rawValue + index)
    }
}

extension NSAlert {
    @objc fileprivate func quietRunModal() -> NSApplication.ModalResponse { Dialogs.respond(to: self) }
    @objc fileprivate func quietBeginSheet(for window: NSWindow, completionHandler handler: ((NSApplication.ModalResponse) -> Void)?) {
        let response = Dialogs.respond(to: self)
        DispatchQueue.main.async { handler?(response) }
    }
}

extension NSSavePanel {
    @objc fileprivate func quietRunModal() -> NSApplication.ModalResponse {
        Dialogs.seen.append("panel")
        return .cancel
    }
    @objc fileprivate func quietBeginSheet(for window: NSWindow, completionHandler handler: @escaping (NSApplication.ModalResponse) -> Void) {
        Dialogs.seen.append("panel")
        DispatchQueue.main.async { handler(.cancel) }
    }
    @objc fileprivate func quietBegin(completionHandler handler: @escaping (NSApplication.ModalResponse) -> Void) {
        Dialogs.seen.append("panel")
        DispatchQueue.main.async { handler(.cancel) }
    }
}

// The save window and the title bar popover for new documents live in system processes of their own, which start
// as soon as AppKit prepares them: a test must stop before that, not at the moment they are shown.
extension NSDocument {
    @objc fileprivate func quietCanClose(withDelegate delegate: Any, shouldClose: Selector?, contextInfo: UnsafeMutableRawPointer?) {
        guard fileURL == nil, isDocumentEdited else {
            return quietCanClose(withDelegate: delegate, shouldClose: shouldClose, contextInfo: contextInfo)  // the original
        }
        Dialogs.seen.append("save question")
        reply(to: delegate, shouldClose, contextInfo)
    }
    @objc fileprivate func quietRunSavePanel(for operation: SaveOperationType, delegate: Any?, didSave: Selector?,
                                             contextInfo: UnsafeMutableRawPointer?) {
        Dialogs.seen.append("panel")
        reply(to: delegate, didSave, contextInfo)
    }

    /// The user's "Anuluj".
    private func reply(to delegate: Any?, _ selector: Selector?, _ contextInfo: UnsafeMutableRawPointer?) {
        guard let target = delegate as? NSObject, let selector else { return }
        typealias Reply = @convention(c) (AnyObject, Selector, NSDocument, Bool, UnsafeMutableRawPointer?) -> Void
        unsafeBitCast(target.method(for: selector), to: Reply.self)(target, selector, self, false, contextInfo)
    }
}

extension NSWindow {
    /// Lets `photograph` move a window off screen.
    @objc fileprivate func quietConstrain(_ frame: NSRect, to screen: NSScreen?) -> NSRect { frame }
}

extension NSApplication {
    @objc fileprivate func quietRunModal(for window: NSWindow) -> NSApplication.ModalResponse {
        Dialogs.seen.append("modal \(type(of: window))")
        return .abort
    }
}

private func swap(_ type: AnyClass, _ original: String, _ replacement: Selector) {
    guard let a = class_getInstanceMethod(type, NSSelectorFromString(original)),
          let b = class_getInstanceMethod(type, replacement) else { fatalError("cannot intercept \(original)") }
    method_exchangeImplementations(a, b)
}

/// Turns a method that returns nothing into one that does nothing.
private func silence(_ type: AnyClass?, _ name: String) {
    guard let method = class_getInstanceMethod(type, NSSelectorFromString(name)) else { fatalError("cannot silence \(name)") }
    let nothing: @convention(block) (AnyObject) -> Void = { _ in }
    method_setImplementation(method, imp_implementationWithBlock(nothing))
}

/// Windows that were visible to the user at any sampled moment; must stay empty.
var visibleWindows: Set<String> = []

func installHeadlessMode() {
    swap(NSAlert.self, "runModal", #selector(NSAlert.quietRunModal))
    swap(NSAlert.self, "beginSheetModalForWindow:completionHandler:", #selector(NSAlert.quietBeginSheet(for:completionHandler:)))
    swap(NSSavePanel.self, "runModal", #selector(NSSavePanel.quietRunModal))
    swap(NSSavePanel.self, "beginSheetModalForWindow:completionHandler:",
         #selector(NSSavePanel.quietBeginSheet(for:completionHandler:)))
    swap(NSSavePanel.self, "beginWithCompletionHandler:", #selector(NSSavePanel.quietBegin(completionHandler:)))
    swap(NSApplication.self, "runModalForWindow:", #selector(NSApplication.quietRunModal(for:)))
    swap(NSDocument.self, "canCloseDocumentWithDelegate:shouldCloseSelector:contextInfo:",
         #selector(NSDocument.quietCanClose(withDelegate:shouldClose:contextInfo:)))
    swap(NSDocument.self, "runModalSavePanelForSaveOperation:delegate:didSaveSelector:contextInfo:",
         #selector(NSDocument.quietRunSavePanel(for:delegate:didSave:contextInfo:)))
    swap(NSWindow.self, "constrainFrameRect:toScreen:", #selector(NSWindow.quietConstrain(_:to:)))
    // AppKit starts the save window's process a second after any document opens, just in case
    silence(object_getClass(NSSavePanel.self), "_warmUp")
    silence(object_getClass(NSClassFromString("NSTitlebarPopoverViewController")), "warmup")
    silence(object_getClass(NSClassFromString("NSTitlebarPopoverLocalFileOpsViewController")), "warmup")
    silence(NSDocument.self, "_warmupTitlebarPopover")
    silence(NSDocument.self, "_requestSmartNameSuggestionsForURL:")

    Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in
        for window in NSApp.windows where window.isVisible && window.alphaValue > 0 {
            visibleWindows.insert("\(type(of: window)) \(window.title)")
            window.alphaValue = 0
        }
    }
}

func hide(_ window: NSWindow) {
    window.alphaValue = 0
    window.ignoresMouseEvents = true
    window.animationBehavior = .none
    window.collectionBehavior = [.transient, .ignoresCycle]
}

/// What the window server shows for our own window, every layer included. Views drawn one by one would hide
/// a view painting over another. Taken far off screen, in one go, so nobody sees it.
@MainActor
func photograph(_ window: NSWindow) -> NSBitmapImageRep? {
    typealias Capture = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
    guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage") else { return nil }
    let place = window.frame.origin
    window.setFrameOrigin(NSPoint(x: -20000, y: -20000))
    defer {
        window.alphaValue = 0
        window.setFrameOrigin(place)
    }
    guard !NSScreen.screens.contains(where: { $0.frame.intersects(window.frame) }) else { return nil }
    window.displayIfNeeded()
    window.alphaValue = 1
    CATransaction.flush()
    // this window only (8), without its shadow (1)
    let image = unsafeBitCast(symbol, to: Capture.self)(.null, 8, UInt32(window.windowNumber), 1)
    return image.map { NSBitmapImageRep(cgImage: $0.takeRetainedValue()) }
}

/// WebKit stops animation frames for windows nobody can see; tests need them running anyway.
func keepRendering(_ web: WKWebView) {
    let selector = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
    guard web.responds(to: selector) else { return print("FAIL cannot keep a hidden web view rendering") }
    typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
    unsafeBitCast(web.method(for: selector), to: Setter.self)(web, selector, false)
}
