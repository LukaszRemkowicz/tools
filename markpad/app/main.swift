import AppKit

let args = CommandLine.arguments
if args.contains("--selftest") {
    startTestGuard(child: false, seconds: 100)
    exit(runSelfTest())
}

/// Set by --selftest-ui: the run must not read or change the user's preferences.
let uiTestFile: URL? = args.firstIndex(of: "--selftest-ui").flatMap {
    args.indices.contains($0 + 1) ? canonical(args[$0 + 1]) : nil
}

// nothing a test autosaves or caches may land in the user's home; must be set before anything reads it
if let uiTestFile {
    if getenv("CFFIXED_USER_HOME") == nil {
        setenv("CFFIXED_USER_HOME", uiTestFile.deletingLastPathComponent().appendingPathComponent("home").path, 1)
    }
    let child = args.contains("--child")
    startTestGuard(child: child, seconds: child ? 40 : 120)
}

if uiTestFile == nil { Prefs.startLanguage() }  // before anything asks the bundle for a text
SystemWords.follow()
let app = NSApplication.shared
let delegate = AppDelegate()
// the first NSDocumentController created becomes the shared one
if uiTestFile != nil {
    _ = SilentDocumentController()
    installHeadlessMode()
}
app.delegate = delegate
// a child may reopen documents after a kill, which would otherwise activate it
app.setActivationPolicy(uiTestFile == nil ? .regular : args.contains("--child") ? .prohibited : .accessory)
app.run()
