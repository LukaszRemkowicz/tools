import WebKit

/// markpad://app/… is the bundled editor, markpad://file/<absolute path> is local images only.
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    static let webRoot = (Bundle.main.resourceURL ?? URL(fileURLWithPath: ".")).appendingPathComponent("web")

    static let images = [
        "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "svg": "image/svg+xml",
        "webp": "image/webp", "bmp": "image/bmp", "tiff": "image/tiff", "heic": "image/heic",
        "avif": "image/avif", "ico": "image/x-icon",
    ]
    private static let bundled = [
        "html": "text/html", "js": "text/javascript", "css": "text/css",
        "woff2": "font/woff2", "woff": "font/woff", "ttf": "font/ttf",
    ]

    static func resolve(_ url: URL, webRoot: URL = webRoot) -> (status: Int, data: Data, mime: String) {
        let refused = (403, Data(), "text/plain")
        var file: URL
        let types: [String: String]
        switch url.host {
        case "app":
            let root = webRoot.resolvingSymlinksInPath()
            file = root.appendingPathComponent(url.path).standardizedFileURL.resolvingSymlinksInPath()
            guard file.path.hasPrefix(root.path + "/") else { return refused }
            types = bundled
        case "file":
            // resolved first, so a symlink named x.png cannot expose another file
            file = URL(fileURLWithPath: url.path).resolvingSymlinksInPath()
            types = images
        default:
            return refused
        }
        guard let mime = types[file.pathExtension.lowercased()] else { return refused }
        guard let data = try? Data(contentsOf: file) else { return (404, Data(), "text/plain") }
        return (200, data, mime)
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let result = Self.resolve(url)
        task.didReceive(HTTPURLResponse(url: url, statusCode: result.status, httpVersion: "HTTP/1.1",
                                        headerFields: ["Content-Type": result.mime])!)
        task.didReceive(result.data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
