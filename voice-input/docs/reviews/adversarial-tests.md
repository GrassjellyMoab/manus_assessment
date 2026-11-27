# Adversarial pure-logic test review

Date: 2026-11-27. Role: adversarial tester. Production code was not changed.

## Execution and scope

The approved design and edge-case catalogue were read first. All Swift commands sourced `/tmp/vi-env.sh` and used `$SPMFLAGS`. XCTest and Swift 5.8-compatible syntax only were used.

| Run | Exit | Result |
| --- | --- | --- |
| Baseline `swift build $SPMFLAGS` | 0 | Passed |
| Baseline `swift test $SPMFLAGS` | 0 | 37 test methods passed, no failures |
| Build after initial adversarial file | 0 | Passed |
| Final `swift test $SPMFLAGS` | 1 | 95 methods: **79 passed, 16 failed**; XCTest reports **17 assertion failures**, zero unexpected failures |
| New adversarial tests only, as observed in the final full run | — | **58 methods: 42 passed, 16 failed**; 17 assertion failures |
| Original tests in final run | — | 37 passed, no failures |

The difference between failed methods and assertion failures is intentional: the CJK test contains two failing assertions. The WAV crash probe runs one selected test in a subprocess; it is not an additional top-level test. The subprocess crashes, while its parent records an ordinary XCTest failure and lets the remaining suite finish.

Only one new test source was created: `Tests/VoiceInputCoreTests/AdversarialTests.swift`. This report is also a new file. No existing file under `Sources/`, `scripts/`, `App/`, or `docs/` was edited. No app was launched, permissions changed, Git initialized or committed, or network request made. The optional integration script was not run. The actual `.env` was not read; dotenv tests use fabricated strings only. Skill files at the declared `/home/ubuntu/skills/` paths were unavailable on this macOS device.

Logs: `/tmp/vi-adversarial-baseline-build.log`, `/tmp/vi-adversarial-baseline-tests.log`, `/tmp/vi-adversarial-final-build.log`, `/tmp/vi-adversarial-tests.log`, and `/tmp/vi-adversarial-wav-crash.log`. Logs under `/tmp` are temporary; the evidence needed to interpret the failures is recorded below.

## Demonstrated findings

All findings below are `proven=true`: each has a retained failing assertion, with a concrete code trace where relevant. Related failures are grouped rather than counted as separate findings.

### 1. High: malformed WAV format chunks crash; invalid/truncated payloads are accepted

Source: `Sources/VoiceInputCore/WAV.swift:32–55`, particularly `41–43`.

`testWAVTruncatedFormatChunkRejectsWithoutCrash` supplies a RIFF/WAVE with a `fmt ` header claiming 16 bytes but only two payload bytes. The subprocess log records **`Swift/ContiguousArrayBuffer.swift:600: Fatal error: Index out of range`**, and the parent sees termination status **5** instead of 0. The decoder checks for the eight-byte chunk header, then reads `u16(body + 2)` and later fields without checking that the format body is present. This is reachable through the CLI's `samples(_:)` at `Sources/VoiceInputCLI/main.swift:32–33`; the decoder's Swift trap bypasses the `catch`. The GUI's fake-audio path also uses the decoder, but no GUI execution was performed.

Related retained failures:

- `testWAVNonPCMFormatTagIsRejected`: format tag 6 is accepted because the format tag is never inspected.
- `testWAVTruncatedDataChunkMustNotReturnPartialAudio`: a data chunk claiming 100 bytes with only two supplied bytes returns partial audio rather than throwing. Line 46 clamps the endpoint to the file size.
- `testWAVOddPCMDataLengthIsRejected`: a three-byte 16-bit PCM payload silently loses its incomplete sample.

Suggested fix: validate each chunk's full extent before reading it, require at least 16 format bytes and PCM format tag 1, and require complete, even-length 16-bit sample data. Preserve RIFF padding and extra-chunk support. Crash severity applies to the truncated-format defect; the other three assertions expose additional decoder-integrity defects rather than separately demonstrated crashes.

### 2. High: a short word in a long hold is silently discarded

Source: `Sources/VoiceInputCore/SilenceGate.swift:54–61`.

`testGateShortWordInLongHoldIsNotDiscarded` puts a 0.4-second oscillating burst in a 60-second quiet recording. Analysis correctly reports **0.4 voiced seconds**, but verdict is **`.silence`**, not `.speech`. With fewer than 1% loud frames, the 99th percentile stays at the floor; the verdict returns silence before considering the sufficient voiced duration.

Reachability: `Sources/VoiceInput/Coordinator.swift:138–145` applies the ten-second silence timeout only to `.latched`; a held recording may continue up to 300 seconds. `Sources/VoiceInputCore/Transcription.swift:141–144` returns `.noSpeech` on this gate result, with no transcript produced. This synthetic waveform proves the gate defect, not recognition accuracy on a real recording.

Suggested fix: judge sufficient voiced duration before rejecting solely on the 99th-percentile peak, or use an upper-tail measure that can retain the minimum accepted burst across all allowed recording lengths. Keep constant-noise rejection and short-click rejection.

