import AVFoundation
import ServiceManagement
import SwiftUI
import VoiceInputCore

struct SettingsView: View {
    @ObservedObject var prefs: Preferences
    let clearHistory: () -> Void

    @State private var microphone = Permissions.microphone
    @State private var accessibility = Permissions.accessibility
    @State private var keyDraft = ""
    @State private var keySource = APIKey.current()?.source
    @State private var launchAtLogin = SMAppService.mainApp.status == .enabled
    @State private var loginError: String?
    @State private var historyCleared = false
    private let refresh = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    var body: some View {
        Form {
            Section("Permissions") {
                PermissionRow(title: "Microphone", detail: "Listens only while you hold the shortcut.", granted: microphone == .authorized) {
                    if microphone == .notDetermined {
                        Permissions.requestMicrophone { _ in microphone = Permissions.microphone }
                    } else {
                        Permissions.openPrivacyPane("Privacy_Microphone")
                    }
                }
                PermissionRow(title: "Accessibility", detail: "Sees the shortcut and types into the focused field.", granted: accessibility) {
                    Permissions.promptAccessibility()
                    Permissions.openPrivacyPane("Privacy_Accessibility")
                }
            }

            Section("OpenRouter") {
                HStack {
                    SecureField("API key", text: $keyDraft, prompt: Text(keySource == nil ? "sk-or-…" : "Saved"))
                    Button("Save") {
                        if Keychain.save(keyDraft.trimmingCharacters(in: .whitespacesAndNewlines)) {
                            keyDraft = ""
                            keySource = APIKey.current()?.source
                        }
                    }
                    .disabled(keyDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                TextField("Model", text: $prefs.model)
                Text(keyStatus).font(.caption).foregroundColor(.secondary)
            }

            Section("Dictation") {
                Picker("Shortcut", selection: $prefs.triggerKey) {
                    ForEach(TriggerKey.allCases) { Text($0.title).tag($0) }
                }
                TextField("Vocabulary", text: $prefs.vocabularyText, prompt: Text("Names and terms, separated by commas"), axis: .vertical)
                    .lineLimit(2...4)
                Text("Hold to talk and release to insert. Tap to talk hands-free, then tap again. Esc cancels.")
                    .font(.caption).foregroundColor(.secondary)
            }

            Section("General") {
                Toggle("Launch at login", isOn: $launchAtLogin)
                    .onChange(of: launchAtLogin) { setLaunchAtLogin($0) }
                if let loginError = loginError {
                    Text(loginError).font(.caption).foregroundColor(.red)
                }
                HStack {
                    Text("History keeps your last 50 dictations on this Mac.")
                    Spacer()
                    Button(historyCleared ? "Cleared" : "Clear") {
                        clearHistory()
                        historyCleared = true
                    }
                    .disabled(historyCleared)
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 480)
        .fixedSize(horizontal: false, vertical: true)
        .onReceive(refresh) { _ in
            microphone = Permissions.microphone
            accessibility = Permissions.accessibility
        }
    }

    private var keyStatus: String {
        switch keySource {
        case .keychain: return "Key stored in your Keychain. Each dictation costs about $0.0002."
        case .environment: return "Using OPENROUTER_API_KEY from the environment."
        case nil: return "Paste your OpenRouter key. It is stored in your Keychain."
        }
    }

    private func setLaunchAtLogin(_ on: Bool) {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            loginError = nil
        } catch {
            loginError = "Could not change login item: \(error.localizedDescription)"
            launchAtLogin = SMAppService.mainApp.status == .enabled
        }
    }
}

private struct PermissionRow: View {
    let title: String
    let detail: String
    let granted: Bool
    let action: () -> Void

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(detail).font(.caption).foregroundColor(.secondary)
            }
            Spacer()
            if granted {
                Label("Granted", systemImage: "checkmark.circle.fill").labelStyle(.titleAndIcon).foregroundColor(.green)
            } else {
                Button("Grant…", action: action)
            }
        }
    }
}
