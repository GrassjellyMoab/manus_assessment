import Foundation
import XCTest
@testable import VoiceInputCore

final class AdversarialTests: XCTestCase {
    private let prose = AppProfiles.fallback
    private let terminal = AppProfiles.profile(for: "com.apple.Terminal")

    private func runTrigger(_ events: [TriggerEvent]) -> ([TriggerCommand], TriggerMachine) {
        var machine = TriggerMachine()
        let commands = events.map { machine.handle($0) }
        return (commands, machine)
    }

    func testTriggerReleaseWithoutPressAndEscapeStorm() {
        let (commands, machine) = runTrigger([.triggerUp(at: 0), .escape, .escape, .otherKey, .triggerUp(at: 2)])
        XCTAssertEqual(commands, Array(repeating: .none, count: 5))
        XCTAssertEqual(machine.state, .idle)
        XCTAssertFalse(machine.isRecording)
    }

    func testTriggerRepeatedDownDoesNotRestartHoldClock() {
        let (commands, machine) = runTrigger([.triggerDown(at: 0), .triggerDown(at: 0.2), .triggerDown(at: 0.29), .triggerUp(at: 0.4)])
        XCTAssertEqual(commands, [.start, .none, .none, .stop])
        XCTAssertEqual(machine.state, .idle)
    }

    func testTriggerExactThresholdIsHold() {
        let (commands, machine) = runTrigger([.triggerDown(at: 0), .triggerUp(at: 0.3)])
        XCTAssertEqual(commands, [.start, .stop])
        XCTAssertEqual(machine.state, .idle)
    }

    func testTriggerDuplicateReleaseDoesNotStopLatch() {
        let (commands, machine) = runTrigger([.triggerDown(at: 0), .triggerUp(at: 0.1), .triggerUp(at: 2), .otherKey])
        XCTAssertEqual(commands, [.start, .none, .none, .none])
        XCTAssertEqual(machine.state, .latched)
        XCTAssertTrue(machine.isRecording)
    }

    func testTriggerEscapeStormDuringHoldCancelsOnlyOnce() {
        let (commands, machine) = runTrigger([.triggerDown(at: 0), .escape, .escape, .otherKey, .triggerDown(at: 1), .escape, .triggerUp(at: 2)])
        XCTAssertEqual(commands, [.start, .cancel, .none, .none, .none, .none, .none])
        XCTAssertEqual(machine.state, .idle)
    }

    func testTriggerEscapeStormDuringLatchCancelsOnlyOnce() {
        let (commands, machine) = runTrigger([.triggerDown(at: 0), .triggerUp(at: 0.1), .escape, .escape, .triggerUp(at: 1), .triggerDown(at: 2)])
        XCTAssertEqual(commands, [.start, .none, .cancel, .none, .none, .start])
        XCTAssertEqual(machine.state, .pressed(since: 2))
    }

    func testTriggerRepeatedDownAfterLatchStopWaitsForRelease() {
        let (commands, machine) = runTrigger([.triggerDown(at: 0), .triggerUp(at: 0.1), .triggerDown(at: 1), .triggerDown(at: 1.1), .escape, .triggerUp(at: 2)])
        XCTAssertEqual(commands, [.start, .none, .stop, .none, .none, .none])
        XCTAssertEqual(machine.state, .idle)
    }

    func testTriggerResetFromEveryState() {
        var idle = TriggerMachine()
        idle.reset()
        XCTAssertEqual(idle.state, .idle)
        var pressed = TriggerMachine()
        _ = pressed.handle(.triggerDown(at: 0))
        pressed.reset()
        XCTAssertEqual(pressed.state, .awaitingRelease)
        XCTAssertFalse(pressed.isRecording)
        XCTAssertEqual(pressed.handle(.triggerDown(at: 1)), .none)
        XCTAssertEqual(pressed.handle(.triggerUp(at: 2)), .none)
        XCTAssertEqual(pressed.handle(.triggerDown(at: 3)), .start)
        var latched = TriggerMachine()
        _ = latched.handle(.triggerDown(at: 0))
        _ = latched.handle(.triggerUp(at: 0.1))
        latched.reset()
        XCTAssertEqual(latched.state, .idle)
        XCTAssertEqual(latched.handle(.triggerDown(at: 1)), .start)
        var awaiting = TriggerMachine()
        _ = awaiting.handle(.triggerDown(at: 0))
        _ = awaiting.handle(.otherKey)
        awaiting.reset()
        XCTAssertEqual(awaiting.state, .idle)
        XCTAssertFalse(awaiting.isRecording)
        XCTAssertEqual(awaiting.handle(.triggerUp(at: 1)), .none)
    }

