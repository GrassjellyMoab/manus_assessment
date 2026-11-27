import AppKit
import VoiceInputCore

/// `VoiceInput --import-key <path/to/.env>` stores the key with this binary as the Keychain item's owner,
/// so the app reads it later without a prompt and the secret never appears in any process's argv.
func importKey(from path: String) -> Int32 {
    guard let text = try? String(contentsOfFile: path, encoding: .utf8) else {
        print("Cannot read \(path)")
        return 1
    }
    let env = DotEnv.parse(text)
    guard let key = env["OPENROUTER_API_KEY"]?.trimmingCharacters(in: .whitespacesAndNewlines), !key.isEmpty else {
        print("OPENROUTER_API_KEY is missing or empty in \(path)")
        return 1
    }
    guard Keychain.save(key) else {
        print("Keychain refused the item")
        return 1
    }
    print("Saved the key (\(key.count) characters) to the Keychain item \(Keychain.service).")
    if let base = env["BASE_URL"]?.trimmingCharacters(in: .whitespacesAndNewlines), !base.isEmpty {
        guard let url = URL(string: base), url.scheme == "https" || url.scheme == "http", url.host != nil else {
            print("BASE_URL is not a URL, so the default \(OpenRouterConfig.defaultBaseURL.absoluteString) stays")
            return 0
        }
        UserDefaults.standard.set(url.absoluteString, forKey: Preferences.baseURLKey)
        print("BASE_URL set to \(url.absoluteString)")
    }
    return 0
}

let args = CommandLine.arguments
if args.count >= 2, args[1] == "--import-key" {
    guard args.count == 3 else {
        print("usage: VoiceInput --import-key <path/to/.env>")
        exit(2)
    }
    exit(importKey(from: args[2]))
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
