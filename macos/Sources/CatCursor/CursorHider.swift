import Foundation
import CoreGraphics
import AppKit

/// Best-effort system cursor hider for macOS.
/// Uses dynamic symbol lookup for background cursor control and always restores
/// cursor visibility when disabled or when the app exits.
final class CursorHider {
    private typealias CGSMainConnectionIDFn = @convention(c) () -> UInt32
    private typealias CGSSetConnectionPropertyFn = @convention(c) (UInt32, UInt32, CFString, CFTypeRef) -> CGError

    private var isHidden = false
    private var reassertTimer: Timer?
    private var mainConnectionIDFn: CGSMainConnectionIDFn?
    private var setConnectionPropertyFn: CGSSetConnectionPropertyFn?

    init() {
        loadBackgroundCursorSymbols()
    }

    deinit {
        setHidden(false)
    }

    private func loadBackgroundCursorSymbols() {
        guard let handle = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_LAZY) else {
            return
        }
        if let sym1 = dlsym(handle, "CGSMainConnectionID") {
            mainConnectionIDFn = unsafeBitCast(sym1, to: CGSMainConnectionIDFn.self)
        }
        if let sym2 = dlsym(handle, "CGSSetConnectionProperty") {
            setConnectionPropertyFn = unsafeBitCast(sym2, to: CGSSetConnectionPropertyFn.self)
        }
    }

    private func allowBackgroundCursorControl() {
        guard let getCID = mainConnectionIDFn, let setProp = setConnectionPropertyFn else { return }
        let cid = getCID()
        let key = "SetsCursorInBackground" as CFString
        _ = setProp(cid, cid, key, kCFBooleanTrue)
    }

    func setHidden(_ hide: Bool) {
        guard hide != isHidden else { return }
        isHidden = hide

        if hide {
            allowBackgroundCursorControl()
            CGDisplayHideCursor(CGMainDisplayID())
            // macOS occasionally un-hides the cursor when switching spaces/apps; gently reassert.
            reassertTimer?.invalidate()
            reassertTimer = Timer.scheduledTimer(withTimeInterval: 0.45, repeats: true) { [weak self] _ in
                guard let self, self.isHidden else { return }
                self.allowBackgroundCursorControl()
                CGDisplayHideCursor(CGMainDisplayID())
            }
        } else {
            reassertTimer?.invalidate()
            reassertTimer = nil
            // Call show a few times in case display hide count incremented
            for _ in 0..<4 {
                CGDisplayShowCursor(CGMainDisplayID())
            }
        }
    }
}