    func testJoinerEmptyTextAndContext() {
        XCTAssertEqual(TextJoiner.join("", after: "hello"), "")
        XCTAssertEqual(TextJoiner.join("The answer.", after: nil), "The answer.")
        XCTAssertEqual(TextJoiner.join("The answer.", after: ""), "The answer.")
        XCTAssertEqual(TextJoiner.join("The answer.", after: "   "), "The answer.")
    }

    func testJoinerEmojiAndCombiningCharactersStayIntact() {
        XCTAssertEqual(TextJoiner.join("👩🏽‍💻 is here.", after: "and"), " 👩🏽‍💻 is here.")
        XCTAssertEqual(TextJoiner.join("Cafe\u{301} is open.", after: "and"), " Cafe\u{301} is open.")
        XCTAssertEqual(TextJoiner.join("The meeting.", after: "🙂 "), "the meeting.")
    }

    func testJoinerCJKPrecedingTextDoesNotAddSpace() {
        XCTAssertEqual(TextJoiner.join("继续", after: "你好"), "继续")
        XCTAssertEqual(TextJoiner.join("meeting", after: "明天的"), "meeting")
    }

    func testJoinerIAndAcronymsAndNumbersKeepCase() {
        for text in ["I can join.", "I'll join.", "NASA called.", "API responses.", "iOS works.", "3 PM works.", "123 apples."] {
            XCTAssertEqual(TextJoiner.join(text, after: "and"), " " + text, text)
        }
    }

    func testJoinerOpeningQuotesAndBracketsDoNotAddSpace() {
        for prefix in ["(", "[", "{", "\"", "'", "“", "‘"] {
            XCTAssertEqual(TextJoiner.join("Priya", after: prefix), "Priya", prefix)
        }
    }

    func testJoinerClosingStraightQuoteNeedsWordBoundary() {
        XCTAssertEqual(TextJoiner.join("And then left.", after: "He said \"hello\""), " and then left.")
    }

    func testJoinerSentenceEndInsideQuotesKeepsCapital() {
        XCTAssertEqual(TextJoiner.join("The next sentence.", after: "“Done.” "), "The next sentence.")
    }

    func testJoinerNewlineAndCRLFStartNewSentence() {
        XCTAssertEqual(TextJoiner.join("The meeting.", after: "line\n"), "The meeting.")
        XCTAssertEqual(TextJoiner.join("The meeting.", after: "line\r\n"), "The meeting.")
    }

    func testJoinerTerminalLeadingSpaceMustNotChangeLiteralWords() {
        let guarded = TranscriptGuard.check("TheFile", audioSeconds: 2, profile: terminal)
        XCTAssertEqual(guarded, .text("TheFile"))
        XCTAssertEqual(TextJoiner.join("TheFile", after: "cat"), " TheFile")
    }

    func testGuardExactSentinelWithCRLFIsEmpty() {
        XCTAssertEqual(TranscriptGuard.check(" \r\n<empty>\r\n ", audioSeconds: 2, profile: prose), .empty)
    }

    func testGuardSentinelInsideRealTextMustNotDeleteWords() {
        let text = "Replace <empty> with the username."
        XCTAssertEqual(TranscriptGuard.check(text, audioSeconds: 2, profile: prose), .text(text))
    }

    func testGuardOneLayerOfNestedStraightQuotes() {
        XCTAssertEqual(TranscriptGuard.check("\"\"Hello\"\"", audioSeconds: 2, profile: prose), .text("\"Hello\""))
    }

    func testGuardLanguageTaggedFence() {
        XCTAssertEqual(TranscriptGuard.check("```swift\nlet answer = 42\n```", audioSeconds: 2, profile: prose), .text("let answer = 42"))
    }

    func testGuardLanguageTaggedFenceWithCRLF() {
        XCTAssertEqual(TranscriptGuard.check("```text\r\nHello there.\r\n```", audioSeconds: 2, profile: prose), .text("Hello there."))
    }

    func testGuardCRLFProsePreservesInternalParagraphs() {
        XCTAssertEqual(TranscriptGuard.check("First.\r\nSecond.", audioSeconds: 2, profile: prose), .text("First.\r\nSecond."))
    }

    func testGuardTerminalRemovesAllNewlineVariants() {
        let result = TranscriptGuard.check("echo first\r\nsecond\rthird\nfourth\u{2028}fifth\u{2029}sixth", audioSeconds: 3, profile: terminal)
        XCTAssertEqual(result, .text("echo first second third fourth fifth sixth"))
    }

