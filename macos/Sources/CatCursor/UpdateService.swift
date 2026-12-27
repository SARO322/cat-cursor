import AppKit
import Foundation

struct UpdateState {
    var status: String = "idle" // idle | checking | upToDate | available | downloading | installing | error
    var latestVersion: String = ""
    var notes: String = ""
    var progress: Int = 0
    var message: String = ""
    var canAutoInstall: Bool = true

    func toDictionary() -> [String: Any] {
        return [
            "status": status,
            "latestVersion": latestVersion,
            "notes": notes,
            "progress": progress,
            "message": message,
            "canAutoInstall": canAutoInstall
        ]
    }
}

final class UpdateService: NSObject, URLSessionDownloadDelegate {
    private let latestReleaseAPI = URL(string: "https://api.github.com/repos/SARO322/cat-cursor/releases/latest")!
    private let fallbackReleaseURL = URL(string: "https://github.com/SARO322/cat-cursor/releases/latest")!

    let currentVersion: String
    private(set) var state = UpdateState()
    private(set) var latestZipURL: URL?
    private(set) var latestDmgURL: URL?
    private(set) var latestReleaseURL: URL

    var onStateChanged: ((UpdateState) -> Void)?
    var onUpdateAvailable: ((String, String) -> Void)?

    private var isBusy = false
    private var downloadSession: URLSession?
    private var prepareExitHandler: (() -> Void)?
    private var pendingVersion = ""

    override init() {
        let shortVer = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String
        self.currentVersion = (shortVer?.isEmpty == false) ? shortVer! : "1.2.0"
        self.latestReleaseURL = fallbackReleaseURL
        super.init()
    }

    private func publish(_ next: UpdateState) {
        DispatchQueue.main.async {
            self.state = next
            self.onStateChanged?(next)
        }
    }

    func checkForUpdates(manual: Bool, skippedVersion: String?) {
        if isBusy { return }
        isBusy = true

        if manual {
            publish(UpdateState(status: "checking", message: "Проверяем обновления…"))
        }

        var req = URLRequest(url: latestReleaseAPI, timeoutInterval: 15)
        req.setValue("CatCursor-macOS/\(currentVersion)", forHTTPHeaderField: "User-Agent")
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")

        URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
            guard let self else { return }
            defer { self.isBusy = false }

            if error != nil {
                if manual {
                    self.publish(UpdateState(status: "error", message: "Нет подключения к GitHub. Попробуйте позже."))
                }
                return
            }

            if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                if manual {
                    self.publish(UpdateState(status: "error", message: "Не удалось проверить обновления (HTTP \(http.statusCode))"))
                }
                return
            }

