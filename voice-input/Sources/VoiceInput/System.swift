import AppKit
import AVFoundation
import ApplicationServices
import Security
import VoiceInputCore

enum TriggerKey: String, CaseIterable, Identifiable {
    case rightOption
    case rightCommand

    var id: String { rawValue }
    var title: String { self == .rightOption ? "Right Option" : "Right Command" }
    var keyCode: Int64 { self == .rightOption ? 61 : 54 }
    /// Device-dependent bit in CGEventFlags that is set only while the right-hand key is down.
    var deviceMask: UInt64 { self == .rightOption ? 0x40 : 0x10 }
    /// Modifiers that make a press a chord rather than a dictation trigger.
    var chordFlags: CGEventFlags {
        let left: UInt64 = self == .rightOption ? 0x20 : 0x08
        let other: CGEventFlags = self == .rightOption ? .maskCommand : .maskAlternate
        return [.maskShift, .maskControl, other, CGEventFlags(rawValue: left)]
    }
}

final class Preferences: ObservableObject {
    private let defaults = UserDefaults.standard

    @Published var triggerKey: TriggerKey { didSet { defaults.set(triggerKey.rawValue, forKey: "triggerKey") } }
    @Published var model: String { didSet { defaults.set(model, forKey: "model") } }
    @Published var vocabularyText: String { didSet { defaults.set(vocabularyText, forKey: "vocabulary") } }

    init() {
        triggerKey = TriggerKey(rawValue: defaults.string(forKey: "triggerKey") ?? "") ?? .rightOption
        model = defaults.string(forKey: "model") ?? OpenRouterConfig.defaultModels[0]
        vocabularyText = defaults.string(forKey: "vocabulary") ?? ""
    }

    static let baseURLKey = "baseURL"

    /// BASE_URL from the imported .env. Not shown in Settings because it changes only with the account.
    var baseURL: URL {
        defaults.string(forKey: Self.baseURLKey).flatMap { URL(string: $0) } ?? OpenRouterConfig.defaultBaseURL
    }

    var vocabulary: [String] {
        vocabularyText.components(separatedBy: CharacterSet(charactersIn: ",\n"))
            .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    /// The chosen model first, then one default as the fallback.
    var models: [String] {
        let chosen = model.trimmingCharacters(in: .whitespaces)
        guard !chosen.isEmpty else { return OpenRouterConfig.defaultModels }
        return Array(([chosen] + OpenRouterConfig.defaultModels.filter { $0 != chosen }).prefix(2))
    }
}

enum Keychain {
    static let service = "com.junchao.voiceinput"
    static let account = "openrouter"

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    static func read() -> String? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    @discardableResult
    static func save(_ value: String) -> Bool {
        let data = Data(value.utf8)
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var q = query
            q[kSecValueData as String] = data
            return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
        }
        return status == errSecSuccess
    }

    static func delete() {
        SecItemDelete(query as CFDictionary)
    }
}

enum APIKey {
    enum Source { case keychain, environment }

    static func current() -> (key: String, source: Source)? {
        if let k = Keychain.read()?.trimmingCharacters(in: .whitespacesAndNewlines), !k.isEmpty { return (k, .keychain) }
        if let k = ProcessInfo.processInfo.environment["OPENROUTER_API_KEY"], !k.isEmpty { return (k, .environment) }
        return nil
    }
}

enum Permissions {
    static var accessibility: Bool { AXIsProcessTrusted() }

    static func promptAccessibility() {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
    }

    static var microphone: AVAuthorizationStatus { AVCaptureDevice.authorizationStatus(for: .audio) }

    static func requestMicrophone(_ done: @escaping (Bool) -> Void) {
        AVCaptureDevice.requestAccess(for: .audio) { ok in DispatchQueue.main.async { done(ok) } }
    }

    /// `anchor` is Privacy_Accessibility or Privacy_Microphone.
    static func openPrivacyPane(_ anchor: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)") {
            NSWorkspace.shared.open(url)
        }
    }
}
