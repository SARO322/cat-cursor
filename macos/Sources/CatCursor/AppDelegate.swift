import AppKit
import ServiceManagement

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var statusItem: NSStatusItem!
    private var overlay: OverlayWindowController!
    private var settingsWindow: SettingsWindowController?
    private let inputMonitor = InputMonitor()
    private let cursorHider = CursorHider()
    private let updater = UpdateService()
    private var periodicUpdateTimer: Timer?
    private var waitCursorTimer: Timer?
    private var wakeRecoveryWorkItem: DispatchWorkItem?
    private var lastSystemLoading: Bool = false

    // Persisted preferences
    private let defaults = UserDefaults.standard
    private var uiTheme: String = "system"
    private var petType: String = "cat"
    private var isEnabled: Bool = true
    private var hideCursor: Bool = false
    private var soundEnabled: Bool = true
    private var volume: Int = 60
    private var yarnVisible: Bool = false
    private var catScale: Double = 1.0
    private var catOpacity: Int = 100
    private var showClickRipples: Bool = true
    private var cursorDistance: Int = 0
    private var followSpeed: Double = 1.0
    private var sleepDelay: Int = 3
    private var allowClickSwat: Bool = true
    private var reducedMotion: Bool = false
    private var autoLoadingSpinner: Bool = true
    private var allowSleep: Bool = true
    private var allowSleepSounds: Bool = true
    private var allowScrollRoll: Bool = true
    private var allowShake: Bool = true
    private var santaHat: Bool = false
    private var earHats: Bool = false
    private var reindeerAntlers: Bool = false
    private var festiveScarf: Bool = false
    private var walnutVisible: Bool = false
    private var ornamentVisible: Bool = false
    private var snowballVisible: Bool = false
    private var snowballGrow: Bool = false
    private var snowEffects: Bool = false
    private var sleepSnowfall: Bool = false
    private var holidaySounds: Bool = false
    private var autoCheckUpdates: Bool = true
    private var skippedVersion: String = ""
    private var lastNotifiedVersion: String = ""
    private var startupPromptShown: Bool = false

    // Dynamic menu items (compact)
    private var updateAvailableItem: NSMenuItem!
    private var updateSeparatorItem: NSMenuItem!
    private var activeItem: NSMenuItem!
    private var voiceItem: NSMenuItem!
    private var soundItem: NSMenuItem!
    private var loginItem: NSMenuItem!
    private var accessibilityItem: NSMenuItem!

    func applicationDidFinishLaunching(_ notification: Notification) {
        loadPreferences()

        overlay = OverlayWindowController()
        overlay.onOverlayReloaded = { [weak self] in
            self?.applySettingsToOverlay()
        }
        overlay.show()
        applySettingsToOverlay()

        setupUpdater()
        setupMenuBar()
        setupInputCallbacks()
        inputMonitor.start()

        if hideCursor && isEnabled {
            cursorHider.setHidden(true)
        }

        if !InputMonitor.isAccessibilityTrusted {
            InputMonitor.requestAccessibilityPrompt()
        }

        // Keep macOS LaunchAgent synced with current .app path (and migrate from legacy SMAppService)
        repairLaunchAtLoginIfNeeded()

        // First-run Launch at Login prompt
        if !startupPromptShown && !isLaunchAtLoginEnabled() {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.65) { [weak self] in
                self?.openSettings()
            }
        }

        // Background update check: 8s after launch + every 3h
        DispatchQueue.main.asyncAfter(deadline: .now() + 8.0) { [weak self] in
            guard let self, self.autoCheckUpdates else { return }
            self.updater.checkForUpdates(manual: false, skippedVersion: self.skippedVersion)
        }

        periodicUpdateTimer = Timer.scheduledTimer(withTimeInterval: 3 * 3600, repeats: true) { [weak self] _ in
            guard let self, self.autoCheckUpdates else { return }
            self.updater.checkForUpdates(manual: false, skippedVersion: self.skippedVersion)
        }

        // Recover Web Audio & WebKit CoreAudio stream after macOS wakes from sleep or unlocks
        let wsCenter = NSWorkspace.shared.notificationCenter
        wsCenter.addObserver(
            self,
            selector: #selector(handleDeepSystemWake),
            name: NSWorkspace.didWakeNotification,
            object: nil
        )
        wsCenter.addObserver(
            self,
            selector: #selector(handleLightWake),
            name: NSWorkspace.screensDidWakeNotification,
            object: nil
        )
        wsCenter.addObserver(
            self,
            selector: #selector(handleLightWake),
            name: NSWorkspace.sessionDidBecomeActiveNotification,
            object: nil
        )
        DistributedNotificationCenter.default().addObserver(
            self,
            selector: #selector(handleLightWake),
            name: Notification.Name("com.apple.screenIsUnlocked"),
            object: nil
        )

        // System wait-cursor monitor for automatic head spinner
        waitCursorTimer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
            self?.pollSystemWaitCursor()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        wakeRecoveryWorkItem?.cancel()
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        DistributedNotificationCenter.default().removeObserver(self)
        waitCursorTimer?.invalidate()
        periodicUpdateTimer?.invalidate()
        cursorHider.setHidden(false)
        inputMonitor.stop()
    }

    @objc private func handleDeepSystemWake() {
        wakeRecoveryWorkItem?.cancel()
        // Immediate audio context reset, followed by a fresh WKWebView once CoreAudio settles
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
            self?.overlay.recoverAudio(force: true)
        }
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.overlay.rebuildWebViewForWakeRecovery()
            let mouseLoc = NSEvent.mouseLocation
            self.overlay.sendMove(globalPoint: mouseLoc)
        }
        wakeRecoveryWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.4, execute: work)
    }

    @objc private func handleLightWake() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
            self?.overlay.recoverAudio(force: true)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
            self?.overlay.recoverAudio(force: true)
        }
    }

    private func pollSystemWaitCursor() {
        guard isEnabled && autoLoadingSpinner else {
            if lastSystemLoading {
                lastSystemLoading = false
                overlay.setSystemLoading(false)
            }
            return
        }

        let isWaiting = Self.isSystemCursorWaiting()
        if isWaiting != lastSystemLoading {
            lastSystemLoading = isWaiting
            overlay.setSystemLoading(isWaiting)
        }
    }

    private static func isSystemCursorWaiting() -> Bool {
        guard let cursor = NSCursor.currentSystem else { return false }
        let sel = NSSelectorFromString("_coreCursorType")
        guard cursor.responds(to: sel), let imp = cursor.method(for: sel) else { return false }
        typealias CoreCursorTypeFn = @convention(c) (AnyObject, Selector) -> Int
        let fn = unsafeBitCast(imp, to: CoreCursorTypeFn.self)
        let cursorType = fn(cursor, sel)
        // CoreCursor types: 4 = wait (spinning beachball), 16 = busyButClickable
        return cursorType == 4 || cursorType == 16
    }

    // MARK: - Preferences

    private func loadPreferences() {
        if let t = defaults.string(forKey: "cat.uiTheme"), t == "dark" || t == "light" || t == "system" {
            uiTheme = t
        }
        if let p = defaults.string(forKey: "cat.petType"), p == "macaw" || p == "cat" {
            petType = p
        }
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
            if s >= 0.5 && s <= 1.8 { catScale = s }
        }
        if defaults.object(forKey: "cat.yarn") != nil {
            yarnVisible = defaults.bool(forKey: "cat.yarn")
        }
        if defaults.object(forKey: "cat.opacity") != nil {
            catOpacity = max(30, min(100, defaults.integer(forKey: "cat.opacity")))
        }
        if defaults.object(forKey: "cat.showClickRipples") != nil {
            showClickRipples = defaults.bool(forKey: "cat.showClickRipples")
        }
        if defaults.object(forKey: "cat.cursorDistance") != nil {
            cursorDistance = max(0, min(100, defaults.integer(forKey: "cat.cursorDistance")))
        }
        if defaults.object(forKey: "cat.followSpeed") != nil {
            let sp = defaults.double(forKey: "cat.followSpeed")
            if sp >= 0.5 && sp <= 2.0 { followSpeed = sp }
        }
        if defaults.object(forKey: "cat.sleepDelay") != nil {
            sleepDelay = max(2, min(60, defaults.integer(forKey: "cat.sleepDelay")))
        }
        if defaults.object(forKey: "cat.allowClickSwat") != nil {
            allowClickSwat = defaults.bool(forKey: "cat.allowClickSwat")
        }
        if defaults.object(forKey: "cat.reducedMotion") != nil {
            reducedMotion = defaults.bool(forKey: "cat.reducedMotion")
        }
        if defaults.object(forKey: "cat.autoLoadingSpinner") != nil {
            autoLoadingSpinner = defaults.bool(forKey: "cat.autoLoadingSpinner")
        }
        if defaults.object(forKey: "cat.allowSleep") != nil {
            allowSleep = defaults.bool(forKey: "cat.allowSleep")
        }
        if defaults.object(forKey: "cat.allowSleepSounds") != nil {
            allowSleepSounds = defaults.bool(forKey: "cat.allowSleepSounds")
        }
        if defaults.object(forKey: "cat.allowScrollRoll") != nil {
            allowScrollRoll = defaults.bool(forKey: "cat.allowScrollRoll")
        }
        if defaults.object(forKey: "cat.allowShake") != nil {
            allowShake = defaults.bool(forKey: "cat.allowShake")
        }
        santaHat = defaults.bool(forKey: "cat.santaHat")
        earHats = defaults.bool(forKey: "cat.earHats")
        reindeerAntlers = defaults.bool(forKey: "cat.reindeerAntlers")
        festiveScarf = defaults.bool(forKey: "cat.festiveScarf")
        walnutVisible = defaults.bool(forKey: "cat.walnutVisible")
        ornamentVisible = defaults.bool(forKey: "cat.ornamentVisible")
        snowballVisible = defaults.bool(forKey: "cat.snowballVisible")
        snowballGrow = defaults.bool(forKey: "cat.snowballGrow")
        snowEffects = defaults.bool(forKey: "cat.snowEffects")
        sleepSnowfall = defaults.bool(forKey: "cat.sleepSnowfall")
        holidaySounds = defaults.bool(forKey: "cat.holidaySounds")
        if defaults.object(forKey: "cat.autoCheckUpdates") != nil {
            autoCheckUpdates = defaults.bool(forKey: "cat.autoCheckUpdates")
        }
        if let skip = defaults.string(forKey: "cat.skippedVersion") {
            skippedVersion = skip
        }
        startupPromptShown = defaults.bool(forKey: "cat.startupPromptShown")
    }

    private func savePreferences() {
        defaults.set(uiTheme, forKey: "cat.uiTheme")
        defaults.set(petType, forKey: "cat.petType")
        defaults.set(soundEnabled, forKey: "cat.sound")
        defaults.set(volume, forKey: "cat.volume")
        defaults.set(hideCursor, forKey: "cat.hideCursor")
        defaults.set(catScale, forKey: "cat.scale")
        defaults.set(yarnVisible, forKey: "cat.yarn")
        defaults.set(catOpacity, forKey: "cat.opacity")
        defaults.set(showClickRipples, forKey: "cat.showClickRipples")
        defaults.set(cursorDistance, forKey: "cat.cursorDistance")
        defaults.set(followSpeed, forKey: "cat.followSpeed")
        defaults.set(sleepDelay, forKey: "cat.sleepDelay")
        defaults.set(allowClickSwat, forKey: "cat.allowClickSwat")
        defaults.set(reducedMotion, forKey: "cat.reducedMotion")
        defaults.set(autoLoadingSpinner, forKey: "cat.autoLoadingSpinner")
        defaults.set(allowSleep, forKey: "cat.allowSleep")
        defaults.set(allowSleepSounds, forKey: "cat.allowSleepSounds")
        defaults.set(allowScrollRoll, forKey: "cat.allowScrollRoll")
        defaults.set(allowShake, forKey: "cat.allowShake")
        defaults.set(santaHat, forKey: "cat.santaHat")
        defaults.set(earHats, forKey: "cat.earHats")
        defaults.set(reindeerAntlers, forKey: "cat.reindeerAntlers")
        defaults.set(festiveScarf, forKey: "cat.festiveScarf")
        defaults.set(walnutVisible, forKey: "cat.walnutVisible")
        defaults.set(ornamentVisible, forKey: "cat.ornamentVisible")
        defaults.set(snowballVisible, forKey: "cat.snowballVisible")
        defaults.set(snowballGrow, forKey: "cat.snowballGrow")
        defaults.set(snowEffects, forKey: "cat.snowEffects")
        defaults.set(sleepSnowfall, forKey: "cat.sleepSnowfall")
        defaults.set(holidaySounds, forKey: "cat.holidaySounds")
        defaults.set(autoCheckUpdates, forKey: "cat.autoCheckUpdates")
        defaults.set(skippedVersion, forKey: "cat.skippedVersion")
        defaults.set(startupPromptShown, forKey: "cat.startupPromptShown")
    }

    private func pushConfigToOverlay() {
        overlay.setConfig([
            "petType": petType,
            "allowSleep": allowSleep,
            "allowSleepSounds": allowSleepSounds,
            "allowScrollRoll": allowScrollRoll,
            "allowShake": allowShake,
            "catOpacity": catOpacity,
            "showClickRipples": showClickRipples,
            "cursorDistance": cursorDistance,
            "followSpeed": followSpeed,
            "sleepDelay": sleepDelay,
            "allowClickSwat": allowClickSwat,
            "reducedMotion": reducedMotion,
            "santaHat": santaHat,
            "earHats": earHats,
            "reindeerAntlers": reindeerAntlers,
            "festiveScarf": festiveScarf,
            "walnutVisible": walnutVisible,
            "ornamentVisible": ornamentVisible,
            "snowballVisible": snowballVisible,
            "snowballGrow": snowballGrow,
            "snowEffects": snowEffects,
            "sleepSnowfall": sleepSnowfall,
            "holidaySounds": holidaySounds
        ])
    }

    private func applySettingsToOverlay() {
        overlay.setScale(catScale)
        overlay.setSound(soundEnabled && volume > 0)
        overlay.setVolume(volume)
        overlay.setHideCursor(hideCursor && isEnabled)
        overlay.setYarn(yarnVisible)
        pushConfigToOverlay()
        overlay.setEnabled(isEnabled)
    }

    // MARK: - Updater & Settings Window

    private func setupUpdater() {
        updater.onStateChanged = { [weak self] st in
            guard let self else { return }
            let hasUpdate = st.status == "available" || st.status == "downloading" || st.status == "installing"
            self.updateAvailableItem?.isHidden = !hasUpdate
            self.updateSeparatorItem?.isHidden = !hasUpdate
            if hasUpdate && !st.latestVersion.isEmpty {
                self.updateAvailableItem?.title = "Доступно обновление v\(st.latestVersion)…"
            }
            self.settingsWindow?.pushUpdateState(st.toDictionary())
        }

        updater.onUpdateAvailable = { [weak self] version, _ in
            guard let self else { return }
            if self.lastNotifiedVersion.caseInsensitiveCompare(version) == .orderedSame {
                return
            }
            self.lastNotifiedVersion = version
            NSApp.activate(ignoringOtherApps: true)
            let alert = NSAlert()
            alert.messageText = "Доступно обновление Cat Cursor v\(version)"
            alert.informativeText = "Хотите открыть настройки и обновить котика сейчас?"
            alert.addButton(withTitle: "Открыть обновление")
            alert.addButton(withTitle: "Позже")
            if alert.runModal() == .alertFirstButtonReturn {
                self.openSettings()
            }
        }
    }

    @objc private func openSettings() {
        if settingsWindow == nil {
            let ctrl = SettingsWindowController(initialTheme: uiTheme)
            ctrl.onAction = { [weak self] action, payload in
                self?.handleSettingsAction(action, payload: payload)
            }
            settingsWindow = ctrl
        } else {
            settingsWindow?.applyTheme(uiTheme)
        }
        pushSettingsState()
        settingsWindow?.pushUpdateState(updater.state.toDictionary())
        settingsWindow?.showOrActivate()
    }

    private func pushSettingsState() {
        let autostart = isLaunchAtLoginEnabled()
        settingsWindow?.pushState([
            "version": updater.currentVersion,
            "platform": "macos",
            "uiTheme": uiTheme,
            "petType": petType,
            "isEnabled": isEnabled,
            "catScale": catScale,
            "catOpacity": catOpacity,
            "hideCursor": hideCursor,
            "yarnVisible": yarnVisible,
            "showClickRipples": showClickRipples,
            "cursorDistance": cursorDistance,
            "followSpeed": followSpeed,
            "sleepDelay": sleepDelay,
            "allowClickSwat": allowClickSwat,
            "reducedMotion": reducedMotion,
            "autoLoadingSpinner": autoLoadingSpinner,
            "soundEnabled": soundEnabled,
            "volume": volume,
            "allowSleep": allowSleep,
            "allowSleepSounds": allowSleepSounds,
            "allowScrollRoll": allowScrollRoll,
            "allowShake": allowShake,
            "santaHat": santaHat,
            "earHats": earHats,
            "reindeerAntlers": reindeerAntlers,
            "festiveScarf": festiveScarf,
            "walnutVisible": walnutVisible,
            "ornamentVisible": ornamentVisible,
            "snowballVisible": snowballVisible,
            "snowballGrow": snowballGrow,
            "snowEffects": snowEffects,
            "sleepSnowfall": sleepSnowfall,
            "holidaySounds": holidaySounds,
            "launchAtStartup": autostart,
            "autoCheckUpdates": autoCheckUpdates,
            "showStartupPrompt": !startupPromptShown && !autostart
        ])
    }

    private func handleSettingsAction(_ action: String, payload: [String: Any]) {
        switch action {
        case "ready":
            pushSettingsState()
            settingsWindow?.pushUpdateState(updater.state.toDictionary())

        case "setSetting":
            guard let key = payload["key"] as? String else { return }
            applySettingFromUI(key: key, value: payload["value"])

        case "completeStartupPrompt":
            startupPromptShown = true
            let enable = (payload["enable"] as? Bool) ?? false
            if enable && !isLaunchAtLoginEnabled() {
                setLaunchAtLogin(true)
            }
            savePreferences()
            refreshMenuStates()
            pushSettingsState()

        case "triggerMeow":
            overlay.triggerMeow()

        case "toggleLoading":
            overlay.toggleLoading()

        case "resetSettings":
            resetSettings()

        case "checkUpdates":
            updater.checkForUpdates(manual: true, skippedVersion: nil)

        case "installUpdate":
            updater.downloadAndInstall { [weak self] in
                self?.quitApp()
            }

        case "skipUpdate":
            if !updater.state.latestVersion.isEmpty {
                skippedVersion = updater.state.latestVersion
                savePreferences()
            }
            updateAvailableItem?.isHidden = true
            updateSeparatorItem?.isHidden = true
            settingsWindow?.pushUpdateState(UpdateState(
                status: "idle",
                message: "Версия пропущена. Вы всегда можете нажать «Проверить»."
            ).toDictionary())

        case "openReleasePage":
            updater.openReleasePage()

        default:
            break
        }
    }

    private func applySettingFromUI(key: String, value: Any?) {
        switch key {
        case "uiTheme":
            if let raw = value as? String {
                uiTheme = (raw == "dark" || raw == "light") ? raw : "system"
                settingsWindow?.applyTheme(uiTheme)
                savePreferences()
            }
        case "petType":
            if let raw = value as? String {
                petType = (raw == "macaw") ? "macaw" : "cat"
                pushConfigToOverlay()
                savePreferences()
                refreshMenuStates()
            }

        case "isEnabled":
            if let v = value as? Bool { setEnabled(v) }

        case "catScale":
            if let v = value as? Double {
                catScale = max(0.5, min(1.8, v))
                overlay.setScale(catScale)
                savePreferences()
                refreshMenuStates()
            }

        case "hideCursor":
            if let v = value as? Bool {
                hideCursor = v
                let activeHide = hideCursor && isEnabled
                cursorHider.setHidden(activeHide)
                overlay.setHideCursor(activeHide)
                savePreferences()
                refreshMenuStates()
            }

        case "yarnVisible":
            if let v = value as? Bool {
                yarnVisible = v
                overlay.setYarn(yarnVisible)
                savePreferences()
                refreshMenuStates()
            }

        case "soundEnabled":
            if let v = value as? Bool {
                soundEnabled = v
                if soundEnabled && volume == 0 { volume = 60 }
                overlay.setVolume(volume)
                overlay.setSound(soundEnabled && volume > 0)
                savePreferences()
                refreshMenuStates()
                pushSettingsState()
            }

        case "volume":
            if let num = value as? NSNumber {
                volume = max(0, min(100, num.intValue))
                soundEnabled = volume > 0
                overlay.setVolume(volume)
                overlay.setSound(soundEnabled)
                savePreferences()
                refreshMenuStates()
            }

        case "allowSleep":
            if let v = value as? Bool {
                allowSleep = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "allowSleepSounds":
            if let v = value as? Bool {
                allowSleepSounds = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "allowScrollRoll":
            if let v = value as? Bool {
                allowScrollRoll = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "allowShake":
            if let v = value as? Bool {
                allowShake = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "catOpacity":
            if let num = value as? NSNumber {
                catOpacity = max(30, min(100, num.intValue))
                pushConfigToOverlay()
                savePreferences()
            }

        case "showClickRipples":
            if let v = value as? Bool {
                showClickRipples = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "cursorDistance":
            if let num = value as? NSNumber {
                cursorDistance = max(0, min(100, num.intValue))
                pushConfigToOverlay()
                savePreferences()
            }

        case "followSpeed":
            if let num = value as? NSNumber {
                followSpeed = max(0.5, min(2.0, num.doubleValue))
                pushConfigToOverlay()
                savePreferences()
            }

        case "sleepDelay":
            if let num = value as? NSNumber {
                sleepDelay = max(2, min(60, num.intValue))
                pushConfigToOverlay()
                savePreferences()
            }

        case "allowClickSwat":
            if let v = value as? Bool {
                allowClickSwat = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "reducedMotion":
            if let v = value as? Bool {
                reducedMotion = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "autoLoadingSpinner":
            if let v = value as? Bool {
                autoLoadingSpinner = v
                if !autoLoadingSpinner && lastSystemLoading {
                    lastSystemLoading = false
                    overlay.setSystemLoading(false)
                }
                savePreferences()
            }

        case "santaHat":
            if let v = value as? Bool {
                santaHat = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "earHats":
            if let v = value as? Bool {
                earHats = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "reindeerAntlers":
            if let v = value as? Bool {
                reindeerAntlers = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "festiveScarf":
            if let v = value as? Bool {
                festiveScarf = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "walnutVisible":
            if let v = value as? Bool {
                walnutVisible = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "ornamentVisible":
            if let v = value as? Bool {
                ornamentVisible = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "snowballVisible":
            if let v = value as? Bool {
                snowballVisible = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "snowballGrow":
            if let v = value as? Bool {
                snowballGrow = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "snowEffects":
            if let v = value as? Bool {
                snowEffects = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "sleepSnowfall":
            if let v = value as? Bool {
                sleepSnowfall = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "holidaySounds":
            if let v = value as? Bool {
                holidaySounds = v
                pushConfigToOverlay()
                savePreferences()
            }

        case "launchAtStartup":
            if let v = value as? Bool {
                startupPromptShown = true
                setLaunchAtLogin(v)
                savePreferences()
                refreshMenuStates()
                pushSettingsState()
            }

        case "autoCheckUpdates":
            if let v = value as? Bool {
                autoCheckUpdates = v
                savePreferences()
            }

        default:
            break
        }
    }

    private func resetSettings() {
        uiTheme = "system"
        petType = "cat"
        isEnabled = true
        hideCursor = false
        soundEnabled = true
        volume = 60
        yarnVisible = false
        catScale = 1.0
        catOpacity = 100
        showClickRipples = true
        cursorDistance = 0
        followSpeed = 1.0
        sleepDelay = 3
        allowClickSwat = true
        reducedMotion = false
        autoLoadingSpinner = true
        allowSleep = true
        allowSleepSounds = true
        allowScrollRoll = true
        allowShake = true
        santaHat = false
        earHats = false
        reindeerAntlers = false
        festiveScarf = false
        walnutVisible = false
        ornamentVisible = false
        snowballVisible = false
        snowballGrow = false
        snowEffects = false
        sleepSnowfall = false
        holidaySounds = false
        autoCheckUpdates = true
        skippedVersion = ""

        cursorHider.setHidden(false)
        overlay.show()
        settingsWindow?.applyTheme(uiTheme)
        applySettingsToOverlay()
        savePreferences()
        refreshMenuStates()
        pushSettingsState()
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
            button.toolTip = "Cat Cursor v\(updater.currentVersion)"
        }

        let menu = NSMenu()
        menu.delegate = self

        updateAvailableItem = NSMenuItem(title: "Доступно обновление…", action: #selector(openSettings), keyEquivalent: "")
        updateAvailableItem.target = self
        updateAvailableItem.isHidden = true
        menu.addItem(updateAvailableItem)

        updateSeparatorItem = .separator()
        updateSeparatorItem.isHidden = true
        menu.addItem(updateSeparatorItem)

        let settingsItem = NSMenuItem(title: "Настройки…", action: #selector(openSettings), keyEquivalent: ",")
        settingsItem.target = self
        menu.addItem(settingsItem)

        menu.addItem(.separator())

        activeItem = NSMenuItem(title: "Кот активен", action: #selector(toggleActive), keyEquivalent: "p")
        activeItem.target = self
        menu.addItem(activeItem)

        voiceItem = NSMenuItem(title: "Мяу!", action: #selector(triggerMeow), keyEquivalent: "")
        voiceItem.target = self
        menu.addItem(voiceItem)

        soundItem = NSMenuItem(title: "Звук вкл/выкл", action: #selector(toggleSound), keyEquivalent: "m")
        soundItem.target = self
        menu.addItem(soundItem)

        menu.addItem(.separator())

        loginItem = NSMenuItem(title: "Запускать вместе с системой", action: #selector(toggleLaunchAtLogin), keyEquivalent: "")
        loginItem.target = self
        menu.addItem(loginItem)

        let checkUpdatesItem = NSMenuItem(title: "Проверить обновления…", action: #selector(checkUpdatesManual), keyEquivalent: "")
        checkUpdatesItem.target = self
        menu.addItem(checkUpdatesItem)

        accessibilityItem = NSMenuItem(title: "Универсальный доступ…", action: #selector(openAccessibility), keyEquivalent: "")
        accessibilityItem.target = self
        menu.addItem(accessibilityItem)

        menu.addItem(.separator())

        let quitItem = NSMenuItem(title: "Выход", action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        statusItem.menu = menu
        refreshMenuStates()
    }

    func menuWillOpen(_ menu: NSMenu) {
        refreshMenuStates()
    }

    private func refreshMenuStates() {
        let isMacaw = (petType == "macaw")
        activeItem.title = isMacaw ? "Попугай активен" : "Кот активен"
        voiceItem.title = isMacaw ? "Чирик!" : "Мяу!"
        activeItem.state = isEnabled ? .on : .off
        soundItem.state = (soundEnabled && volume > 0) ? .on : .off
        loginItem.state = isLaunchAtLoginEnabled() ? .on : .off

        let trusted = InputMonitor.isAccessibilityTrusted
        accessibilityItem.isHidden = trusted
        if !trusted {
            accessibilityItem.title = "Выдать Универсальный доступ…"
            accessibilityItem.isEnabled = true
        }
    }

    // MARK: - Actions

    private func setEnabled(_ enabled: Bool) {
        isEnabled = enabled
        overlay.setEnabled(isEnabled)
        overlay.setHideCursor(hideCursor && isEnabled)
        if isEnabled {
            overlay.show()
            if hideCursor { cursorHider.setHidden(true) }
        } else {
            if lastSystemLoading {
                lastSystemLoading = false
                overlay.setSystemLoading(false)
            }
            cursorHider.setHidden(false)
            overlay.hide()
        }
        refreshMenuStates()
        pushSettingsState()
    }

    @objc private func toggleActive() {
        setEnabled(!isEnabled)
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
        pushSettingsState()
    }

    @objc private func triggerMeow() {
        overlay.triggerMeow()
    }

    private static let launchAgentLabel = "com.catcursor.app"

    private var launchAgentURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/LaunchAgents/\(Self.launchAgentLabel).plist")
    }

    private func repairLaunchAtLoginIfNeeded() {
        let fm = FileManager.default
        if fm.fileExists(atPath: launchAgentURL.path) {
            writeLaunchAgentPlist()
            unregisterLegacySMAppService()
            return
        }
        if #available(macOS 13.0, *), SMAppService.mainApp.status == .enabled {
            // Migrate legacy SMAppService registration to reliable LaunchAgent
            writeLaunchAgentPlist()
            unregisterLegacySMAppService()
        }
    }

    private func unregisterLegacySMAppService() {
        if #available(macOS 13.0, *) {
            if SMAppService.mainApp.status == .enabled {
                try? SMAppService.mainApp.unregister()
            }
        }
    }

    private func writeLaunchAgentPlist() {
        guard let execPath = Bundle.main.executablePath, !execPath.isEmpty else { return }
        let fm = FileManager.default
        let dir = launchAgentURL.deletingLastPathComponent()
        do {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let plist: [String: Any] = [
                "Label": Self.launchAgentLabel,
                "ProgramArguments": [execPath],
                "RunAtLoad": true,
                "KeepAlive": false,
                "ProcessType": "Interactive"
            ]
            let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
            try data.write(to: launchAgentURL, options: .atomic)
        } catch {
            NSLog("CatCursor: LaunchAgent write failed: \(error)")
        }
    }

    private func isLaunchAtLoginEnabled() -> Bool {
        let fm = FileManager.default
        if fm.fileExists(atPath: launchAgentURL.path) {
            if let data = try? Data(contentsOf: launchAgentURL),
               let dict = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any],
               let args = dict["ProgramArguments"] as? [String],
               let path = args.first {
                return fm.fileExists(atPath: path)
            }
            return true
        }
        if #available(macOS 13.0, *) {
            return SMAppService.mainApp.status == .enabled
        }
        return false
    }

    private func setLaunchAtLogin(_ enable: Bool) {
        let fm = FileManager.default
        if enable {
            writeLaunchAgentPlist()
            unregisterLegacySMAppService()
        } else {
            try? fm.removeItem(at: launchAgentURL)
            unregisterLegacySMAppService()
        }
    }

    @objc private func toggleLaunchAtLogin() {
        startupPromptShown = true
        setLaunchAtLogin(!isLaunchAtLoginEnabled())
        savePreferences()
        refreshMenuStates()
        pushSettingsState()
    }

    @objc private func checkUpdatesManual() {
        openSettings()
        updater.checkForUpdates(manual: true, skippedVersion: nil)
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
