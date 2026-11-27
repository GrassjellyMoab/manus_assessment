import Foundation

/// Decides locally whether a recording holds speech. Every tested model invents a sentence from silence,
/// so audio that fails this gate is never uploaded.
public struct SilenceGate {
    public struct Analysis: Equatable {
        public let duration: TimeInterval
        /// Frame level percentiles in dBFS over 20 ms frames.
        public let p10: Float
        public let p90: Float
        /// The 99th percentile, for diagnostics.
        public let peak: Float
        /// Seconds of frames louder than the noise floor by `speechMargin`.
        public let voicedSeconds: TimeInterval
    }

    public enum Verdict: Equatable {
        case speech
        case tooShort
        case silence
    }

    /// One quiet word on a real built-in mic measured 0.20 to 0.38 s voiced. Silence and room tone measure 0.
    /// A 60 ms click stays below this.
    public var minVoicedSeconds: TimeInterval = 0.15
    /// Speech must rise this far above the quietest frames. Steady noise such as room tone or a fan stays flat.
    public var speechMargin: Float = 10
    /// Below this the input is effectively muted.
    public var silenceCeiling: Float = -55

    public init() {}

    public static func frameLevels(_ samples: [Float], sampleRate: Int = WAV.sampleRate) -> [Float] {
        let frame = sampleRate / 50
        guard samples.count >= frame else { return [] }
        var levels = [Float]()
        levels.reserveCapacity(samples.count / frame)
        var i = 0
        while i + frame <= samples.count {
            var sum: Float = 0
            for j in i..<(i + frame) { sum += samples[j] * samples[j] }
            let rms = (sum / Float(frame)).squareRoot()
            // A broken driver can deliver NaN or infinity. Such a frame is noise, never voice.
            levels.append(rms.isFinite ? 20 * log10(max(rms, 1e-6)) : -120)
            i += frame
        }
        return levels
    }

    public func analyze(_ samples: [Float], sampleRate: Int = WAV.sampleRate) -> Analysis {
        let levels = Self.frameLevels(samples, sampleRate: sampleRate)
        let duration = Double(samples.count) / Double(sampleRate)
        guard !levels.isEmpty else { return Analysis(duration: duration, p10: -120, p90: -120, peak: -120, voicedSeconds: 0) }
        let sorted = levels.sorted()
        let p10 = sorted[sorted.count / 10]
        let p90 = sorted[min(sorted.count - 1, sorted.count * 9 / 10)]
        let peak = sorted[min(sorted.count - 1, sorted.count * 99 / 100)]
        let voiced = levels.filter { $0 > p10 + speechMargin && $0 > silenceCeiling }.count
        return Analysis(duration: duration, p10: p10, p90: p90, peak: peak, voicedSeconds: Double(voiced) * 0.02)
    }

    public func verdict(_ a: Analysis) -> Verdict {
        // Voiced frames already sit above both the noise floor and the ceiling, so their total decides.
        // A percentile would miss one short word in a long hold.
        if a.voicedSeconds >= minVoicedSeconds { return .speech }
        return a.voicedSeconds > 0 ? .tooShort : .silence
    }
}
