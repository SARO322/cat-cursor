import AppKit
import ServiceManagement

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var statusItem: NSStatusItem!
    private var overlay: OverlayWindowController!
    private let inputMonitor = InputMonitor()
    private let cursorHider = CursorHider()

    // Persisted preferences (Black Cat Only)
    private let defaults = UserDefaults.standard
    private var isEnabled: Bool = true
    private var hideCursor: Bool = false
    private var soundEnabled: Bool = true
    private var volume: Int = 60
    private var yarnVisible: Bool = false
    private var catScale: Double = 1.0

    // Dynamic menu items
    private var activeItem: NSMenuItem!
    private var hideCursorItem: NSMenuItem!
    private var yarnItem: NSMenuItem!
    private var soundItem: NSMenuItem!
    private var loginItem: NSMenuItem!
    private var accessibilityItem: NSMenuItem!
    private var sizeItems: [Double: NSMenuItem] = [:]
    private var volumeItems: [Int: NSMenuItem] = [:]

    func applicationDidFinishLaunching(_ notification: Notification) {
        loadPreferences()

        overlay = OverlayWindowController()
        overlay.show()
        applySettingsToOverlay()

        setupMenuBar()
        setupInputCallbacks()
        inputMonitor.start()

        if hideCursor && isEnabled {
            cursorHider.setHidden(true)
        }

        if !InputMonitor.isAccessibilityTrusted {
            InputMonitor.requestAccessibilityPrompt()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        cursorHider.setHidden(false)
        inputMonitor.stop()
    }

    // MARK: - Preferences

    private func loadPreferences() {
        if defaults.object(forKey: "cat.sound") != nil {
            soundEnabled = defaults.bool(forKey: "cat.sound")
        }
        if defaults.object(forKey: "cat.volume") != nil {
            volume = max(0, min(100, defaults.integer(forKey: "cat.volume")))
        }
        if defaults.object(forKey: "cat.hideCursor") != nil {
            hideCursor = defaults.bool(forKey: "cat.hideCursor")
        }
        if defaults.object(forKey: "cat.scale") != nil {
            let s = defaults.double(forKey: "cat.scale")
            if s > 0.4 { catScale = s }
        }
    }

    private func savePreferences() {
        defaults.set(soundEnabled, forKey: "cat.sound")
        defaults.set(volume, forKey: "cat.volume")
        defaults.set(hideCursor, forKey: "cat.hideCursor")
        defaults.set(catScale, forKey: "cat.scale")
    }

    private func applySettingsToOverlay() {
        overlay.setScale(catScale)
        overlay.setSound(soundEnabled && volume > 0)
        overlay.setVolume(volume)
        overlay.setHideCursor(hideCursor && isEnabled)
        overlay.setYarn(yarnVisible)
        overlay.setEnabled(isEnabled)
    }

    // MARK: - Input Monitor

    private func setupInputCallbacks() {
        inputMonitor.onMove = { [weak self] point in
            guard let self, self.isEnabled else { return }
            self.overlay.sendMove(globalPoint: point)
        }
        inputMonitor.onMouseDown = { [weak self] point, button in
            guard let self, self.isEnabled else { return }
            self.overlay.sendMouseDown(globalPoint: point, button: button)
        }
        inputMonitor.onMouseUp = { [weak self] point, button in
            guard let self, self.isEnabled else { return }
            self.overlay.sendMouseUp(globalPoint: point, button: button)
        }
        inputMonitor.onScroll = { [weak self] deltaX, deltaY in
            guard let self, self.isEnabled else { return }
            self.overlay.sendScroll(deltaX: deltaX, deltaY: deltaY)
        }
    }

    // MARK: - Menu Bar UI

    private func setupMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = statusItem.button {
            button.image = makeMenuBarCatIcon()
            button.toolTip = "Cat Cursor"
        }

        let menu = NSMenu()
        menu.delegate = self

        activeItem = NSMenuItem(title: "Cat Active", action: #selector(toggleActive), keyEquivalent: "p")
        activeItem.target = self
        menu.addItem(activeItem)

        menu.addItem(.separator())

        hideCursorItem = NSMenuItem(title: "Hide System Cursor", action: #selector(toggleHideCursor), keyEquivalent: "h")
        hideCursorItem.target = self
        menu.addItem(hideCursorItem)

        yarnItem = NSMenuItem(title: "Yarn Ball", action: #selector(toggleYarn), keyEquivalent: "y")
        yarnItem.target = self
        menu.addItem(yarnItem)

        let loadingItem = NSMenuItem(title: "Loading Spinner", action: #selector(triggerLoading), keyEquivalent: "l")
        loadingItem.target = self
        menu.addItem(loadingItem)

        soundItem = NSMenuItem(title: "Sound Effects", action: #selector(toggleSound), keyEquivalent: "m")
        soundItem.target = self
        menu.addItem(soundItem)

        // Volume submenu
        let volMenu = NSMenu()
        let volPresets: [(String, Int)] = [
            ("Mute (0%)", 0),
            ("25%", 25),
            ("50%", 50),
            ("75%", 75),
            ("100%", 100)
        ]
        for (title, level) in volPresets {
            let item = NSMenuItem(title: title, action: #selector(selectVolume(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = level
            volMenu.addItem(item)
            volumeItems[level] = item
        }
        let volParent = NSMenuItem(title: "Volume", action: nil, keyEquivalent: "")
        volParent.submenu = volMenu
        menu.addItem(volParent)

        let meowNow = NSMenuItem(title: "Meow!", action: #selector(triggerMeow), keyEquivalent: "")
        meowNow.target = self
        menu.addItem(meowNow)

        // Size submenu
        let sizeMenu = NSMenu()
        let sizes: [(String, Double)] = [
            ("Small (0.75×)", 0.75),
            ("Normal (1.0×)", 1.0),
            ("Large (1.35×)", 1.35)
        ]
        for (title, val) in sizes {
            let item = NSMenuItem(title: title, action: #selector(selectSize(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = val
            sizeMenu.addItem(item)
            sizeItems[val] = item
        }
        let sizeParent = NSMenuItem(title: "Cat Size", action: nil, keyEquivalent: "")
        sizeParent.submenu = sizeMenu
        menu.addItem(sizeParent)

        menu.addItem(.separator())

        loginItem = NSMenuItem(title: "Launch at Login", action: #selector(toggleLaunchAtLogin), keyEquivalent: "")
        loginItem.target = self
        menu.addItem(loginItem)

        accessibilityItem = NSMenuItem(title: "Accessibility Permission…", action: #selector(openAccessibility), keyEquivalent: "")
        accessibilityItem.target = self
        menu.addItem(accessibilityItem)

        menu.addItem(.separator())

        let quitItem = NSMenuItem(title: "Quit Cat Cursor", action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        statusItem.menu = menu
        refreshMenuStates()
    }

    func menuWillOpen(_ menu: NSMenu) {
        refreshMenuStates()
    }

    private func refreshMenuStates() {
        activeItem.state = isEnabled ? .on : .off
        hideCursorItem.state = hideCursor ? .on : .off
        yarnItem.state = yarnVisible ? .on : .off
        soundItem.state = (soundEnabled && volume > 0) ? .on : .off

        for (val, item) in sizeItems {
            item.state = abs(val - catScale) < 0.05 ? .on : .off
        }

        let effectiveVol = soundEnabled ? volume : 0
        for (lvl, item) in volumeItems {
            item.state = (lvl == effectiveVol) ? .on : .off
        }

        if #available(macOS 13.0, *) {
            loginItem.state = (SMAppService.mainApp.status == .enabled) ? .on : .off
        }

        if InputMonitor.isAccessibilityTrusted {
            accessibilityItem.title = "Accessibility: Granted ✓"
            accessibilityItem.isEnabled = false
        } else {
            accessibilityItem.title = "Grant Accessibility Permission…"
            accessibilityItem.isEnabled = true
        }
    }

    // MARK: - Actions

    @objc private func toggleActive() {
        isEnabled.toggle()
        overlay.setEnabled(isEnabled)
        overlay.setHideCursor(hideCursor && isEnabled)
        if isEnabled {
            overlay.show()
            if hideCursor { cursorHider.setHidden(true) }
        } else {
            cursorHider.setHidden(false)
            overlay.hide()
        }
        refreshMenuStates()
    }

    @objc private func toggleHideCursor() {
        hideCursor.toggle()
        let activeHide = hideCursor && isEnabled
        cursorHider.setHidden(activeHide)
        overlay.setHideCursor(activeHide)
        savePreferences()
        refreshMenuStates()
    }

    @objc private func toggleYarn() {
        yarnVisible.toggle()
        overlay.setYarn(yarnVisible)
        refreshMenuStates()
    }

    @objc private func triggerLoading() {
        overlay.toggleLoading()
    }

    @objc private func toggleSound() {
        soundEnabled.toggle()
        if soundEnabled && volume == 0 {
            volume = 60
        }
        overlay.setVolume(volume)
        overlay.setSound(soundEnabled && volume > 0)
        if soundEnabled { overlay.triggerMeow() }
        savePreferences()
        refreshMenuStates()
    }

    @objc private func selectVolume(_ sender: NSMenuItem) {
        guard let level = sender.representedObject as? Int else { return }
        volume = level
        soundEnabled = level > 0
        overlay.setVolume(volume)
        overlay.setSound(soundEnabled)
        if soundEnabled { overlay.triggerMeow() }
        savePreferences()
        refreshMenuStates()
    }

    @objc private func triggerMeow() {
        overlay.triggerMeow()
    }

    @objc private func selectSize(_ sender: NSMenuItem) {
        guard let val = sender.representedObject as? Double else { return }
        catScale = val
        overlay.setScale(catScale)
        savePreferences()
        refreshMenuStates()
    }

    @objc private func toggleLaunchAtLogin() {
        if #available(macOS 13.0, *) {
            do {
                if SMAppService.mainApp.status == .enabled {
                    try SMAppService.mainApp.unregister()
                } else {
                    try SMAppService.mainApp.register()
                }
            } catch {
                NSLog("CatCursor: Launch at login toggle failed: \(error)")
            }
            refreshMenuStates()
        }
    }

    @objc private func openAccessibility() {
        InputMonitor.openAccessibilitySettings()
    }

    @objc private func quitApp() {
        cursorHider.setHidden(false)
        NSApplication.shared.terminate(nil)
    }

    // MARK: - Menu Bar Vector Icon

    private func makeMenuBarCatIcon() -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let image = NSImage(size: size, flipped: false) { _ in
            NSColor.black.setFill()
            let path = NSBezierPath()
            path.move(to: NSPoint(x: 3.0, y: 11.5))
            path.line(to: NSPoint(x: 3.2, y: 16.2))
            path.line(to: NSPoint(x: 7.0, y: 13.2))
            path.line(to: NSPoint(x: 11.0, y: 13.2))
            path.line(to: NSPoint(x: 14.8, y: 16.2))
            path.line(to: NSPoint(x: 15.0, y: 11.5))
            path.curve(to: NSPoint(x: 9.0, y: 2.2),
                       controlPoint1: NSPoint(x: 16.5, y: 6.5),
                       controlPoint2: NSPoint(x: 13.5, y: 2.2))
            path.curve(to: NSPoint(x: 3.0, y: 11.5),
                       controlPoint1: NSPoint(x: 4.5, y: 2.2),
                       controlPoint2: NSPoint(x: 1.5, y: 6.5))
            path.close()
            path.fill()

            NSGraphicsContext.current?.compositingOperation = .destinationOut
            NSBezierPath(ovalIn: NSRect(x: 5.4, y: 7.4, width: 2.2, height: 2.2)).fill()
            NSBezierPath(ovalIn: NSRect(x: 10.4, y: 7.4, width: 2.2, height: 2.2)).fill()
            return true
        }
        image.isTemplate = true
        return image
    }
}
