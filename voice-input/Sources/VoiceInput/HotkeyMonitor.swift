import AppKit
import VoiceInputCore

/// Watches the trigger key through an active event tap. The tap needs Accessibility permission.
/// It never swallows the trigger itself, so a lone Right Option press behaves as it always did.
/// It swallows Escape only while a dictation is live, so Escape keeps working everywhere else.
final class HotkeyMonitor {
    var trigger: TriggerKey = .rightOption { didSet { triggerDown = false } }
    var onEvent: (TriggerEvent) -> Void = { _ in }
    var shouldSwallowEscape: () -> Bool = { false }

    private var tap: CFMachPort?
    private var triggerDown = false
    static let escapeKeyCode: Int64 = 53

    var isRunning: Bool { tap != nil }

    /// Returns false until Accessibility is granted. Safe to call repeatedly.
    func start() -> Bool {
        if tap != nil { return true }
        let mask = (1 << CGEventType.flagsChanged.rawValue) | (1 << CGEventType.keyDown.rawValue)
        let callback: CGEventTapCallBack = { _, type, event, refcon in
            guard let refcon = refcon else { return Unmanaged.passUnretained(event) }
            return Unmanaged<HotkeyMonitor>.fromOpaque(refcon).takeUnretainedValue().handle(type: type, event: event)
        }
        guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap,
                                          eventsOfInterest: CGEventMask(mask), callback: callback,
                                          userInfo: Unmanaged.passUnretained(self).toOpaque()) else { return false }
        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        CFRunLoopAddSource(CFRunLoopGetMain(), source, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        self.tap = tap
        return true
    }

    private func handle(type: CGEventType, event: CGEvent) -> Unmanaged<CGEvent>? {
        switch type {
        case .tapDisabledByTimeout, .tapDisabledByUserInput:
            // The system disables a tap whose callback was slow. Turn it back on or the shortcut dies silently.
            if let tap = tap { CGEvent.tapEnable(tap: tap, enable: true) }
        case .flagsChanged:
            let code = event.getIntegerValueField(.keyboardEventKeycode)
            if code == trigger.keyCode {
                let down = event.flags.rawValue & trigger.deviceMask != 0
                guard down != triggerDown else { break }
                triggerDown = down
                let now = ProcessInfo.processInfo.systemUptime
                if !down {
                    onEvent(.triggerUp(at: now))
                } else if !event.flags.intersection(trigger.chordFlags).isEmpty {
                    onEvent(.otherKey)
                } else {
                    onEvent(.triggerDown(at: now))
                }
            } else if triggerDown {
                onEvent(.otherKey)
            }
        case .keyDown:
            if event.getIntegerValueField(.keyboardEventKeycode) == Self.escapeKeyCode && shouldSwallowEscape() {
                onEvent(.escape)
                return nil
            }
            if triggerDown { onEvent(.otherKey) }
        default:
            break
        }
        return Unmanaged.passUnretained(event)
    }
}
