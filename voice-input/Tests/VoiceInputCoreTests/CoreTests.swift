import XCTest
@testable import VoiceInputCore

final class TriggerMachineTests: XCTestCase {
    func run(_ events: [TriggerEvent]) -> ([TriggerCommand], TriggerMachine) {
        var m = TriggerMachine()
        return (events.map { m.handle($0) }, m)
    }

    func testHoldToTalk() {
        let (c, m) = run([.triggerDown(at: 0), .triggerUp(at: 2)])
        XCTAssertEqual(c, [.start, .stop])
        XCTAssertEqual(m.state, .idle)
    }

    func testTapLatchesAndNextPressStops() {
        let (c, m) = run([.triggerDown(at: 0), .triggerUp(at: 0.1), .triggerDown(at: 5), .triggerUp(at: 5.1)])
        XCTAssertEqual(c, [.start, .none, .stop, .none])
        XCTAssertEqual(m.state, .idle)
    }

    func testChordCancelsAndSwallowsRelease() {
        let (c, m) = run([.triggerDown(at: 0), .otherKey, .triggerUp(at: 1)])
        XCTAssertEqual(c, [.start, .cancel, .none])
        XCTAssertEqual(m.state, .idle)
    }

    func testEscapeCancelsHoldAndLatch() {
        XCTAssertEqual(run([.triggerDown(at: 0), .escape, .triggerUp(at: 1)]).0, [.start, .cancel, .none])
        let (c, m) = run([.triggerDown(at: 0), .triggerUp(at: 0.1), .escape])
        XCTAssertEqual(c, [.start, .none, .cancel])
        XCTAssertEqual(m.state, .idle)
    }

    func testEscapeAndOtherKeysIgnoredWhenIdle() {
        XCTAssertEqual(run([.escape, .otherKey, .triggerUp(at: 0)]).0, [.none, .none, .none])
    }

    func testOtherKeyDuringLatchDoesNotCancel() {
        // Typing while hands-free recording is allowed; only Escape or the trigger ends it.
        XCTAssertEqual(run([.triggerDown(at: 0), .triggerUp(at: 0.1), .otherKey]).0, [.start, .none, .none])
    }

    func testResetWhilePressedIgnoresRelease() {
        var m = TriggerMachine()
        _ = m.handle(.triggerDown(at: 0))
        m.reset()
        XCTAssertEqual(m.handle(.triggerUp(at: 1)), .none)
        XCTAssertEqual(m.handle(.triggerDown(at: 2)), .start)
    }

    func testResetFromLatched() {
        var m = TriggerMachine()
        _ = m.handle(.triggerDown(at: 0)); _ = m.handle(.triggerUp(at: 0.1))
        m.reset()
        XCTAssertEqual(m.state, .idle)
        XCTAssertFalse(m.isRecording)
    }
}

final class TextJoinerTests: XCTestCase {
    func testNoPrecedingText() {
        XCTAssertEqual(TextJoiner.join("Hello there.", after: nil), "Hello there.")
        XCTAssertEqual(TextJoiner.join("Hello there.", after: ""), "Hello there.")
    }

    func testSpaceAfterWordAndLowercaseMidSentence() {
        XCTAssertEqual(TextJoiner.join("The meeting is at 3.", after: "I think"), " the meeting is at 3.")
    }

    func testAfterSentenceKeepsCapital() {
        XCTAssertEqual(TextJoiner.join("The meeting is at 3.", after: "Done. "), "The meeting is at 3.")
        XCTAssertEqual(TextJoiner.join("The meeting is at 3.", after: "Done."), " The meeting is at 3.")
    }

    func testNamesKeepCapital() {
        XCTAssertEqual(TextJoiner.join("Priya will join.", after: "and"), " Priya will join.")
        XCTAssertEqual(TextJoiner.join("I will join.", after: "and"), " I will join.")
        XCTAssertEqual(TextJoiner.join("NASA called.", after: "so"), " NASA called.")
    }

    func testNoSpaceAfterOpeningCharacters() {
        XCTAssertEqual(TextJoiner.join("Maybe later", after: "("), "maybe later")
        XCTAssertEqual(TextJoiner.join("Hello", after: "line\n"), "Hello")
    }

    func testPunctuationStartNeedsNoSpace() {
        XCTAssertEqual(TextJoiner.join(", and more.", after: "apples"), ", and more.")
    }
}

final class TranscriptGuardTests: XCTestCase {
    let prose = AppProfiles.fallback
    let terminal = AppProfiles.profile(for: "com.apple.Terminal")

    func testSentinelAndBlank() {
        XCTAssertEqual(TranscriptGuard.check("<empty>", audioSeconds: 2, profile: prose), .empty)
        XCTAssertEqual(TranscriptGuard.check("  \n ", audioSeconds: 2, profile: prose), .empty)
    }

