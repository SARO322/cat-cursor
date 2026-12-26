import AppKit
import ApplicationServices

/// Global mouse and scroll monitor feeding events into OverlayWindowController at up to 120fps.
final class InputMonitor {
    private var globalMonitor: Any?
    private var localMonitor: Any?
    private var lastMoveTime: CFTimeInterval = 0
    private let moveMinInterval: CFTimeInterval = 1.0 / 120.0

    var onMove: ((NSPoint) -> Void)?
    var onMouseDown: ((NSPoint, Int) -> Void)?
    var onMouseUp: ((NSPoint, Int) -> Void)?
    var onScroll: ((CGFloat, CGFloat) -> Void)?

    static var isAccessibilityTrusted: Bool {
        AXIsProcessTrusted()
    }

    static func requestAccessibilityPrompt() {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        let options = [key: true] as CFDictionary
        _ = AXIsProcessTrustedWithOptions(options)
    }

    static func openAccessibilitySettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
    }

    func start() {
        stop()
        let mask: NSEvent.EventTypeMask = [
            .mouseMoved,
            .leftMouseDragged,
            .rightMouseDragged,
            .otherMouseDragged,
            .leftMouseDown,
            .rightMouseDown,
            .otherMouseDown,
            .leftMouseUp,
            .rightMouseUp,
            .otherMouseUp,
            .scrollWheel
        ]

        globalMonitor = NSEvent.addGlobalMonitorForEvents(matching: mask) { [weak self] event in
            self?.handle(event)
        }

        localMonitor = NSEvent.addLocalMonitorForEvents(matching: mask) { [weak self] event in
            self?.handle(event)
            return event
        }
    }

    func stop() {
        if let m = globalMonitor {
            NSEvent.removeMonitor(m)
            globalMonitor = nil
        }
        if let m = localMonitor {
            NSEvent.removeMonitor(m)
            localMonitor = nil
        }
    }

    private func handle(_ event: NSEvent) {
        let loc = NSEvent.mouseLocation
        switch event.type {
        case .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged:
            let now = CACurrentMediaTime()
            if now - lastMoveTime >= moveMinInterval {
                lastMoveTime = now
                onMove?(loc)
            }
        case .leftMouseDown:
            let button = event.modifierFlags.contains(.control) ? 2 : 0
            onMouseDown?(loc, button)
        case .rightMouseDown:
            onMouseDown?(loc, 2)
        case .otherMouseDown:
            onMouseDown?(loc, 1)
        case .leftMouseUp:
            onMouseUp?(loc, 0)
        case .rightMouseUp:
            onMouseUp?(loc, 2)
        case .otherMouseUp:
            onMouseUp?(loc, 1)
        case .scrollWheel:
            onScroll?(-event.scrollingDeltaX, -event.scrollingDeltaY)
        default:
            break
        }
    }
}