    func testGuardVeryShortAudioRejectsOverSlackWords() {
        let words = Array(repeating: "word", count: 9).joined(separator: " ")
        XCTAssertEqual(TranscriptGuard.check(words, audioSeconds: 0.01, profile: prose), .implausible)
        XCTAssertEqual(TranscriptGuard.check("Yes.", audioSeconds: 0.01, profile: prose), .text("Yes."))
    }

    func testGuardWhitespaceAndEmptyFencesAreEmpty() {
        XCTAssertEqual(TranscriptGuard.check("\r\n\t ", audioSeconds: 2, profile: prose), .empty)
        XCTAssertEqual(TranscriptGuard.check("```text\n```", audioSeconds: 2, profile: prose), .empty)
    }

    private func audioWithBurst(seconds: Int, burst: Float, oscillating: Bool = false) -> [Float] {
        var samples = [Float](repeating: 0.00001, count: seconds * WAV.sampleRate)
        let start = WAV.sampleRate
        for i in start..<(start + 6400) {
            samples[i] = oscillating && i % 2 == 1 ? -burst : burst
        }
        return samples
    }

    func testGateSingleSampleIsNotSpeech() {
        let gate = SilenceGate()
        for sample: Float in [0, 1, -1, .nan, .infinity, -.infinity] {
            let analysis = gate.analyze([sample])
            XCTAssertEqual(analysis.duration, 1.0 / 16000, accuracy: 0.00000001)
            XCTAssertEqual(gate.verdict(analysis), .silence)
        }
    }

    func testGateConstantDCOffsetIsSilence() {
        let gate = SilenceGate()
        for level: Float in [0.01, 0.5, 1, -1] {
            XCTAssertEqual(gate.verdict(gate.analyze(Array(repeating: level, count: 16000))), .silence)
        }
    }

    func testGateClippedOscillatingSpeechBurstSurvives() {
        let gate = SilenceGate()
        XCTAssertEqual(gate.verdict(gate.analyze(audioWithBurst(seconds: 4, burst: 1, oscillating: true))), .speech)
    }

    func testGateFiveMinutesOfSilenceIsDiscarded() {
        let gate = SilenceGate()
        let analysis = gate.analyze(Array(repeating: Float(0), count: WAV.sampleRate * 300))
        XCTAssertEqual(analysis.duration, 300)
        XCTAssertEqual(gate.verdict(analysis), .silence)
    }

    func testGateShortWordInLongHoldIsNotDiscarded() {
        let gate = SilenceGate()
        let analysis = gate.analyze(audioWithBurst(seconds: 60, burst: 0.3, oscillating: true))
        XCTAssertEqual(analysis.voicedSeconds, 0.4, accuracy: 0.0001)
        XCTAssertEqual(gate.verdict(analysis), .speech)
    }

    func testGateUniformNonfiniteSamplesAreNotSpeech() {
        let gate = SilenceGate()
        for sample: Float in [.nan, .infinity, -.infinity] {
            XCTAssertNotEqual(gate.verdict(gate.analyze(Array(repeating: sample, count: 16000))), .speech)
        }
    }

    func testGateInfinityBurstMustNotCountAsSpeech() {
        let gate = SilenceGate()
        XCTAssertNotEqual(gate.verdict(gate.analyze(audioWithBurst(seconds: 4, burst: .infinity))), .speech)
    }

    func testGateNaNBurstMustNotCountAsSpeech() {
        let gate = SilenceGate()
        XCTAssertNotEqual(gate.verdict(gate.analyze(audioWithBurst(seconds: 4, burst: .nan))), .speech)
    }

