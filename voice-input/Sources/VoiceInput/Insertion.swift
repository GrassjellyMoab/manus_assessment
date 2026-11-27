import AppKit
import ApplicationServices
import Carbon.HIToolbox

/// The focused field at the moment the trigger went down. Text goes back to this app or nowhere.
struct FocusSnapshot {
    let pid: pid_t
    let bundleID: String?
    let appName: String
    /// The focused element itself, so insertion can tell whether the user clicked into another field of the same app.
    let element: AXUIElement?
    let role: String?
    let subrole: String?
    let valueSettable: Bool
    /// Up to 100 characters before the cursor or selection, when the app exposes them.
    let precedingText: String?

    var isSecure: Bool { subrole == (kAXSecureTextFieldSubrole as String) }

    /// Roles that certainly do not take typed text: Finder lists, the desktop, buttons, a web page with no field focused.
    static let nonTextRoles: Set<String> = [
        "AXList", "AXOutline", "AXTable", "AXBrowser", "AXScrollArea", "AXButton", "AXImage", "AXWindow",
        "AXApplication", "AXMenuBar", "AXMenuItem", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXWebArea",
    ]

    /// Many Electron apps expose no focused element at all. Those still get the paste, because refusing would break them.
    var acceptsText: Bool {
        guard let role = role else { return true }
        return valueSettable || !Self.nonTextRoles.contains(role)
    }
}

enum FocusInspector {
    static func capture() -> FocusSnapshot {
        let app = NSWorkspace.shared.frontmostApplication
        let pid = app?.processIdentifier ?? 0
        var role: String?
        var subrole: String?
        var settable = false
        var preceding: String?
        var element: AXUIElement?
        if pid != 0 {
            if let focused = focusedElement(pid) {
                element = focused
                role = attribute(focused, kAXRoleAttribute)
                subrole = attribute(focused, kAXSubroleAttribute)
                var flag: DarwinBoolean = false
                if AXUIElementIsAttributeSettable(focused, kAXValueAttribute as CFString, &flag) == .success { settable = flag.boolValue }
                preceding = precedingText(focused)
            }
        }
        return FocusSnapshot(pid: pid, bundleID: app?.bundleIdentifier, appName: app?.localizedName ?? "Unknown app", element: element,
                             role: role, subrole: subrole, valueSettable: settable, precedingText: preceding)
    }

    static func focusedElement(_ pid: pid_t) -> AXUIElement? {
        let axApp = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(axApp, 0.25)
        guard let focused: AXUIElement = attribute(axApp, kAXFocusedUIElementAttribute) else { return nil }
        AXUIElementSetMessagingTimeout(focused, 0.25)
        return focused
    }

    private static func attribute<T>(_ element: AXUIElement, _ name: String) -> T? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success, let v = value else { return nil }
        // AXUIElement is a CF type, so `as?` cannot check it. Compare type IDs instead.
        if T.self == AXUIElement.self { return CFGetTypeID(v) == AXUIElementGetTypeID() ? (v as! T) : nil }
        return v as? T
    }

    private static func precedingText(_ element: AXUIElement) -> String? {
        guard let rangeValue: AXValue = attribute(element, kAXSelectedTextRangeAttribute) else { return nil }
        var range = CFRange()
        guard AXValueGetValue(rangeValue, .cfRange, &range) else { return nil }
        if range.location == 0 { return "" }
        guard range.location > 0 else { return nil }
        let start = max(0, range.location - 100)
        var wanted = CFRange(location: start, length: range.location - start)
        guard let param = AXValueCreate(.cfRange, &wanted) else { return nil }
        var out: CFTypeRef?
        guard AXUIElementCopyParameterizedAttributeValue(element, kAXStringForRangeParameterizedAttribute as CFString, param, &out) == .success else { return nil }
        return out as? String
    }
}

enum InsertDecision: Equatable {
    case paste
    case copy(reason: String)
}

/// Types text by pasting it, then puts the user's clipboard back. One Cmd+Z undoes the whole dictation.
enum Inserter {
    static let transientType = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
    /// How long the target app has to read the pasteboard before the old contents return.
    static let restoreDelay: TimeInterval = 0.5
    /// Keycode of V on ANSI layouts. Other layouts are listed as a known limit in the README.
    static let vKeyCode: CGKeyCode = 9

    static func decide(for target: FocusSnapshot) -> InsertDecision {
        if NSWorkspace.shared.frontmostApplication?.processIdentifier != target.pid { return .copy(reason: "You switched apps") }
        // Apps with no AX element (many Electron apps) fall back to the pid check above.
        if let before = target.element, let now = FocusInspector.focusedElement(target.pid), !CFEqual(before, now) {
            return .copy(reason: "Focus moved")
        }
        if !target.acceptsText { return .copy(reason: "No text field") }
        if IsSecureEventInputEnabled() { return .copy(reason: "Secure input is on") }
        return .paste
    }

    static func copy(_ text: String) {
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(text, forType: .string)
    }

    private typealias Snapshot = [[NSPasteboard.PasteboardType: Data]]
    /// The user's clipboard while one of our pastes is in flight. A second paste inside the window must restore this, not our own text.
    private static var pending: (saved: Snapshot, ours: Int, restore: DispatchWorkItem)?

    /// Known limits: a crash inside the window loses the user's clipboard, and an app slower than `restoreDelay` to read it pastes the old contents.
    static func paste(_ text: String) {
        let pb = NSPasteboard.general
        let saved: Snapshot
        if let p = pending { p.restore.cancel() }
        if let p = pending, p.ours == pb.changeCount {
            saved = p.saved
        } else {
            saved = (pb.pasteboardItems ?? []).map { item in
                var types = [NSPasteboard.PasteboardType: Data]()
                for t in item.types { if let d = item.data(forType: t) { types[t] = d } }
                return types
            }
        }
        pb.clearContents()
        pb.setString(text, forType: .string)
        pb.setData(Data(), forType: transientType)
        let ours = pb.changeCount
        postCommandV()
        let restore = DispatchWorkItem {
            pending = nil
            // If anything else wrote the clipboard meanwhile, it wins.
            guard pb.changeCount == ours else { return }
            pb.clearContents()
            let items = saved.map { types -> NSPasteboardItem in
                let item = NSPasteboardItem()
                for (t, d) in types { item.setData(d, forType: t) }
                return item
            }
            if !items.isEmpty { pb.writeObjects(items) }
        }
        pending = (saved, ours, restore)
        DispatchQueue.main.asyncAfter(deadline: .now() + restoreDelay, execute: restore)
    }

    private static func postCommandV() {
        let source = CGEventSource(stateID: .hidSystemState)
        for down in [true, false] {
            let e = CGEvent(keyboardEventSource: source, virtualKey: vKeyCode, keyDown: down)
            // Explicit flags, so a trigger key still held down does not turn this into Cmd+Option+V.
            e?.flags = .maskCommand
            e?.post(tap: .cghidEventTap)
        }
    }
}
