import AppKit
import SwiftUI
import VoiceInputCore

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let prefs = Preferences()
    let history: HistoryStore = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("VoiceInput")
        return HistoryStore(url: dir.appendingPathComponent("history.json"))
    }()
    private var coordinator: Coordinator!
    private var statusItem: NSStatusItem!
    private var settingsWindow: NSWindow?
    private var hotkeyTimer: Timer?

    /// An accessory app shows no menu bar, but Cmd+V, Cmd+C, Cmd+A and Cmd+Z in its text fields
    /// still resolve through the main menu's key equivalents. Without this menu they do nothing.
    private static func editMenu() -> NSMenu {
        let main = NSMenu()
        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        editItem.submenu = edit
        main.addItem(editItem)
        return main
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let id = Bundle.main.bundleIdentifier, NSRunningApplication.runningApplications(withBundleIdentifier: id).count > 1 {
            NSApp.terminate(nil)
            return
        }
        NSApp.mainMenu = Self.editMenu()
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        statusItem.menu = menu
        coordinator = Coordinator(prefs: prefs, history: history)
        coordinator.onChange = { [weak self] in self?.updateIcon() }
        updateIcon()
        if !coordinator.hotkey.start() {
            // Accessibility is granted in System Settings while the app runs. Pick it up without a relaunch.
            hotkeyTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
                guard let self = self, self.coordinator.hotkey.start() else { return }
                timer.invalidate()
                self.updateIcon()
            }
        }
        if !Permissions.accessibility || APIKey.current() == nil || Permissions.microphone != .authorized {
            showSettings()
        }
    }

    private func updateIcon() {
        let symbol: String
        if !coordinator.hotkey.isRunning {
            symbol = "mic.badge.xmark"
        } else if coordinator.phase == .idle {
            symbol = "mic"
        } else {
            symbol = "mic.fill"
        }
        let image = NSImage(systemSymbolName: symbol, accessibilityDescription: "VoiceInput")
            ?? NSImage(systemSymbolName: "mic", accessibilityDescription: "VoiceInput")
        image?.isTemplate = true
        statusItem.button?.image = image
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let status = NSMenuItem(title: coordinator.statusLine, action: nil, keyEquivalent: "")
        status.isEnabled = false
        menu.addItem(status)
        if let error = coordinator.lastError {
            let item = NSMenuItem(title: String(error.prefix(70)), action: nil, keyEquivalent: "")
            item.toolTip = error
            item.isEnabled = false
            menu.addItem(item)
        }
        menu.addItem(.separator())

        let retry = NSMenuItem(title: "Retry Last Dictation", action: #selector(retry), keyEquivalent: "")
        retry.target = self
        retry.isEnabled = coordinator.canRetry
        menu.addItem(retry)

        let historyItem = NSMenuItem(title: "History", action: nil, keyEquivalent: "")
        let sub = NSMenu()
        sub.autoenablesItems = false
        for entry in history.entries.prefix(10) {
            let flat = entry.text.replacingOccurrences(of: "\n", with: " ")
            let title = flat.count > 60 ? String(flat.prefix(59)) + "…" : flat
            let item = NSMenuItem(title: title, action: #selector(copyHistory(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = entry.text
            item.toolTip = "\(entry.appName), \(entry.date.formatted(date: .omitted, time: .shortened)). Click to copy."
            sub.addItem(item)
        }
        if history.entries.isEmpty {
            let empty = NSMenuItem(title: "No dictations yet", action: nil, keyEquivalent: "")
            empty.isEnabled = false
            sub.addItem(empty)
        }
        historyItem.submenu = sub
        menu.addItem(historyItem)
        menu.addItem(.separator())

        let settings = NSMenuItem(title: "Settings…", action: #selector(showSettings), keyEquivalent: ",")
        settings.target = self
        menu.addItem(settings)
        let quit = NSMenuItem(title: "Quit VoiceInput", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(quit)
    }

    @objc private func retry() {
        coordinator.retryLast()
    }

    @objc private func copyHistory(_ sender: NSMenuItem) {
        guard let text = sender.representedObject as? String else { return }
        Inserter.copy(text)
    }

    @objc func showSettings() {
        if settingsWindow == nil {
            let view = SettingsView(prefs: prefs, clearHistory: { [weak self] in self?.history.clear() })
            let window = NSWindow(contentViewController: NSHostingController(rootView: view))
            window.title = "VoiceInput"
            window.styleMask = [.titled, .closable]
            window.isReleasedWhenClosed = false
            window.center()
            settingsWindow = window
        }
        NSApp.activate(ignoringOtherApps: true)
        settingsWindow?.makeKeyAndOrderFront(nil)
    }
}
