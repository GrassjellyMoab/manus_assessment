import AppKit
import Combine
import os
import VoiceInputCore

/// Owns one dictation at a time: key press, recording, transcription, insertion. Main thread only.
final class Coordinator {
    enum Phase: Equatable { case idle, recording, processing }

    private(set) var phase = Phase.idle { didSet { onChange() } }
    private(set) var lastError: String?
    var onChange: () -> Void = {}

    let prefs: Preferences
    let history: HistoryStore
    let hud = HUDController()
    let hotkey = HotkeyMonitor()
    let recorder = AudioRecorder()

    private var machine = TriggerMachine()
    private var target: FocusSnapshot?
    private var session = 0
    private var task: Task<Void, Never>?
    private var ticker: Timer?
    private var startedAt = Date()
    private var lastVoiceAt = Date()
    private var noiseFloor: Float = 0
    private var failed: (samples: [Float], profile: AppProfile, appName: String)?
    private var observers = [Any]()
    private let log = Logger(subsystem: "com.junchao.voiceinput", category: "dictation")
    private static let urlSession = URLSession(configuration: .ephemeral)

    static let maxSeconds: TimeInterval = 300
    static let latchedSilenceSeconds: TimeInterval = 10

    init(prefs: Preferences, history: HistoryStore) {
        self.prefs = prefs
        self.history = history
        hotkey.trigger = prefs.triggerKey
        hotkey.onEvent = { [weak self] in self?.handle($0) }
        hotkey.shouldSwallowEscape = { [weak self] in self.map { $0.phase != .idle } ?? false }
        recorder.onLevel = { [weak self] in self?.level($0) }
        recorder.onInterrupted = { [weak self] in self?.endFromApp() }
        observers.append(prefs.$triggerKey.sink { [weak self] key in
            // A recording started by the old key would never see its release.
            self?.cancelEverything()
            self?.hotkey.trigger = key
        })
        observers.append(NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
            self?.cancelEverything()
        })
    }

    var canRetry: Bool { failed != nil && phase == .idle }

    var statusLine: String {
        if !hotkey.isRunning { return "Needs Accessibility access" }
        if APIKey.current() == nil { return "Needs an OpenRouter key" }
        switch phase {
        case .idle: return "Hold \(prefs.triggerKey.title) to talk"
        case .recording: return "Listening…"
        case .processing: return "Transcribing…"
        }
    }

    // MARK: Key events

    func handle(_ event: TriggerEvent) {
        if event == .escape, phase == .processing {
            cancelProcessing()
            return
        }
        if event == .escape, phase == .recording {
            // Escape is swallowed whenever we are busy, so it must cancel whatever state the machine is in.
            machine.reset()
            cancelRecording()
            return
        }
        switch machine.handle(event) {
        case .start: start()
        case .stop: finishRecording()
        case .cancel: cancelRecording()
        case .none:
            if machine.state == .latched, phase == .recording { hud.show(.recording(latched: true)) }
        }
    }

    private func start() {
        guard phase == .idle else {
            // One dictation at a time. The press is ignored, and so is its release.
            machine.reset()
            return
        }
        guard APIKey.current() != nil else {
            refuse("key", "Add an OpenRouter key in Settings")
            return
        }
        if !recorder.usesFakeAudio {
            switch Permissions.microphone {
            case .authorized: break
            case .notDetermined:
                machine.reset()
                Permissions.requestMicrophone { _ in }
                return
            default:
                refuse("mic.slash", "Microphone access is off")
                return
            }
        }
        do {
            // The recorder starts before the AX query, which can take up to 0.25 s, so the first word is not lost.
            try recorder.start()
        } catch {
            refuse("mic.slash", "No microphone available")
            return
        }
        let snapshot = FocusInspector.capture()
        if snapshot.isSecure {
            // The audio is discarded before any upload, so a spoken password never leaves the machine.
            _ = recorder.stop()
            refuse("lock", "Password field. Dictation is off here")
            return
        }
        target = snapshot
        session += 1
        startedAt = Date()
        lastVoiceAt = Date()
        noiseFloor = 0
        phase = .recording
        hud.show(.recording(latched: false))
        ticker = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.tick() }
        log.info("recording started in \(snapshot.bundleID ?? "?", privacy: .public) role=\(snapshot.role ?? "nil", privacy: .public)")
    }

    private func refuse(_ symbol: String, _ text: String) {
        machine.reset()
        hud.notice(symbol, text, seconds: 3)
    }

    private func level(_ db: Float) {
        guard phase == .recording else { return }
        hud.push(level: db)
        noiseFloor = noiseFloor == 0 ? db : min(db, noiseFloor + 0.05)
        if db > noiseFloor + 10 && db > -55 { lastVoiceAt = Date() }
    }

    private func tick() {
        guard phase == .recording else { return }
        let now = Date()
        if now.timeIntervalSince(startedAt) >= Self.maxSeconds {
            endFromApp()
        } else if machine.state == .latched, now.timeIntervalSince(lastVoiceAt) >= Self.latchedSilenceSeconds {
            endFromApp()
        }
    }

    /// The app ends the recording itself (time limit, silence, lost microphone) and keeps what was said.
    private func endFromApp() {
        guard phase == .recording else { return }
        machine.reset()
        finishRecording()
    }

    private func cancelRecording() {
        guard phase == .recording else { return }
        ticker?.invalidate()
        _ = recorder.stop()
        phase = .idle
        hud.hide()
        log.info("recording cancelled")
    }

    private func cancelProcessing() {
        task?.cancel()
        task = nil
        session += 1
        phase = .idle
        hud.hide()
    }

    private func cancelEverything() {
        machine.reset()
        if phase == .recording { cancelRecording() }
        if phase == .processing { cancelProcessing() }
    }

    // MARK: Transcription

    private func finishRecording() {
        guard phase == .recording, let target = target else { return }
        ticker?.invalidate()
        let samples = recorder.stop()
        let profile = AppProfiles.profile(for: target.bundleID)
        let gate = SilenceGate()
        let a = gate.analyze(samples)
        let absPeak = samples.reduce(Float(0)) { max($0, abs($1)) }
        log.info("recording stopped after \(a.duration, privacy: .public)s p10=\(a.p10, privacy: .public) p90=\(a.p90, privacy: .public) p99=\(a.peak, privacy: .public) voiced=\(a.voicedSeconds, privacy: .public)s absPeak=\(absPeak, privacy: .public) verdict=\(String(describing: gate.verdict(a)), privacy: .public)")
        // Off by default. `defaults write com.junchao.voiceinput debugSaveAudio -bool true` keeps only the latest take.
        if UserDefaults.standard.bool(forKey: "debugSaveAudio") {
            try? WAV.encode(samples).write(to: URL(fileURLWithPath: "/tmp/voiceinput-last.wav"))
        }
        transcribe(samples: samples, profile: profile, appName: target.appName, target: target)
    }

    func retryLast() {
        guard let f = failed, phase == .idle else { return }
        transcribe(samples: f.samples, profile: f.profile, appName: f.appName, target: nil)
    }

    /// With no target the result goes to the clipboard. That is the retry path: the original field is long gone.
    private func transcribe(samples: [Float], profile: AppProfile, appName: String, target: FocusSnapshot?) {
        guard let key = APIKey.current()?.key else {
            phase = .idle
            failed = (samples, profile, appName)
            lastError = "No OpenRouter key"
            hud.notice("key", "Add an OpenRouter key in Settings, then Retry", seconds: 4)
            return
        }
        let config = OpenRouterConfig(apiKey: key, baseURL: prefs.baseURL, models: prefs.models)
        let client = OpenRouterClient(config: config, session: Self.urlSession)
        let vocabulary = prefs.vocabulary
        session += 1
        let id = session
        phase = .processing
        hud.show(.processing)
        let began = Date()
        let deliver: (DictationResult) -> Void = { [weak self] result in
            self?.deliver(result, id: id, samples: samples, profile: profile, appName: appName, target: target, began: began)
        }
        task = Task {
            let result = await DictationPipeline.run(samples: samples, profile: profile, vocabulary: vocabulary, client: client)
            DispatchQueue.main.async { deliver(result) }
        }
    }

    private func deliver(_ result: DictationResult, id: Int, samples: [Float], profile: AppProfile, appName: String,
                         target: FocusSnapshot?, began: Date) {
        guard id == session, phase == .processing else { return }
        task = nil
        phase = .idle
        let ms = Int(Date().timeIntervalSince(began) * 1000)
        switch result {
        case .text(let text):
            failed = nil
            lastError = nil
            history.add(HistoryEntry(text: text, appName: appName))
            let decision = target.map { Inserter.decide(for: $0) } ?? .copy(reason: "Retried")
            switch decision {
            case .paste:
                Inserter.paste(TextJoiner.join(text, after: target?.precedingText, literal: profile.style == .literal))
                hud.hide()
            case .copy(let reason):
                Inserter.copy(text)
                hud.notice("doc.on.clipboard", "\(reason). Copied to clipboard", seconds: 3)
            }
            log.info("delivered \(String(describing: decision), privacy: .public) in \(ms, privacy: .public)ms")
        case .noSpeech:
            hud.notice("mic.slash", "No speech heard")
        case .tooShort:
            hud.notice("ellipsis", "Too short to transcribe")
        case .failed(let message):
            if message == "Cancelled" {
                hud.hide()
                return
            }
            failed = (samples, profile, appName)
            lastError = message
            hud.notice("exclamationmark.triangle", "Transcription failed. Retry from the menu", seconds: 4)
            log.error("failed after \(ms, privacy: .public)ms: \(message, privacy: .public)")
        }
    }
}