    func testStripsQuotesAndFences() {
        XCTAssertEqual(TranscriptGuard.check("\"Hello there.\"", audioSeconds: 2, profile: prose), .text("Hello there."))
        XCTAssertEqual(TranscriptGuard.check("```\nls -la\n```", audioSeconds: 2, profile: prose), .text("ls -la"))
    }

    func testTerminalNeverGetsNewline() {
        XCTAssertEqual(TranscriptGuard.check("git status\nrm -rf x\n", audioSeconds: 3, profile: terminal), .text("git status rm -rf x"))
    }

    func testProseKeepsNewlines() {
        XCTAssertEqual(TranscriptGuard.check("1. Milk\n2. Eggs", audioSeconds: 3, profile: prose), .text("1. Milk\n2. Eggs"))
    }

    func testImplausibleLength() {
        let poem = Array(repeating: "word", count: 40).joined(separator: " ")
        XCTAssertEqual(TranscriptGuard.check(poem, audioSeconds: 1, profile: prose), .implausible)
        XCTAssertEqual(TranscriptGuard.check(poem, audioSeconds: 8, profile: prose), .text(poem))
    }
}

final class ProfilesAndPromptTests: XCTestCase {
    func testLookup() {
        XCTAssertEqual(AppProfiles.profile(for: "com.googlecode.iterm2").style, .literal)
        XCTAssertFalse(AppProfiles.profile(for: "com.googlecode.iterm2").allowNewlines)
        XCTAssertEqual(AppProfiles.profile(for: "com.tinyspeck.slackmacgap").style, .chat)
        XCTAssertEqual(AppProfiles.profile(for: "com.apple.TextEdit"), AppProfiles.fallback)
        XCTAssertEqual(AppProfiles.profile(for: nil), AppProfiles.fallback)
    }

    func testPromptPerStyle() {
        XCTAssertTrue(Prompts.system(style: .prose, vocabulary: []).contains("Remove filler words"))
        XCTAssertTrue(Prompts.system(style: .chat, vocabulary: []).contains("chat message"))
        let literal = Prompts.system(style: .literal, vocabulary: [])
        XCTAssertTrue(literal.contains("terminal"))
        XCTAssertFalse(literal.contains("Remove filler words"), "terminals get no cleanup")
        for style in WritingStyle.allCases {
            XCTAssertTrue(Prompts.system(style: style, vocabulary: []).contains("do not answer"))
            XCTAssertTrue(Prompts.system(style: style, vocabulary: []).contains("single word"), "one-word dictations are kept")
        }
    }

    func testVocabulary() {
        XCTAssertTrue(Prompts.system(style: .prose, vocabulary: [" Kubernetes ", "", "Priya"]).contains("Kubernetes, Priya."))
        XCTAssertFalse(Prompts.system(style: .prose, vocabulary: ["  "]).contains("Spell them"))
    }

    func testRequestBody() throws {
        let body = OpenRouterRequest.body(model: "m", wav: Data([1, 2, 3]), style: .prose, vocabulary: [])
        let data = try JSONSerialization.data(withJSONObject: body)
        let text = String(data: data, encoding: .utf8)!
        XCTAssertTrue(text.contains("\"input_audio\""))
        XCTAssertTrue(text.contains("AQID"))
        XCTAssertEqual(body["temperature"] as? Int, 0)
        XCTAssertEqual((body["reasoning"] as? [String: String])?["effort"], "minimal")
    }
}

final class ResponseParseTests: XCTestCase {
    func parse(_ json: String, status: Int = 200) throws -> String {
        try OpenRouterRequest.parse(data: json.data(using: .utf8)!, status: status)
    }