    private func append16(_ value: UInt16, to data: inout Data) {
        withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) }
    }

    private func append32(_ value: UInt32, to data: inout Data) {
        withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) }
    }

    private func chunk(_ id: String, payload: Data, declaredSize: UInt32? = nil) -> Data {
        var data = Data(id.utf8)
        append32(declaredSize ?? UInt32(payload.count), to: &data)
        data.append(payload)
        if payload.count % 2 == 1 { data.append(0) }
        return data
    }

    private func format(channels: UInt16 = 1, bits: UInt16 = 16, rate: UInt32 = 16000, tag: UInt16 = 1) -> Data {
        var data = Data()
        append16(tag, to: &data)
        append16(channels, to: &data)
        append32(rate, to: &data)
        append32(rate * UInt32(channels) * UInt32(bits / 8), to: &data)
        append16(channels * (bits / 8), to: &data)
        append16(bits, to: &data)
        return data
    }

    private func riff(_ chunks: [Data]) -> Data {
        var payload = Data("WAVE".utf8)
        for data in chunks { payload.append(data) }
        var result = Data("RIFF".utf8)
        append32(UInt32(payload.count), to: &result)
        result.append(payload)
        return result
    }

    func testWAVTruncatedRIFFHeaderThrows() {
        let valid = WAV.encode([0, 0.5])
        for length in 0..<12 {
            XCTAssertThrowsError(try WAV.decode(Data(valid.prefix(length))), "length \(length)")
        }
    }

    func testWAVListAndOddJunkChunksBeforeDataDecode() throws {
        let input = riff([chunk("JUNK", payload: Data([1, 2, 3])), chunk("fmt ", payload: format()), chunk("LIST", payload: Data("INFO".utf8)), chunk("data", payload: Data([0, 0, 255, 127]))])
        XCTAssertEqual(try WAV.decode(input), [0, 1])
    }

    func testWAVOddExtendedFormatChunkDecode() throws {
        var fmt = format()
        fmt.append(0)
        XCTAssertEqual(try WAV.decode(riff([chunk("fmt ", payload: fmt), chunk("data", payload: Data([0, 0]))])), [0])
    }

    func testWAVStereoIsExplicitlyUnsupported() {
        let input = riff([chunk("fmt ", payload: format(channels: 2)), chunk("data", payload: Data([0, 0, 0, 0]))])
        XCTAssertThrowsError(try WAV.decode(input)) { XCTAssertTrue($0 is WAV.DecodeError) }
    }

    func testWAVEightBitIsExplicitlyUnsupported() {
        let input = riff([chunk("fmt ", payload: format(bits: 8)), chunk("data", payload: Data([128, 128]))])
        XCTAssertThrowsError(try WAV.decode(input)) { XCTAssertTrue($0 is WAV.DecodeError) }
    }

    func testWAV44100HzIsExplicitlyUnsupported() {
        let input = riff([chunk("fmt ", payload: format(rate: 44100)), chunk("data", payload: Data([0, 0]))])
        XCTAssertThrowsError(try WAV.decode(input)) { XCTAssertTrue($0 is WAV.DecodeError) }
    }

    func testWAVNonPCMFormatTagIsRejected() {
        let input = riff([chunk("fmt ", payload: format(tag: 6)), chunk("data", payload: Data([0, 0]))])
        XCTAssertThrowsError(try WAV.decode(input))
    }

    func testWAVTruncatedDataChunkMustNotReturnPartialAudio() {
        let input = riff([chunk("fmt ", payload: format()), chunk("data", payload: Data([0, 0]), declaredSize: 100)])
        XCTAssertThrowsError(try WAV.decode(input))
    }

    func testWAVOddPCMDataLengthIsRejected() {
        let input = riff([chunk("fmt ", payload: format()), chunk("data", payload: Data([0, 0, 127]))])
        XCTAssertThrowsError(try WAV.decode(input))
    }

    func testWAVTruncatedFormatChunkRejectsWithoutCrash() throws {
        let marker = "VI_ADVERSARIAL_WAV_CHILD"
        if ProcessInfo.processInfo.environment[marker] == "1" {
            let input = riff([chunk("fmt ", payload: Data([1, 0]), declaredSize: 16)])
            XCTAssertThrowsError(try WAV.decode(input))
            return
        }
        let logURL = URL(fileURLWithPath: "/tmp/vi-adversarial-wav-crash.log")
        FileManager.default.createFile(atPath: logURL.path, contents: nil)
        let log = try FileHandle(forWritingTo: logURL)
        defer { try? log.close() }
        let child = Process()
        child.executableURL = URL(fileURLWithPath: "/usr/bin/xcrun")
        child.arguments = ["xctest", "-XCTest", "VoiceInputCoreTests.AdversarialTests/testWAVTruncatedFormatChunkRejectsWithoutCrash", Bundle(for: AdversarialTests.self).bundlePath]
        var environment = ProcessInfo.processInfo.environment
        environment[marker] = "1"
        child.environment = environment
        child.standardOutput = log
        child.standardError = log
        try child.run()
        child.waitUntilExit()
        XCTAssertEqual(child.terminationStatus, 0, "Malformed fmt chunk must throw rather than crash; see \(logURL.path)")
    }

    private func parseResponse(_ json: String, status: Int = 200) throws -> String {
        try OpenRouterRequest.parse(data: Data(json.utf8), status: status)
    }

    func testResponseMissingChoicesIsBadResponse() {
        XCTAssertThrowsError(try parseResponse("{}")) { XCTAssertEqual($0 as? TranscriptionError, .badResponse) }
    }

    func testResponseEmptyChoicesIsBadResponse() {
        XCTAssertThrowsError(try parseResponse("{\"choices\":[]}")) { XCTAssertEqual($0 as? TranscriptionError, .badResponse) }
    }

    func testResponseNumberContentIsBadResponse() {
        XCTAssertThrowsError(try parseResponse("{\"choices\":[{\"message\":{\"content\":42}}]}")) { XCTAssertEqual($0 as? TranscriptionError, .badResponse) }
    }

    func testResponse200ErrorWinsOverChoices() {
        let json = "{\"error\":{\"code\":503,\"message\":\"upstream failed\"},\"choices\":[{\"message\":{\"content\":\"must not insert\"}}]}"
        XCTAssertThrowsError(try parseResponse(json)) { XCTAssertEqual($0 as? TranscriptionError, .http(status: 503, message: "upstream failed")) }
    }

    func testResponseMalformedChoiceAndMissingMessageAreRejected() {
        for json in ["{\"choices\":[null]}", "{\"choices\":[{}]}", "{\"choices\":{}}", "[]"] {
            XCTAssertThrowsError(try parseResponse(json)) { XCTAssertEqual($0 as? TranscriptionError, .badResponse) }
        }
    }

    func testDotEnvCRLFAndEmptyValues() {
        XCTAssertEqual(DotEnv.parse("A=one\r\nB=\r\nC=\"\"\r\nD=''\r\n"), ["A": "one", "B": "", "C": "", "D": ""])
    }

    func testDotEnvEqualsAndHashesInsideValues() {
        XCTAssertEqual(DotEnv.parse("TOKEN=a=b=c\nQUOTED=\"value # literal\"\nURL=https://example.invalid/#part\n"), ["TOKEN": "a=b=c", "QUOTED": "value # literal", "URL": "https://example.invalid/#part"])
    }

    func testDotEnvInlineCommentsAfterValues() {
        XCTAssertEqual(DotEnv.parse("A=one # comment\nB=\"two words\" # comment\nC='three' # comment\n"), ["A": "one", "B": "two words", "C": "three"])
    }

    func testDotEnvUTF8BOMDoesNotBecomePartOfFirstKey() {
        XCTAssertEqual(DotEnv.parse("\u{FEFF}OPENROUTER_API_KEY=dummy-not-a-real-key\r\nA=1\r\n"), ["OPENROUTER_API_KEY": "dummy-not-a-real-key", "A": "1"])
    }

    private func historyURL() -> URL {
        URL(fileURLWithPath: "/tmp").appendingPathComponent("vi-adversarial-" + UUID().uuidString).appendingPathComponent("history.json")
    }

    func testHistoryLimitZeroDiscardsNewEntries() {
        let url = historyURL()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let store = HistoryStore(url: url, limit: 0)
        store.add(HistoryEntry(text: "discard me", appName: "Test"))
        XCTAssertEqual(store.entries, [])
        XCTAssertEqual(HistoryStore(url: url, limit: 0).entries, [])
    }

    func testHistoryLimitOneKeepsNewestAndPersists() {
        let url = historyURL()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let store = HistoryStore(url: url, limit: 1)
        store.add(HistoryEntry(text: "old", appName: "Test"))
        store.add(HistoryEntry(text: "new", appName: "Test"))
        XCTAssertEqual(store.entries.map { $0.text }, ["new"])
        XCTAssertEqual(HistoryStore(url: url, limit: 1).entries.map { $0.text }, ["new"])
    }

    func testHistoryLimitOneIsAppliedWhenLoadingLargerHistory() {
        let url = historyURL()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        let writer = HistoryStore(url: url, limit: 3)
        for text in ["old", "middle", "new"] { writer.add(HistoryEntry(text: text, appName: "Test")) }
        XCTAssertEqual(HistoryStore(url: url, limit: 1).entries.map { $0.text }, ["new"])
    }

    func testHistoryLimitZeroIsAppliedWhenLoadingExistingHistory() {
        let url = historyURL()
        defer { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
        HistoryStore(url: url, limit: 1).add(HistoryEntry(text: "old", appName: "Test"))
        XCTAssertEqual(HistoryStore(url: url, limit: 0).entries, [])
    }
}

extension AdversarialTests {
    func testLiteralTerminalFilenameCapitalizationMustSurviveInsertion() {
        let raw = "The"
        let guarded = TranscriptGuard.check(raw, audioSeconds: 2, profile: terminal)
        XCTAssertEqual(guarded, .text(raw))
        guard case .text(let text) = guarded else {
            XCTFail("Literal transcription must yield the original filename")
            return
        }
        XCTAssertEqual(TextJoiner.join(text, after: "cat ", literal: true), "The")
    }
}
