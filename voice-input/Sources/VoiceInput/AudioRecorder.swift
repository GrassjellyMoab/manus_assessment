import AVFoundation
import os
import VoiceInputCore

/// Captures the default input as 16 kHz mono floats. With VOICEINPUT_FAKE_AUDIO=<wav> it plays that file instead,
/// so the full app can be tested end to end without a microphone.
final class AudioRecorder {
    enum RecorderError: Error { case noInput }

    /// Level of each chunk in dBFS, delivered on the main thread.
    var onLevel: (Float) -> Void = { _ in }
    /// The input device went away and could not be reopened. Delivered on the main thread.
    var onInterrupted: () -> Void = {}

    private let engine = AVAudioEngine()
    private let lock = NSLock()
    private var buffer = [Float]()
    private var configObserver: NSObjectProtocol?
    private var fakeTimer: Timer?
    private let fakeSamples: [Float]?
    private let outFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(WAV.sampleRate), channels: 1, interleaved: false)!
    private(set) var isRecording = false

    init() {
        if let path = ProcessInfo.processInfo.environment["VOICEINPUT_FAKE_AUDIO"],
           let data = try? Data(contentsOf: URL(fileURLWithPath: path)) {
            fakeSamples = try? WAV.decode(data)
        } else {
            fakeSamples = nil
        }
    }

    var usesFakeAudio: Bool { fakeSamples != nil }

    func start() throws {
        guard !isRecording else { return }
        lock.lock()
        buffer = []
        buffer.reserveCapacity(WAV.sampleRate * 30)
        lock.unlock()
        if let fake = fakeSamples {
            startFake(fake)
        } else {
            try installTapAndStart()
            configObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
                self?.reopen()
            }
        }
        isRecording = true
    }

    /// Ends the recording and returns everything captured so far.
    func stop() -> [Float] {
        guard isRecording else { return [] }
        isRecording = false
        if let fake = fakeSamples {
            fakeTimer?.invalidate()
            fakeTimer = nil
            return fake
        }
        if let o = configObserver { NotificationCenter.default.removeObserver(o) }
        configObserver = nil
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        lock.lock()
        defer { lock.unlock() }
        let out = buffer
        buffer = []
        return out
    }

    private func installTapAndStart() throws {
        let input = engine.inputNode
        let inFormat = input.outputFormat(forBus: 0)
        guard inFormat.sampleRate > 0, inFormat.channelCount > 0,
              let converter = AVAudioConverter(from: inFormat, to: outFormat) else { throw RecorderError.noInput }
        Logger(subsystem: "com.junchao.voiceinput", category: "audio")
            .info("input format \(inFormat.description, privacy: .public)")
        input.installTap(onBus: 0, bufferSize: 2048, format: inFormat) { [weak self] pcm, _ in
            self?.consume(pcm, converter: converter)
        }
        engine.prepare()
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            throw error
        }
    }

    /// A headset was plugged in or removed. Keep the samples so far and continue on the new device.
    private func reopen() {
        guard isRecording, fakeSamples == nil else { return }
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        do {
            try installTapAndStart()
        } catch {
            onInterrupted()
        }
    }

    private func consume(_ pcm: AVAudioPCMBuffer, converter: AVAudioConverter) {
        let ratio = outFormat.sampleRate / pcm.format.sampleRate
        let capacity = AVAudioFrameCount(Double(pcm.frameLength) * ratio + 64)
        guard let out = AVAudioPCMBuffer(pcmFormat: outFormat, frameCapacity: capacity) else { return }
        var supplied = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if supplied {
                status.pointee = .noDataNow
                return nil
            }
            supplied = true
            status.pointee = .haveData
            return pcm
        }
        guard error == nil, let channel = out.floatChannelData, out.frameLength > 0 else { return }
        let chunk = Array(UnsafeBufferPointer(start: channel[0], count: Int(out.frameLength)))
        lock.lock()
        buffer.append(contentsOf: chunk)
        lock.unlock()
        let db = Self.level(chunk[...])
        DispatchQueue.main.async { [weak self] in self?.onLevel(db) }
    }

    private func startFake(_ fake: [Float]) {
        var position = 0
        let chunk = WAV.sampleRate / 20
        fakeTimer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
            let start = min(position, fake.count)
            let end = min(position + chunk, fake.count)
            position = end
            self?.onLevel(Self.level(fake[start..<end]))
        }
    }

    static func level(_ samples: ArraySlice<Float>) -> Float {
        guard !samples.isEmpty else { return -120 }
        var sum: Float = 0
        for s in samples { sum += s * s }
        return 20 * log10(max((sum / Float(samples.count)).squareRoot(), 1e-6))
    }
}