            guard let data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                if manual {
                    self.publish(UpdateState(status: "error", message: "Некорректный ответ от GitHub."))
                }
                return
            }

            let rawTag = (json["tag_name"] as? String) ?? ""
            let cleanVer = rawTag.trimmingCharacters(in: .whitespacesAndNewlines)
                .trimmingCharacters(in: CharacterSet(charactersIn: "vV"))
            let body = (json["body"] as? String) ?? ""
            if let htmlStr = json["html_url"] as? String, let u = URL(string: htmlStr) {
                self.latestReleaseURL = u
            } else {
                self.latestReleaseURL = self.fallbackReleaseURL
            }

            var zipURL: URL?
            var dmgURL: URL?
            if let assets = json["assets"] as? [[String: Any]] {
                for asset in assets {
                    let name = (asset["name"] as? String) ?? ""
                    let urlStr = (asset["browser_download_url"] as? String) ?? ""
                    guard let u = URL(string: urlStr) else { continue }
                    if name.lowercased().hasSuffix(".app.zip") {
                        zipURL = u
                    } else if name.lowercased().hasSuffix(".dmg") {
                        dmgURL = u
                    }
                }
            }
            self.latestZipURL = zipURL
            self.latestDmgURL = dmgURL

            if Self.isNewer(candidate: cleanVer, current: self.currentVersion) {
                let hasMacAsset = (zipURL != nil || dmgURL != nil)
                if !hasMacAsset {
                    if manual {
                        self.publish(UpdateState(
                            status: "upToDate",
                            message: "Обновление v\(cleanVer) ещё собирается для macOS. Попробуйте позже."
                        ))
                    }
                    return
                }

                let skipClean = (skippedVersion ?? "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                    .trimmingCharacters(in: CharacterSet(charactersIn: "vV"))
                if !manual && !skipClean.isEmpty && skipClean.caseInsensitiveCompare(cleanVer) == .orderedSame {
                    return
                }

                let canSwap = self.canAutoSwapBundle() && zipURL != nil
                self.publish(UpdateState(
                    status: "available",
                    latestVersion: cleanVer,
                    notes: body,
                    canAutoInstall: canSwap
                ))
                DispatchQueue.main.async {
                    self.onUpdateAvailable?(cleanVer, body)
                }
            } else if manual {
                self.publish(UpdateState(
                    status: "upToDate",
                    message: "Установлена последняя версия (v\(self.currentVersion))"
                ))
            }
        }.resume()
    }

    func downloadAndInstall(prepareExit: @escaping () -> Void) {
        if isBusy { return }

        guard canAutoSwapBundle(), let zipURL = latestZipURL else {
            NSWorkspace.shared.open(latestDmgURL ?? latestReleaseURL)
            return
        }

        isBusy = true
        pendingVersion = state.latestVersion
        prepareExitHandler = prepareExit

        publish(UpdateState(
            status: "downloading",
            latestVersion: pendingVersion,
            progress: 0,
            canAutoInstall: true
        ))

        let config = URLSessionConfiguration.default
        config.httpAdditionalHeaders = ["User-Agent": "CatCursor-macOS/\(currentVersion)"]
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        downloadSession = session
        session.downloadTask(with: zipURL).resume()
    }

    func openReleasePage() {
        NSWorkspace.shared.open(latestReleaseURL)
    }

    private func canAutoSwapBundle() -> Bool {
        let bundleURL = Bundle.main.bundleURL
        guard bundleURL.pathExtension == "app" else { return false }
        let parent = bundleURL.deletingLastPathComponent()
        return FileManager.default.isWritableFile(atPath: parent.path)
    }

    // MARK: - URLSessionDownloadDelegate

    func urlSession(_ session: URLSession,
                    downloadTask: URLSessionDownloadTask,
                    didWriteData bytesWritten: Int64,
                    totalBytesWritten: Int64,
                    totalBytesExpectedToWrite: Int64) {
        guard totalBytesExpectedToWrite > 0 else { return }
        let pct = max(0, min(100, Int((totalBytesWritten * 100) / totalBytesExpectedToWrite)))
        if pct != state.progress {
            publish(UpdateState(
                status: "downloading",
                latestVersion: pendingVersion,
                progress: pct,
                canAutoInstall: true
            ))
        }
    }

    func urlSession(_ session: URLSession,
                    downloadTask: URLSessionDownloadTask,
                    didFinishDownloadingTo location: URL) {
        defer {
            session.finishTasksAndInvalidate()
            downloadSession = nil
            isBusy = false
        }

        do {
            let fm = FileManager.default
            let staging = fm.temporaryDirectory.appendingPathComponent("catcursor-update-\(UUID().uuidString)")
            try fm.createDirectory(at: staging, withIntermediateDirectories: true)

            let zipDest = staging.appendingPathComponent("CatCursor.app.zip")
            try fm.moveItem(at: location, to: zipDest)

            let extractDir = staging.appendingPathComponent("extracted")
            try fm.createDirectory(at: extractDir, withIntermediateDirectories: true)

            let ditto = Process()
            ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
            ditto.arguments = ["-xk", zipDest.path, extractDir.path]
            try ditto.run()
            ditto.waitUntilExit()

            let newApp = extractDir.appendingPathComponent("CatCursor.app")
            guard ditto.terminationStatus == 0, fm.fileExists(atPath: newApp.path) else {
                throw NSError(domain: "CatCursor", code: 1, userInfo: [NSLocalizedDescriptionKey: "Не удалось распаковать архив обновления."])
            }

            publish(UpdateState(
                status: "installing",
                latestVersion: pendingVersion,
                progress: 100,
                canAutoInstall: true
            ))

            let currentApp = Bundle.main.bundleURL.path
            let pid = ProcessInfo.processInfo.processIdentifier
            let scriptURL = staging.appendingPathComponent("apply-update.sh")
            let script = """
            #!/bin/sh
            while kill -0 \(pid) 2>/dev/null; do
              sleep 0.3
            done
            rm -rf "\(currentApp)"
            mv "\(newApp.path)" "\(currentApp)"
            xattr -cr "\(currentApp)" 2>/dev/null || true
            open -n "\(currentApp)"
            rm -rf "\(staging.path)"
            """
            try script.write(to: scriptURL, atomically: true, encoding: .utf8)
            try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: scriptURL.path)

            let launcher = Process()
            launcher.executableURL = URL(fileURLWithPath: "/bin/sh")
            launcher.arguments = [scriptURL.path]
            try launcher.run()

            DispatchQueue.main.async {
                self.prepareExitHandler?()
            }
        } catch {
            publish(UpdateState(
                status: "error",
                message: "Ошибка установки: \(error.localizedDescription)"
            ))
            if let dmg = latestDmgURL {
                DispatchQueue.main.async {
                    NSWorkspace.shared.open(dmg)
                }
            }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error else { return }
        isBusy = false
        downloadSession = nil
        publish(UpdateState(
            status: "error",
            message: "Ошибка загрузки: \(error.localizedDescription)"
        ))
    }

    // MARK: - SemVer Comparison

    static func isNewer(candidate: String, current: String) -> Bool {
        let a = parseSemVer(candidate)
        let b = parseSemVer(current)
        for i in 0..<3 {
            if a[i] != b[i] { return a[i] > b[i] }
        }
        return false
    }

    private static func parseSemVer(_ raw: String) -> [Int] {
        let cleaned = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "vV"))
            .split(separator: "-")
            .first
            .map(String.init) ?? ""
        let parts = cleaned.split(separator: ".").compactMap { Int($0) }
        return [
            parts.count > 0 ? parts[0] : 0,
            parts.count > 1 ? parts[1] : 0,
            parts.count > 2 ? parts[2] : 0
        ]
    }
}