### 3. High: literal terminal insertion lowercases a filename

Source: `Sources/VoiceInput/Coordinator.swift:231`; transformation in `Sources/VoiceInputCore/TextShaping.swift:54–59`.

`testLiteralTerminalFilenameCapitalizationMustSurviveInsertion` first checks that terminal `TranscriptGuard` preserves `The`, then applies the same join call used by the coordinator after `cat `. The result is **`the`**, not **`The`**. The joiner recognizes the word as a common sentence starter and lowercases it, although the terminal profile requires literal words. The app applies this joiner to every paste profile unconditionally. Those filenames differ on a case-sensitive filesystem; the pure transformation and application call site are proven, not an actual terminal paste.

Suggested fix: make joining profile-aware, or disable capitalization adjustment for `.literal` while retaining any necessary insertion spacing. Do not repair this by excluding one filename from the common-starter list.

### 4. High: the sentinel filter deletes literal content from real text

Source: `Sources/VoiceInputCore/TextShaping.swift:20`.

`testGuardSentinelInsideRealTextMustNotDeleteWords` passes `Replace <empty> with the username.`. The guard returns **`Replace  with the username.`**, silently deleting the token. The prompt at `Sources/VoiceInputCore/AppProfiles.swift:62` specifies an **exact** `<empty>` response for no intelligible speech; it does not authorize removing occurrences from otherwise legitimate dictation. The pipeline accepts the modified string as text at `Transcription.swift:149–150`.

Suggested fix: recognize the sentinel as a whole normalized response, not a substring substitution. Preserve literal sentinel mentions in nonempty dictation, or explicitly reject ambiguous mixed control output without silently rewriting it.

### 5. Medium: dotenv BOM and inline comments corrupt configuration

Source: `Sources/VoiceInputCore/Transcription.swift:165–170`.

`testDotEnvInlineCommentsAfterValues` expects `A=one # comment`, `B="two words" # comment`, and `C='three' # comment` to yield clean values. Actual values retain the comment and, for quoted values, the quotes. `testDotEnvUTF8BOMDoesNotBecomePartOfFirstKey` produces a key beginning with U+FEFF, not `OPENROUTER_API_KEY`. An exact key lookup therefore misses it. The CLI's key lookup at `Sources/VoiceInputCLI/main.swift:72` illustrates the consequence; no real credentials were used or inspected.

Suggested fix: strip a leading BOM once, and parse whitespace-delimited comments outside quotes while preserving `#` inside quoted values and URL fragments. CRLF, empty values, and equals signs already pass the added tests.

### 6. Medium: infinity-valued frames pass the speech gate

Source: `Sources/VoiceInputCore/SilenceGate.swift:39–55,59–62`.

`testGateInfinityBurstMustNotCountAsSpeech` supplies quiet finite samples with a 0.4-second infinity burst. Verdict is **`.speech`**. Squaring, RMS, and logarithm retain infinity; those levels count as voiced frames and satisfy the gate. Uniform NaN/infinity and a NaN-only burst do not pass in the corresponding tests. The demonstrated defect is failure to reject malformed numeric input; occurrence in a real AVAudioEngine callback and any resulting model response are not demonstrated.

Suggested fix: reject nonfinite samples or analysis values at the audio boundary, fail closed before upload, and ensure the gate never classifies nonfinite levels as voice.

### 7. Low: joiner mishandles quote and CRLF sentence boundaries and CJK spacing

Source: `Sources/VoiceInputCore/TextShaping.swift:38–39,52–64`.

Retained failures:

- `testJoinerClosingStraightQuoteNeedsWordBoundary`: after `He said "hello"`, output is `and then left.` without a required leading space, because every straight quote is treated as an opening delimiter.
- `testJoinerSentenceEndInsideQuotesKeepsCapital`: after `“Done.” `, `The next sentence.` becomes `the next sentence.` because the closing quote hides the sentence-ending period.
- `testJoinerNewlineAndCRLFStartNewSentence`: LF passes, but CRLF yields `the meeting.`. Swift treats CRLF as a single `Character`; the set contains LF only.
- `testJoinerCJKPrecedingTextDoesNotAddSpace`: `你好` + `继续` receives a leading space, as does `明天的` + `meeting`.

Suggested fix: use context-sensitive opening/closing delimiter handling, normalize line-ending boundaries, and implement the documented no-space behavior after CJK text. The approved design's section 9 defers Mandarin/mixed-language speech, so the CJK failure is future-scope coverage, not a standalone English-v1 release blocker. Quote and CRLF failures are ordinary English polish defects.

### 8. Low: history limits are not enforced when loading

Source: `Sources/VoiceInputCore/History.swift:23–28`.

`testHistoryLimitOneIsAppliedWhenLoadingLargerHistory` reloads a three-entry file with limit 1 and receives all three entries. `testHistoryLimitZeroIsAppliedWhenLoadingExistingHistory` reloads an existing entry with limit 0 and still receives it. Adding new entries enforces both limits correctly; only initialization ignores them. No configurable privacy-off feature is inferred from a limit of zero.