    func testStringContent() throws {
        XCTAssertEqual(try parse(#"{"choices":[{"message":{"content":"Hi."}}]}"#), "Hi.")
    }

    func testArrayContent() throws {
        XCTAssertEqual(try parse(#"{"choices":[{"message":{"content":[{"type":"text","text":"A"},{"type":"text","text":"B"}]}}]}"#), "AB")
    }

    func testNullContent() throws {
        XCTAssertEqual(try parse(#"{"choices":[{"message":{"content":null}}]}"#), "")
    }

    func testHTTPError() {
        XCTAssertThrowsError(try parse(#"{"error":{"message":"No auth","code":401}}"#, status: 401)) {
            XCTAssertEqual($0 as? TranscriptionError, .http(status: 401, message: "No auth"))
            XCTAssertFalse(($0 as! TranscriptionError).isRetryable)
        }
    }

    func testTruncatedResponseIsRejected() {
        XCTAssertThrowsError(try parse(#"{"choices":[{"finish_reason":"length","message":{"content":"Half a sen"}}]}"#)) {
            XCTAssertEqual($0 as? TranscriptionError, .truncated)
        }
    }

    func testErrorInsideOK() {
        XCTAssertThrowsError(try parse(#"{"error":{"message":"upstream","code":502}}"#)) {
            XCTAssertTrue(($0 as! TranscriptionError).isRetryable)
        }
    }

    func testGarbage() {
        XCTAssertThrowsError(try parse("<html>")) { XCTAssertEqual($0 as? TranscriptionError, .badResponse) }
    }
}

final class AudioTests: XCTestCase {
    func fixture(_ name: String) throws -> [Float] {
        let url = try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "wav", subdirectory: "Fixtures"))
        return try WAV.decode(Data(contentsOf: url))
    }

    func testWAVRoundTrip() throws {
        let samples: [Float] = (0..<1600).map { sin(Float($0) / 10) * 0.5 }
        let back = try WAV.decode(WAV.encode(samples))
        XCTAssertEqual(back.count, samples.count)
        XCTAssertEqual(back[100], samples[100], accuracy: 0.0002)
    }

    func testDecodeRejectsGarbage() {
        XCTAssertThrowsError(try WAV.decode(Data("not a wav".utf8)))
    }

    func testGateOnFixtures() throws {
        let gate = SilenceGate()
        XCTAssertEqual(gate.verdict(gate.analyze(try fixture("a4__silence"))), .silence)
        XCTAssertEqual(gate.verdict(gate.analyze(try fixture("a4__roomtone"))), .silence)
        XCTAssertEqual(gate.verdict(gate.analyze(try fixture("s1__Samantha"))), .speech)
        XCTAssertEqual(gate.verdict(gate.analyze(try fixture("s6__Daniel-noisy"))), .speech)
    }

    func testOneQuietWordIsSpeech() throws {
        // A real built-in mic sits about 20 dB below the synthetic fixtures, over a floor near -50 dBFS.
        // At that level a spoken "Yes." keeps only 0.2 to 0.4 s of frames above the margin.
        var rng: UInt32 = 1
        let quiet = try fixture("w1__yes").map { s -> Float in
            rng = rng &* 1_664_525 &+ 1_013_904_223
            return s * 0.1 + (Float(rng >> 8) / Float(1 << 24) - 0.5) * 0.01
        }
        let gate = SilenceGate()
        let a = gate.analyze(quiet)
        XCTAssertLessThan(a.voicedSeconds, 0.4, "the fixture must reproduce the field failure")
        XCTAssertEqual(gate.verdict(a), .speech)
    }

    func testGateEdgeInputs() {
        let gate = SilenceGate()
        XCTAssertEqual(gate.verdict(gate.analyze([])), .silence)
        // A 60 ms click in silence is too short to be a word.
        var click = [Float](repeating: 0.0005, count: 16_000)
        for i in 8000..<8960 { click[i] = sin(Float(i)) * 0.5 }
        XCTAssertEqual(gate.verdict(gate.analyze(click)), .tooShort)
        XCTAssertEqual(TranscriptGuard.check("Here is the cleaned text: Hello there.", audioSeconds: 2, profile: AppProfiles.fallback), .text("Hello there."))
        XCTAssertEqual(TranscriptGuard.check("Here is the plan for Monday.", audioSeconds: 2, profile: AppProfiles.fallback), .text("Here is the plan for Monday."))
        // One 0.4 s word in a 4 s hands-free clip is speech, even though 90% of the clip is quiet.
        var word = [Float](repeating: 0.0005, count: 64_000)
        for i in 20_000..<26_400 { word[i] = sin(Float(i) / 8) * 0.3 }
        XCTAssertEqual(gate.verdict(gate.analyze(word)), .speech)
    }

    func testPipelineSkipsNetworkForSilence() async throws {
        // An empty key would throw if the client were reached, so `.noSpeech` proves nothing was uploaded.
        let client = OpenRouterClient(config: OpenRouterConfig(apiKey: ""))
        let result = await DictationPipeline.run(samples: try fixture("a4__roomtone"), profile: AppProfiles.fallback, vocabulary: [], client: client)
        XCTAssertEqual(result, .noSpeech)
    }
}

final class HistoryTests: XCTestCase {
    func testCapAndPersistence() {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent("h.json")
        let store = HistoryStore(url: url, limit: 3)
        for i in 0..<5 { store.add(HistoryEntry(text: "t\(i)", appName: "A")) }
        XCTAssertEqual(store.entries.map(\.text), ["t4", "t3", "t2"])
        XCTAssertEqual(HistoryStore(url: url, limit: 3).entries.map(\.text), ["t4", "t3", "t2"])
        store.clear()
        XCTAssertEqual(HistoryStore(url: url).entries, [])
    }

    func testCorruptFileStartsEmpty() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".json")
        try Data("{broken".utf8).write(to: url)
        XCTAssertEqual(HistoryStore(url: url).entries, [])
    }
}

final class DotEnvTests: XCTestCase {
    func testParse() {
        let env = DotEnv.parse("# c\nA=1\nexport B = \"two words\"\nC='x=y'\nbad line\n")
        XCTAssertEqual(env, ["A": "1", "B": "two words", "C": "x=y"])
    }
}
