import AppKit
import WebKit

final class SettingsWindowController: NSObject, WKNavigationDelegate, WKScriptMessageHandler, NSWindowDelegate {
    private let window: NSWindow
    private let webView: WKWebView
    private var isLoaded = false
    private var pendingState: [String: Any]?
    private var pendingUpdateState: [String: Any]?

    var onAction: ((String, [String: Any]) -> Void)?

    init(initialTheme: String = "system") {
        let rect = NSRect(x: 0, y: 0, width: 860, height: 760)
        let window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Настройки — Cat Cursor"
        window.isReleasedWhenClosed = false
        window.center()

        let userContent = WKUserContentController()
        let config = WKWebViewConfiguration()
        config.userContentController = userContent
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")

        let webView = WKWebView(frame: rect, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.setValue(false, forKey: "drawsBackground")

        self.window = window
        self.webView = webView

        super.init()

        userContent.add(self, name: "catSettings")
        webView.navigationDelegate = self
        window.delegate = self
        window.contentView = webView

        applyTheme(initialTheme)
        loadSettingsHTML()
    }

    func applyTheme(_ theme: String) {
        DispatchQueue.main.async {
            switch theme {
            case "dark":
                self.window.appearance = NSAppearance(named: .darkAqua)
                self.window.backgroundColor = NSColor(srgbRed: 0.078, green: 0.078, blue: 0.086, alpha: 1.0)
            case "light":
                self.window.appearance = NSAppearance(named: .aqua)
                self.window.backgroundColor = NSColor(srgbRed: 0.918, green: 0.918, blue: 0.918, alpha: 1.0)
            default:
                self.window.appearance = nil
                self.window.backgroundColor = .windowBackgroundColor
            }
        }
    }

    private func loadSettingsHTML() {
        guard let webDir = OverlayWindowController.locateWebDirectory() else {
            NSLog("CatCursor: Could not locate bundled web/settings.html")
            return
        }
        let fileURL = webDir.appendingPathComponent("settings.html")
        webView.loadFileURL(fileURL, allowingReadAccessTo: webDir)
    }

    func showOrActivate() {
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }

    func pushState(_ dict: [String: Any]) {
        pendingState = dict
        guard isLoaded else { return }
        evalJSON(method: "setState", dict: dict)
    }

    func pushUpdateState(_ dict: [String: Any]) {
        pendingUpdateState = dict
        guard isLoaded else { return }
        evalJSON(method: "setUpdateState", dict: dict)
    }

    private func evalJSON(method: String, dict: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: dict),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "window.SettingsUI && window.SettingsUI.\(method)(\(json));"
        DispatchQueue.main.async {
            self.webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        isLoaded = true
        if let st = pendingState { evalJSON(method: "setState", dict: st) }
        if let upd = pendingUpdateState { evalJSON(method: "setUpdateState", dict: upd) }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "catSettings",
              let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }
        onAction?(action, body)
    }
}
