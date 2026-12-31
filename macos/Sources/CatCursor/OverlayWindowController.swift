import AppKit
import WebKit

/// Transparent, borderless, click-through overlay panel that hosts the shared Cat Cursor 2D Sticker IK WebView.
final class OverlayWindowController: NSObject, WKNavigationDelegate {
    private let panel: NSPanel
    private var webView: WKWebView
    private var isLoaded = false
    private var pendingScripts: [String] = []
    private var activeScreen: NSScreen

    var onOverlayReloaded: (() -> Void)?

    override init() {
        let initialScreen = NSScreen.main ?? NSScreen.screens.first!
        self.activeScreen = initialScreen

        let panel = NSPanel(
            contentRect: initialScreen.frame,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.level = .screenSaver
        panel.collectionBehavior = [
            .canJoinAllSpaces,
            .fullScreenAuxiliary,
            .stationary,
            .ignoresCycle
        ]
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false

        let webView = Self.makeWebView(size: initialScreen.frame.size)

        self.panel = panel
        self.webView = webView

        super.init()

        webView.navigationDelegate = self
        panel.contentView = webView
        loadOverlayHTML()
    }

    private static func makeWebView(size: NSSize) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
        config.mediaTypesRequiringUserActionForPlayback = []

        let webView = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.setValue(false, forKey: "drawsBackground")
        return webView
    }

    /// Rebuilds the WKWebView with a fresh WebContent/CoreAudio stream after deep macOS sleep.
    func rebuildWebViewForWakeRecovery() {
        isLoaded = false
        pendingScripts.removeAll()
        webView.navigationDelegate = nil
        webView.stopLoading()

        let fresh = Self.makeWebView(size: panel.frame.size)
        fresh.navigationDelegate = self
        self.webView = fresh
        panel.contentView = fresh
        loadOverlayHTML()
        onOverlayReloaded?()
    }

    func show() {
        panel.orderFrontRegardless()
    }

    func hide() {
        panel.orderOut(nil)
    }

    private func loadOverlayHTML() {
        guard let webDir = Self.locateWebDirectory() else {
            NSLog("CatCursor: Could not locate bundled web/overlay.html")
            return
        }
        let overlayFile = webDir.appendingPathComponent("overlay.html")
        webView.loadFileURL(overlayFile, allowingReadAccessTo: webDir)
    }

    static func locateWebDirectory() -> URL? {
        // 1. Inside packaged CatCursor.app/Contents/Resources/web
        if let resURL = Bundle.main.resourceURL?.appendingPathComponent("web"),
           FileManager.default.fileExists(atPath: resURL.appendingPathComponent("overlay.html").path) {
            return resURL
        }
        // 2. Local development fallback when running `swift run` inside macos/
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let candidates = [
            cwd.appendingPathComponent("../web").standardizedFileURL,
            cwd.appendingPathComponent("web").standardizedFileURL
        ]
        for dir in candidates {
            if FileManager.default.fileExists(atPath: dir.appendingPathComponent("overlay.html").path) {
                return dir
            }
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        isLoaded = true
        let scripts = pendingScripts
        pendingScripts.removeAll()
        for js in scripts {
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    /// Converts global macOS screen coordinates (bottom-left origin) into WebView local coordinates (top-left origin),
    /// moving the overlay seamlessly if the pointer crosses onto another display.
    func localPoint(for globalPoint: NSPoint) -> NSPoint {
        if let screen = NSScreen.screens.first(where: { $0.frame.contains(globalPoint) }),
           screen != activeScreen {
            activeScreen = screen
            panel.setFrame(screen.frame, display: true)
        }
        let frame = activeScreen.frame
        let localX = globalPoint.x - frame.origin.x
        let localY = frame.height - (globalPoint.y - frame.origin.y)
        return NSPoint(x: localX, y: localY)
    }

    func runJS(_ script: String) {
        if isLoaded {
            webView.evaluateJavaScript(script, completionHandler: nil)
        } else {
            pendingScripts.append(script)
        }
    }

    // MARK: - CatBridge Helpers

    func sendMove(globalPoint: NSPoint) {
        let p = localPoint(for: globalPoint)
        runJS(String(format: "window.CatBridge && window.CatBridge.move(%.1f, %.1f);", p.x, p.y))
    }

    func sendMouseDown(globalPoint: NSPoint, button: Int) {
        let p = localPoint(for: globalPoint)
        runJS(String(format: "window.CatBridge && window.CatBridge.down(%.1f, %.1f, %d);", p.x, p.y, button))
    }

    func sendMouseUp(globalPoint: NSPoint, button: Int) {
        let p = localPoint(for: globalPoint)
        runJS(String(format: "window.CatBridge && window.CatBridge.up(%.1f, %.1f, %d);", p.x, p.y, button))
    }

    func sendScroll(deltaX: CGFloat, deltaY: CGFloat) {
        runJS(String(format: "window.CatBridge && window.CatBridge.scroll(%.2f, %.2f);", deltaX, deltaY))
    }

    func setScale(_ scale: Double) {
        runJS(String(format: "window.CatBridge && window.CatBridge.setScale(%.2f);", scale))
    }

    func setEnabled(_ enabled: Bool) {
        runJS("window.CatBridge && window.CatBridge.setEnabled(\(enabled ? "true" : "false"));")
    }

    func setSound(_ enabled: Bool) {
        runJS("window.CatBridge && window.CatBridge.setSound(\(enabled ? "true" : "false"));")
    }

    func setVolume(_ volume: Int) {
        let clamped = max(0, min(100, volume))
        runJS("window.CatBridge && window.CatBridge.setVolume(\(clamped));")
    }

    func setHideCursor(_ hidden: Bool) {
        runJS("window.CatBridge && window.CatBridge.setHideCursor(\(hidden ? "true" : "false"));")
    }

    func setYarn(_ visible: Bool) {
        runJS("window.CatBridge && window.CatBridge.setYarn(\(visible ? "true" : "false"));")
    }

    func toggleLoading() {
        runJS("window.CatBridge && window.CatBridge.toggleLoading();")
    }

    func setSystemLoading(_ loading: Bool) {
        runJS("window.CatBridge && window.CatBridge.setSystemLoading(\(loading ? "true" : "false"));")
    }

    func recoverAudio(force: Bool = true) {
        runJS("window.CatBridge && window.CatBridge.recoverAudio(\(force ? "true" : "false"));")
    }

    func triggerMeow() {
        runJS("window.CatBridge && window.CatBridge.meow();")
    }

    func setConfig(_ dict: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: dict),
              let json = String(data: data, encoding: .utf8) else { return }
        runJS("window.CatBridge && window.CatBridge.setConfig(\(json));")
    }
}