Suggested fix: apply the validated limit when decoding persisted entries, and define whether truncated history should also be rewritten to disk immediately.

## Complete added-test inventory

Each name is a method of `VoiceInputCoreTests.AdversarialTests`. Failing assertions are intentionally retained for the parent to fix production code.

| Test method | Final result |
| --- | --- |
| testTriggerReleaseWithoutPressAndEscapeStorm | Pass |
| testTriggerRepeatedDownDoesNotRestartHoldClock | Pass |
| testTriggerExactThresholdIsHold | Pass |
| testTriggerDuplicateReleaseDoesNotStopLatch | Pass |
| testTriggerEscapeStormDuringHoldCancelsOnlyOnce | Pass |
| testTriggerEscapeStormDuringLatchCancelsOnlyOnce | Pass |
| testTriggerRepeatedDownAfterLatchStopWaitsForRelease | Pass |
| testTriggerResetFromEveryState | Pass |
| testJoinerEmptyTextAndContext | Pass |
| testJoinerEmojiAndCombiningCharactersStayIntact | Pass |
| testJoinerCJKPrecedingTextDoesNotAddSpace | Fail: two assertions |
| testJoinerIAndAcronymsAndNumbersKeepCase | Pass |
| testJoinerOpeningQuotesAndBracketsDoNotAddSpace | Pass |
| testJoinerClosingStraightQuoteNeedsWordBoundary | Fail |
| testJoinerSentenceEndInsideQuotesKeepsCapital | Fail |
| testJoinerNewlineAndCRLFStartNewSentence | Fail |
| testJoinerTerminalLeadingSpaceMustNotChangeLiteralWords | Pass |
| testGuardExactSentinelWithCRLFIsEmpty | Pass |
| testGuardSentinelInsideRealTextMustNotDeleteWords | Fail |
| testGuardOneLayerOfNestedStraightQuotes | Pass |
| testGuardLanguageTaggedFence | Pass |
| testGuardLanguageTaggedFenceWithCRLF | Pass |
| testGuardCRLFProsePreservesInternalParagraphs | Pass |
| testGuardTerminalRemovesAllNewlineVariants | Pass |
| testGuardVeryShortAudioRejectsOverSlackWords | Pass |
| testGuardWhitespaceAndEmptyFencesAreEmpty | Pass |
| testGateSingleSampleIsNotSpeech | Pass |
| testGateConstantDCOffsetIsSilence | Pass |
| testGateClippedOscillatingSpeechBurstSurvives | Pass |
| testGateFiveMinutesOfSilenceIsDiscarded | Pass |
| testGateShortWordInLongHoldIsNotDiscarded | Fail |
| testGateUniformNonfiniteSamplesAreNotSpeech | Pass |
| testGateInfinityBurstMustNotCountAsSpeech | Fail |
| testGateNaNBurstMustNotCountAsSpeech | Pass |
| testWAVTruncatedRIFFHeaderThrows | Pass |
| testWAVListAndOddJunkChunksBeforeDataDecode | Pass |
| testWAVOddExtendedFormatChunkDecode | Pass |
| testWAVStereoIsExplicitlyUnsupported | Pass |
| testWAVEightBitIsExplicitlyUnsupported | Pass |
| testWAV44100HzIsExplicitlyUnsupported | Pass |
| testWAVNonPCMFormatTagIsRejected | Fail |
| testWAVTruncatedDataChunkMustNotReturnPartialAudio | Fail |
| testWAVOddPCMDataLengthIsRejected | Fail |
| testWAVTruncatedFormatChunkRejectsWithoutCrash | Fail: isolated child crash |
| testResponseMissingChoicesIsBadResponse | Pass |
| testResponseEmptyChoicesIsBadResponse | Pass |
| testResponseNumberContentIsBadResponse | Pass |
| testResponse200ErrorWinsOverChoices | Pass |
| testResponseMalformedChoiceAndMissingMessageAreRejected | Pass |
| testDotEnvCRLFAndEmptyValues | Pass |
| testDotEnvEqualsAndHashesInsideValues | Pass |
| testDotEnvInlineCommentsAfterValues | Fail |
| testDotEnvUTF8BOMDoesNotBecomePartOfFirstKey | Fail |
| testHistoryLimitZeroDiscardsNewEntries | Pass |
| testHistoryLimitOneKeepsNewestAndPersists | Pass |
| testHistoryLimitOneIsAppliedWhenLoadingLargerHistory | Fail |
| testHistoryLimitZeroIsAppliedWhenLoadingExistingHistory | Fail |
| testLiteralTerminalFilenameCapitalizationMustSurviveInsertion | Fail |

## Limits of this review

The tests exercise pure logic and one isolated decoder subprocess. They do not establish live microphone fidelity, Accessibility insertion behavior, clipboard restoration, HUD focus, actual network output, or shortcut behavior under macOS permissions. All eight trigger adversarial tests pass. Missing/empty choices, numeric content, malformed messages, and HTTP-200 error precedence pass. Stereo, 8-bit, and 44.1 kHz WAV rejection is intended because the documented decoder supports only 16-bit mono 16 kHz PCM; those rejections are not findings.
