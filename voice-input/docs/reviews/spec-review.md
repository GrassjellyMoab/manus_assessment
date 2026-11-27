# Spec and code review

Reviewed on 2026-11-27. Project root: `/Users/junchao/Desktop/manus-assessment/voice-input`.

## Scope and evidence

This review compares the approved design with every row in `docs/edge-cases-and-tests.md`. It also traces the Coordinator and TriggerMachine together. File references below are relative to the project root. Line numbers refer to the files read during this review.

The review did not launch the app, change permissions, run app-driving or signing scripts, or make network requests. It did not read the parent `.env` file. No existing source, script, app, test, or documentation file was changed. This report is a new file. No tests were added.

Commands run:

```sh
. /tmp/vi-env.sh
swift --version
swift build $SPMFLAGS
swift test $SPMFLAGS
```

The compiler reports Apple Swift 5.8.1, targeting arm64 macOS 13. The build succeeded. All 37 existing XCTest tests passed with zero failures. The existing suite checks pure logic, request construction, response parsing, WAV fixtures, and history. Its only asynchronous pipeline test returns at the silence gate, before a request. It does not test Coordinator, HotkeyMonitor, actual insertion, permission changes, or a successful or failed URLSession request.

A proven finding below has either an exact code trace or build/test evidence. A code trace proves the behavior for the stated inputs. It does not claim that a real app, device, or provider was exercised.

## Specification precedence

Design section 9 limits speech to English. R3, R4, and P7 are deferred. Section 11 replaces the local model, separate polisher, and rule-based fallback with one audio chat call. P9 and the fallback portions of P10 and P11 are superseded. The no-LLM portion of P12 is superseded because literal terminal dictation also needs cloud recognition.

The deliberate secure-field deviation is accepted. `Coordinator.start`, lines 103–108, refuses a captured password field before recording. It does not record that speech to history. This is not a finding.

Other differences documented in README are still differences from the approved design unless section 9 or 11 changes them. Examples include absent Bluetooth pre-roll, copy-only history, and no alternate insertion strategy.

## Proven findings

### F1. High: the original field and window are not validated

Files: `Sources/VoiceInput/Insertion.swift:6–14,32–53,89–94`; `Sources/VoiceInput/Coordinator.swift:227–235`.

The design requires the field focused at key press, or no insertion. FocusSnapshot stores the PID and properties of the field, but not the AX element, window, or selected range identity. The insertion decision checks only the current frontmost PID and the captured field's eligibility.

Concrete trace: start in TextEdit field A. Move focus to another TextEdit document or field B before delivery. The PID is unchanged. The captured field A accepts text. With secure input off, `decide` returns `.paste`. Cmd+V goes to B, while TextJoiner uses A's preceding text. No branch detects that the field or window changed.

Fix: capture a stable field and window identity. Revalidate both immediately before posting paste. Copy to the clipboard if either differs or cannot be verified. Also treat an unknown focused element as an explicit uncertain state. `acceptsText`, lines 24–28, currently permits nil role, so no-field fallback is not guaranteed for an app that exposes no focused AX element.

### F2. High: changing the shortcut while recording makes Escape and the shortcut unable to stop recording

Files: `Sources/VoiceInput/Coordinator.swift:44–47,67–78,81–85,138–153`; `Sources/VoiceInput/HotkeyMonitor.swift:8,43–57`; `Sources/VoiceInputCore/TriggerMachine.swift:48–82`.

The preference observer resets only the trigger machine and switches the monitored key. It does not cancel or finish the live recording. Resetting a latched machine makes it idle. Resetting a pressed machine makes it await release.

Concrete latched trace: Right Option down and short release make `phase == .recording` and `machine.state == .latched`. Change Settings > Shortcut to Right Command. The observer makes the machine idle, clears HotkeyMonitor's physical down flag, but leaves the recorder and ticker running. Escape is swallowed because phase is recording, yet the idle machine returns `.none`. Right Command down returns `.start`, but `start` rejects the busy phase and resets the machine to awaiting release. Its release returns the machine to idle. Every subsequent press repeats that sequence. The 10-second latched stop no longer applies because the machine is no longer latched. Only the five-minute limit, sleep, or device interruption ends the recording.

Fix: make shortcut changes an explicit lifecycle event. Cancel or finish the current session before switching keys, and reset the machine and physical-key state together. Disable shortcut editing during recording if that is the simpler supported behavior.

### F3. High: clipboard restoration is neither serialized nor crash-safe

Files: `Sources/VoiceInput/Insertion.swift:102–124`; `Sources/VoiceInput/Coordinator.swift:219–235`; `Sources/VoiceInput/AppDelegate.swift:16–40`.

The only saved clipboard snapshot lives in a delayed closure. Coordinator becomes idle before that closure runs. There is no shared insertion transaction or startup recovery.

Overlap trace: clipboard O exists. Paste A saves O, writes A, and schedules restoration. Before 0.5 seconds elapse, paste B saves A, writes B, and schedules restoration. A's restoration sees a changed `changeCount` and returns. B's restoration restores A. O is lost. There is no minimum interval between completed dictations or guard against a second paste while restoration is pending.

Crash trace: paste saves O, replaces the clipboard, and posts Cmd+V. The process exits before the delayed closure. The snapshot disappears with the process. Relaunch does not restore it. History is written before paste, so final text can survive a successful history write, but the user's original clipboard cannot. This directly contradicts S3 and the design's clipboard preservation goal.

Fix: use one pasteboard transaction owner. Do not snapshot a previous transient dictation as the user's clipboard. Serialize swaps or share the original snapshot across overlapping swaps. If crash recovery is required, persist a protected recovery record before replacing the clipboard and recover conditionally at startup without overwriting a newer user copy.

### F4. High: truncated model output is accepted as a complete dictation

Files: `Sources/VoiceInputCore/Transcription.swift:53–59,62–78,148–153`; `Sources/VoiceInput/Coordinator.swift:224–231,247–248`.

Requests cap output at 2,048 tokens. The parser ignores `finish_reason` and returns content even when the provider says generation ended because of the length limit.

Concrete trace: a 200 response contains `choices[0].finish_reason == "length"` and `message.content == "The first part of the dictation."`. Parse returns that content. For a sufficiently long recording, TranscriptGuard accepts its short word count. The pipeline returns `.text`, delivery inserts the partial text and clears `failed`. The audio is not retained for retry. This violates the five-minute requirement to process what was captured and can lose the end of a dictation.

Fix: reject incomplete responses before treating content as final. Retain their audio for retry. Set an output allowance appropriate to the supported recording length, or use a bounded continuation strategy that does not silently insert a partial result.

### F5. High: losing the key between recording and transcription discards audio instead of keeping it for retry

File: `Sources/VoiceInput/Coordinator.swift:87–90,180–199,247–248`.

The start check and the transcription check read the key separately. The second check has an early return that does not populate `failed`.

Concrete trace: start with a valid key and record speech. Remove the key from Keychain before stopping, with no environment key available. `finishRecording` stops the recorder and obtains the samples. `transcribe` finds no key, sets phase to idle, and returns. The samples were not copied to `failed`, history, or any persistent store. Retry cannot recover this utterance. Section 11 says a failed dictation keeps its audio for retry.

Fix: retain the captured audio and its profile before any operation that can fail, including the second key lookup. Route the missing-key branch through the same failure outcome as request failures.

### F6. High: context joining changes literal terminal casing

Files: `Sources/VoiceInput/Coordinator.swift:184,228–231`; `Sources/VoiceInputCore/TextShaping.swift:38–64`; `Sources/VoiceInputCore/AppProfiles.swift:25,30–37,76–79`.

The profile controls recognition and newline removal, but delivery applies TextJoiner to every profile. TextJoiner can lowercase words and add a space. Literal terminal output has no exemption.

Concrete trace: a terminal target exposes preceding text `cd ` and the accepted transcription is `Today`. TextJoiner considers this mid-sentence, recognizes `today` as a common starter, and returns `today`. The app pastes different text into a case-sensitive shell path. The same issue affects literal tokens that happen to match other common starters. The finding concerns the local mutation of an accepted transcript, not a claim about what the speech model will output.

Fix: bypass prose context shaping for literal profiles. If terminal spacing is required, give it a separate explicit rule that never changes token casing.

### F7. Medium: the voiced-duration cutoff contradicts T3

File: `Sources/VoiceInputCore/SilenceGate.swift:23,59–62`.

T3 requires discarding less than 0.4 seconds of voiced audio. The gate's minimum is 0.3 seconds. An analysis with sufficient peak and margin and `voicedSeconds == 0.32` takes `.speech`, not `.tooShort`. The upload boundary trusts that verdict at `Transcription.swift:141–148`.

Fix: use the approved 0.4-second cutoff, or explicitly amend the catalogue if a lower threshold was intentionally chosen. Add exact boundary cases when test changes are authorized.

### F8. Medium: ordinary model labels pass through into inserted text

File: `Sources/VoiceInputCore/TextShaping.swift:15–31`.

P10 requires stripping extra labels or refusing them. The guard removes fences, outer quotes, and `<empty>`, but not labels.

Concrete trace: `Here is the cleaned text: Hello there.` for a two-second recording is below the word-count ceiling. The guard returns the entire string as `.text`. The pipeline and delivery then accept it. Prompt instructions alone do not handle a model violating that instruction.

Fix: strip a narrowly defined leading-label set or reject it and retain audio for retry. Do not revive the superseded rule-based fallback.

### F9. Medium: app configuration does not honor the approved dotenv base URL

Files: `Sources/VoiceInput/System.swift:84–90`; `Sources/VoiceInput/Coordinator.swift:196–201`; `Sources/VoiceInputCLI/main.swift:9–24,71–75`.

Section 9 decision 3 specifies the key and base URL from `.env`. The CLI has this behavior. The app reads only Keychain or `OPENROUTER_API_KEY` from its process environment. It creates OpenRouterConfig with the fixed default URL and never reads `BASE_URL`, even if that variable is already in its environment.

The README intentionally documents importing the key to Keychain. That can satisfy key provisioning after setup, but it does not implement the approved base-URL configuration. The parent dotenv file was not read during this review.

Fix: share a typed configuration loader between the app and CLI. Keep Keychain precedence if desired, but honor the approved base URL and document the supported provisioning behavior.

## Complete edge-case coverage

Statuses mean the following. Implemented means the relevant code path exists, not that every real-app scenario passed. Partial means a requirement or verification layer is absent. Missing means no relevant implementation exists. Superseded and deferred rows are not active defects.

### Trigger and recording

| ID | Status | Implementation, contradiction, or missing evidence |
| --- | --- | --- |
| T1 | Implemented | `TriggerMachine.swift:50–65` starts on down, latches below 0.3 s, and stops on the next down. `CoreTests.swift:16–20` passes. `e2e.sh:61–63` contains an unrun app check. |
| T2 | Partial | `Coordinator.swift:131–145` uses level-based last-voice time and stops latched recording after ten seconds. `endFromApp` processes rather than unconditionally discards. True silence is discarded by `Transcription.swift:141–143`. It has no unit test for the timer or noise heuristic. Varying non-speech noise that passes the energy gate is not guaranteed to be discarded. |
| T3 | Contradicted | The default minimum is 0.3 s, not 0.4 s. `SilenceGate.swift:23,59–62`. F7. |
| T4 | Implemented with reset caveat | Recording cancellation is `Coordinator.swift:155–162`. Processing cancellation invalidates the session at lines 164–169. The normal escape transitions are tested at `CoreTests.swift:28–33`. The shortcut-change trace in F2 defeats cancellation. Processing cancellation is not app-tested. |
| T5 | Implemented with insertion caveat | A busy start resets the machine and returns at `Coordinator.swift:81–85`, so audio/network sessions do not queue. The allowed ignore behavior has no HUD pulse. Phase becomes idle before clipboard restoration at lines 219–231. F3 describes overlapping insertion transactions. |
| T6 | Partial | `HotkeyMonitor.swift:43–63` passes trigger events and other keys through. `TriggerMachine.swift:60–62` cancels a later chord. An Option-first chord briefly starts recording before the other key arrives, contrary to the literal "does not start" wording. A chord with a modifier already down does not start. Pure cancellation test passes at `CoreTests.swift:22–26`. No upload occurs on the normal cancellation path. |
| T7 | Implemented, output completeness gap | `Coordinator.swift:33,138–153` stops at 300 seconds and processes samples. The timer runs at 0.5-second intervals and depends on the main run loop. No five-minute test exists. A length-truncated response is accepted, so all captured speech is not guaranteed to survive. F4. |
| T8 | Partial | Secure fields are refused before recording at `Coordinator.swift:103–108`, as intentionally approved for this review. `Insertion.swift:92` checks Secure Event Input only at insertion. `AppDelegate.swift:42–54` and `Coordinator.swift:55–62` never show a secure-input unavailable state. The required icon explanation for suppressed events is missing. Actual OS event suppression was not tested. |
| T9 | Implemented, untested | `HotkeyMonitor.swift:38–40` re-enables the tap after timeout or user-input disabling. There is no U test for this callback. It does not resynchronize a missed physical release. See the sleep/release trace below. |
| T10 | Partial | Microphone permission is checked at each start in `Coordinator.swift:91–101`. A denied grant shows a HUD notice. A not-determined grant requests permission and returns without a HUD prompt. Accessibility is not rechecked there. Revocation while running was not exercised. |
| T11 | Implemented error path, unverified device behavior | `AudioRecorder.swift:71–85` propagates engine-start failures. `Coordinator.swift:109–113` reports "No microphone available", not a specific busy diagnosis. Shared microphone operation was not exercised. |
| T12 | Implemented recovery path, unverified | `AudioRecorder.swift:44–46,88–98` reopens after a configuration change. Failure invokes `Coordinator.endFromApp` and processes retained samples. No headset switching, failure-after-reopen, or engine exception test was run. |
| T13 | Missing pre-roll | `AudioRecorder.swift:34–48,71–85,100–121` keeps chunks delivered after starting the engine. There is no pre-roll ring buffer or capture before startup. README line 106 tells the user to wait for Bluetooth wakeup or use the built-in mic. The fixture fake source cannot prove capture at time zero. |
| T14 | Partial | `Coordinator.swift:48–50,172–175` discards recording and cancels processing on will-sleep. The recorder stops cleanly through lines 155–162. No wake handler resynchronizes physical-key state. A lost release causes a missed first press as traced below. Real sleep/wake was not run. |

### Recognition

| ID | Status | Implementation, contradiction, or missing evidence |
| --- | --- | --- |
| R1 | Implemented for gate failures and tested fixtures | `SilenceGate.swift:47–62` and `Transcription.swift:141–143` block uploads before WAV creation and client use. Silence and room-tone fixtures pass at `CoreTests.swift:209–215,230–235`. This is an energy/dynamic-range gate, not semantic speech detection. It does not prove rejection of every room-noise waveform or every hallucination from a passing noisy clip. |
| R2 | Implemented engine choice, accuracy unverified here | Default Gemini 3 Flash and English prompt are `Transcription.swift:10` and `AppProfiles.swift:58–64`. Section 11 records prior synthetic WER evidence. No agreed owner-voice threshold or fresh WER assertion was verified. `integration-test.sh:28–52` uses predicates, not WER. |
| R3 | Deferred | English-only decision in section 9. No Simplified Chinese enforcement is implemented. |
| R4 | Deferred | English-only decision in section 9. No language-mix preservation guarantee is implemented. |
| R5 | Prompt support, partial verification | Preferences parses vocabulary at `System.swift:37–40`. `Coordinator.swift:202,212` passes it through, and `AppProfiles.swift:88–90` asks for exact spelling. The prompt test at `CoreTests.swift:141–144` passes. There is no acoustic vocabulary accuracy test in the existing suite or integration script. |
| R6 | Partial | A complete sample array is sent once at `Transcription.swift:146–148`. Latched mode ends after ten seconds without a detected voice at `Coordinator.swift:143–145`, so pauses longer than that split dictation by policy. Hold mode keeps recording through pauses. No pause-coherence fixture assertion exists. |
| R7 | Partial | Quiet input below -55 dBFS or without a ten-decibel margin is rejected by `SilenceGate.swift:25–27,55–62`. This permits safe discard, but neither the gate nor guard proves that accepted quiet noise never produces invented speech. No whispered fixture test exists. |
| R8 | Missing speaker isolation and limit documentation | `AudioRecorder.swift:20,74–77` captures default mono input. `AppProfiles.swift:58–79` has no primary-speaker selection rule. No speaker diarization or separation exists. README privacy and troubleshooting sections do not document this limit. Do not claim that TV or another speaker is filtered. |

### Polish

| ID | Status | Implementation, contradiction, or missing evidence |
| --- | --- | --- |
| P1 | Prompt and unrun integration support | Filler and casing rules are `AppProfiles.swift:66–71`. `integration-test.sh:33` checks filler removal and Friday, not the exact expected sentence. No local fallback is required after section 11. |
| P2 | Prompt and unrun integration support | Correction rule at `AppProfiles.swift:68`. `integration-test.sh:34` checks Wednesday without Tuesday, not exact time formatting. |
| P3 | Prompt and unrun integration support | Email formatting at `AppProfiles.swift:69`. `integration-test.sh:35` checks john@example.com. |
| P4 | Prompt and unrun integration support | Enumerated list rule at `AppProfiles.swift:70`. Prose/chat permit newlines at lines 26–27. `integration-test.sh:36` checks milk, flights, and a list marker or newline, not exactly three correct numbered items. |
| P5 | Prompt and unrun integration/E2E support | Anti-answer preamble at `AppProfiles.swift:59–63`. `integration-test.sh:30,37` and `e2e.sh:65–69` check questions. Local prompt tests do not prove actual model behavior. |
| P6 | Prompt and unrun integration support | Same preamble. `integration-test.sh:31–32` covers dictated requests and instructions. No runtime semantic comparison rejects an equal-length answered instruction. |
| P7 | Deferred | English-only decision in section 9. |
| P8 | Partial | Generic preservation of words, tone, and meaning exists at `AppProfiles.swift:70–71`. There is no explicit anti-censorship rule and no profanity golden assertion in `CoreTests.swift` or `integration-test.sh:28–41`. Provider censorship was not tested. |
| P9 | Superseded | Section 11 drops rule-based fallback because cloud failure supplies no transcript. Request timeout is now `15 + audioSeconds / 5` at `Transcription.swift:109`. Failure audio is normally held at `Coordinator.swift:247–248`, except F5. |
| P10 | Partial | Guard strips fences, quotes, and sentinel at `TextShaping.swift:15–24`. It does not strip ordinary preambles. F8. The old fallback clause is superseded. |
| P11 | Partial, fallback clause superseded | `TextShaping.swift:29–30` checks only output words relative to total audio duration. It has no original transcript or word-overlap check in the one-call design. `Transcription.swift:152` turns implausible output into a retryable retained failure, not fallback text. A different sentence within the length bound is accepted. This is a guard limitation, not proof of a live model rewrite. |
| P12 | Partly superseded, local literal gap | No-LLM is superseded by section 11. Literal terminals get a distinct verbatim prompt at `AppProfiles.swift:76–86` and local newline flattening at `TextShaping.swift:25–26`. VS Code and other editors use prose fallback at `AppProfiles.swift:49–51`, unlike the old row's editor-literal wording. Initial profiles were left to the builder. Delivery still applies case-changing joining to terminals. F6. |

### Insertion

| ID | Status | Implementation, contradiction, or missing evidence |
| --- | --- | --- |
| I1 | Implemented paste path, limited verification | `Insertion.swift:102–134` posts one Cmd+V. `e2e.sh:44–54` contains TextEdit checks, but no Cmd+Z assertion. Notes is not exercised by that script. F1 limits cursor correctness. |
| I2 | Implemented generic paste, unverified | Same paste path. No Chrome, Safari, Gmail, Google Docs, or contenteditable case exists in the provided E2E script. F1 applies. |
| I3 | Implemented generic paste, partial | Restore waits a fixed 0.5 seconds at `Insertion.swift:85,114–123`, not acknowledgment that an Electron app read it. No Slack, VS Code, or Notion E2E exists. Slow paste consumption remains unverified. F3 applies. |
| I4 | Implemented newline protection, literal gap | Terminal table at `AppProfiles.swift:30–37`; newline flattening at `TextShaping.swift:25–26`. `CoreTests.swift:106–108` passes. No real terminal E2E exists. F6 describes case mutation. |
| I5 | Implemented for different PID | `Insertion.swift:90` refuses a changed frontmost PID. `Coordinator.swift:233–235` copies and displays the reason. No app-switch E2E is present. Same-app window changes are not protected. F1. |
| I6 | Accepted deviation at press, incomplete final validation | Captured secure subrole is refused by `Coordinator.swift:103–108`. Secure Event Input is checked at delivery by `Insertion.swift:92`. The current focused field's subrole is never recaptured. F1 applies to changing fields during processing. No password E2E exists. |
| I7 | Partial | Known non-text AX roles cause clipboard fallback at `Insertion.swift:18–28,91`. Nil role is explicitly accepted, so a missing or unreadable focused element does not reliably copy. Clipboard/history notices are `Coordinator.swift:227,233–235`. No Finder/desktop E2E exists. |
| I8 | Partial | All materializable pasteboard item types are copied as Data at `Insertion.swift:104–107` and restored at lines 118–123. No image/file/rich-text fixture test exists. Exact restoration is defeated by F3. |
| I9 | Marker implemented, manager behavior unverified | `Insertion.swift:83,111` writes org.nspasteboard.TransientType. Whether Raycast/Maccy honors it was not tested. Intentional clipboard fallback writes without the marker at lines 96–100. |
| I10 | Generic paste strategy, unverified composition | Cmd+V avoids Unicode typing at `Insertion.swift:127–134`. No code reads, commits, or cancels IME composition. The Pinyin-composition outcome has no E2E or manual proof. This is an insertion compatibility row, not a deferred Mandarin-recognition row. |
| I11 | Implemented through normal paste, unverified selection | Cmd+V normally replaces the current selection. The original selection is not tracked or revalidated. `Insertion.swift:61–72` reads only preceding text. No selection E2E exists. F1 applies. |
| I12 | Partial | `TextShaping.swift:52–60` lowercases only common starters. After `and `, `The meeting...` becomes lowercase without extra space, but `Send it...` is not in the list and stays capitalized. `CoreTests.swift:67–79` covers some starters and proper-name preservation, not the catalogue case generally. |
| I13 | Implemented and unit-covered | `TextShaping.swift:62–64` adds a leading space after a word. `CoreTests.swift:67–69` passes. |
| I14 | Missing | `TextShaping.swift:38,62–64` has no Chinese-character spacing rule. After `你好`, `世界` returns with a leading space. Section 9 explicitly defers Mandarin speech rows, but does not waive insertion into pre-existing Chinese text. If broader Chinese context is intentionally excluded, record that decision. |
| I15 | Missing | `AppProfile` has no insertion strategy list at `AppProfiles.swift:12–20`. Inserter posts Cmd+V with no verification or next strategy at `Insertion.swift:102–134`. README line 108 acknowledges that some apps ignore it and directs the user to history. No Unicode fallback or blocked-paste E2E exists. |
| I16 | HUD support, real insertion unverified | `HUD.swift:63–83` sets canJoinAllSpaces and fullScreenAuxiliary and positions on the mouse screen. No fullscreen/Space manual run occurred. F1 still applies. |
| I17 | Implemented one-paste path, unverified size and undo | `Insertion.swift:109–134` writes the whole String and posts one paste. No chunking or synthetic Return is used. The E2E script has no 2,000-character or undo case. Provider completeness is a separate F4 gap. |
| I18 | String/Data path, unverified app behavior | Pasteboard String at `Insertion.swift:110` avoids per-character Unicode synthesis. Swift string processing preserves grapheme content except the deliberate guard/joiner transformations. No emoji/non-BMP E2E or unit case exists. |

### App and system

| ID | Status | Implementation, contradiction, or missing evidence |
| --- | --- | --- |
| S1 | Partial and changed permission architecture | `SettingsView.swift:21–33,80–83` refreshes Microphone and Accessibility status. No Input Monitoring row exists. The app uses a default active tap at `HotkeyMonitor.swift:26`, not the design's listen-only tap. `AppDelegate.swift:29–38` starts the hotkey before all required grants/key are present; start itself refuses missing microphone/key. Onboarding is Settings, with no model download after section 11. Actual first-launch permissions were not run. |
| S2 | Superseded | No local model download is needed after sections 9 and 11. Key provisioning replaces it. No missing download finding. |
| S3 | Contradicted for clipboard | F3. There is no durable clipboard snapshot or recovery. History adds before paste at `Coordinator.swift:227`, and `History.swift:33–36` writes atomically, but write failures are silently ignored. The existing persistence test does not simulate a mid-insertion crash. |
| S4 | Implemented, unverified monitor behavior | `HUD.swift:79–83` selects the screen containing the mouse cursor. No two-monitor manual run occurred. |
| S5 | Implemented, unverified login behavior | `SettingsView.swift:14,60–64,94–101` uses SMAppService. App startup has no window when prerequisites are satisfied at `AppDelegate.swift:37–39`. A missing permission/key intentionally opens Settings. No actual login test occurred. |
| S6 | Unverified | Recorder clears its live buffer at `AudioRecorder.swift:36–39,64–68`, timers/observers stop at lines 55–63, and history caps at `History.swift:30–32`. One failed audio array remains by design in `Coordinator.swift:28,247–248`; a successful text clears it at line 225. No 100-dictation memory measurement was run. Do not infer flat memory from these paths or from passing unit tests. |

## Design decision coverage

### Section 9 decisions

| Decision | Coverage |
| --- | --- |
| 9.1 Personal daily use on this Mac | Native macOS-only package and LSUIElement bundle. No accounts, sync, or application backend is implemented. `Package.swift:5–10`, `App/Info.plist:19–22`. |
| 9.2 English only, accuracy first | Prompt explicitly says English at `AppProfiles.swift:59–60`. Default engine matches the measured choice at `Transcription.swift:10`. Owner-voice accuracy remains unverified. Deferred Mandarin speech rows are identified above. |
| 9.3 OpenRouter, key and base URL from dotenv | Endpoint and audio transport implemented. App provisioning and base URL differ. F9. No code enforces the external $1,000 workspace key limit, nor does the design require a second app-side budget. No key contents were inspected. |
| 9.4 macOS 13+ | `Package.swift:6` and `App/Info.plist:19–20` both require 13.0. Build succeeds on Swift 5.8.1. |
| 9.5 Right Option, hold/tap, Escape | Default key is Right Option at `System.swift:7–15,32`; behavior is `TriggerMachine.swift:50–71`. Changing keys can break the live lifecycle. F2. |
| 9.6 Light cleanup, app style, literal terminals, unchanged meaning | Prose/chat/literal prompts and profile table exist at `AppProfiles.swift:25–47,58–92`. Local terminal casing violates literal behavior. F6. Semantic preservation is prompt-based plus a length ceiling, not a proven guarantee. |
| 9.7 Replace selected text | One Cmd+V uses the target app's current selection. No replacement-selection tracking exists. I11 and F1. |
| 9.8 Insert once on release, state-only HUD | Normal hold release and latched stop invoke one pipeline. No streaming or partial words appear. `Coordinator.swift:67–78,180–214`; `HUD.swift:101–124`. Timer stops can also submit. There is no distinct insertion phase and clipboard completion outlives processing. F3. |
| 9.9 No focused text field copies to clipboard/history and says so | `Coordinator.swift:227–235` implements copy notices/history. Non-text classification is permissive for unknown roles. I7. |
| 9.10 Stable self-signed local build | `build-app.sh:10,22–29` uses VoiceInput Dev when available, but permits ad-hoc fallback. Stable identity provisioning is supported, not mandatory. No certificate or package signing operation was run. |
| 9.11 Stay on Xcode 14.3.1 and macOS 13 | Package uses tools version 5.8. Current build and XCTest run succeed with Apple Swift 5.8.1. No Swift 5.9+ feature or Swift Testing dependency is needed by the inspected sources. |
| UI direction after decision 11 | Standard SwiftUI Form and controls at `SettingsView.swift:19–79`. HUD has no appearance/disappearance animation at `HUD.swift:26–44,74,97`; only level bars animate at lines 127–138. A processing spinner shows state, not words. |

### Section 11 decisions

| Decision | Coverage |
| --- | --- |
| Use chat/completions with input_audio instead of the guardrail-blocked STT endpoint | `Transcription.swift:43–58,107` implements this exactly. No /audio/transcriptions request exists in the app pipeline. |
| Gemini 3 Flash Preview first | `Transcription.swift:10`; `System.swift:33,43–46` uses it by default. Model is user-editable as permitted by Settings, so it is not forcibly fixed. |
| Minimal reasoning, temperature zero | `Transcription.swift:55,57` implements both. Request unit test at `CoreTests.swift:146–154` passes. |
| One call transcribes and cleans | `Transcription.swift:91–103,148` calls one model on success. Cleanup is in the system prompt. A retryable first-model failure can make a second audio call, as intended. No separate polish request exists. |
| Gemini 3.1 Flash Lite fallback when the first model errors | Default order is correct, but fallback is only for 404, 408, 429, >=500, network, or bad-response errors at `Transcription.swift:34–39,94–101`. A model-specific 400 or 403 aborts without trying the fallback. Treat this as a partial implementation of the broad "errors" wording. Shared credential failures such as 401 reasonably need not be retried against another model. There is no client fallback test. |
| Drop rule-based polisher | Implemented. No rule-based fallback exists. Do not file P9 as an active defect. |
| Failed dictation keeps audio for menu retry | Ordinary pipeline failures retain samples at `Coordinator.swift:247–248`, and retry uses target nil at lines 189–191. Missing-key failure loses samples. F5. Provider truncation looks like success and clears retry audio. F4. Cancellation intentionally discards rather than offers retry. |
| Synthetic benchmark limitations and rerun on the owner's voice | Design lines 187 and README lines 131–139 document the limitation and rerun path. No fresh model benchmark was run and no synthetic WER figure is claimed as owner-voice accuracy. |

### Remaining design commitments

| Commitment | Coverage |
| --- | --- |
| Original focused field or nowhere | Contradicted by F1. |
| Clipboard contents never lost | Contradicted by F3. Intentional clipboard-only outcomes overwrite the clipboard by requirement. External user copies win through changeCount at `Insertion.swift:116`. |
| No password insertion | Press-time refusal is the accepted deviation. Current secure input has an insertion check, but there is no current-field identity/subrole check. I6. |
| No silence upload | Implemented when the local gate rejects audio and proven on supplied room-tone/silence fixtures. It is not a speaker-aware or universal hallucination filter. R1/R8. |
| Terminal text never executes through a newline | Local newline flattening is implemented and unit-tested. Correct literal casing is not. I4/F6. |
| Reducer with state-associated data and emitted side-effect commands | Partial architecture. TriggerMachine is pure, but Coordinator has an independent phase, optional target, task, and samples passed through closures at `Coordinator.swift:8–29`. It performs effects directly rather than emitting commands. Tests import only VoiceInputCore at `CoreTests.swift:1–2`, so the end-to-end lifecycle is not reducer-tested. F2 is a concrete divergence between these two states. |
| Per-app insertion strategy table | Missing. Profiles contain only style/newline policy at `AppProfiles.swift:12–20`. I15. |
| 16 kHz mono memory audio | Implemented at `AudioRecorder.swift:20,74–77,100–119` and `WAV.swift:4–22`. WAV round-trip test passes. Bluetooth pre-roll is absent. T13. |
| HUD never takes focus and uses the cursor screen | Nonactivating borderless panel, ignoresMouseEvents, and mouse-screen placement at `HUD.swift:63–83`. No makeKey call exists in HUD. Settings deliberately activates separately at `AppDelegate.swift:122–123`. Real HUD focus behavior remains manual. |
| HUD outcome for one second | Successful paste hides the HUD immediately at `Coordinator.swift:232`. Other notices last two to four seconds at lines 235,239–249 and `HUD.swift:34`. Exact timeout was left to the builder, but success has no outcome display. |
| History last 50 with app/time, copy and re-insert | Store caps 50 with app/time at `History.swift:3–13,23,30–36`. UI exposes only ten entries and copy at `AppDelegate.swift:78–85,107–110`. There is no history re-insert action or view for the remaining 40 entries. README explicitly documents the ten-entry UI. |
| Permissions rechecked at every press | Microphone/key are checked at `Coordinator.swift:87–101`. Accessibility is not. Input Monitoring is omitted because the implementation changed to an active tap, but the approved permission/tap architecture was not updated. T8/T10/S1. |
| E2E app matrix and edge-case mapping | The provided script drives only TextEdit and a handful of cases at `e2e.sh:44–75`. It does not implement the full app/edge-case matrix promised by design section 7. All E2E and cloud checks remained unrun in this review. |
| Release-to-insert latency target | No fresh latency measurement. The design's under-1.5-second target is explicitly not a guaranteed measured result. The log timer begins after recorder stop and client setup at `Coordinator.swift:207`, before the pipeline runs its gate. It does not begin at physical release and ends before paste consumption/restoration at lines 222–237. That log is not an end-to-end latency assertion. |

## Coordinator event traces

### Normal hold and latch paths

Hold: down changes machine idle to pressed and starts recording. A release at or above 0.3 seconds changes the machine to idle and calls finishRecording. It invalidates the ticker, stops the recorder, and enters processing with a new session ID. Delivery requires both the matching ID and processing phase. Normal text is added to history and pasted or copied once.

Latch: down starts recording. Short release changes the machine to latched and updates the HUD. Next down changes the machine to awaitingRelease and stops recording. Its release returns the machine to idle without starting a second recording. Processing ignores a new start and preserves release suppression. References: `TriggerMachine.swift:50–71`; `Coordinator.swift:67–85,180–219`.

### Escape while processing and late results

For a normal hold-stop path, machine is idle during processing. Escape takes Coordinator's special branch at lines 68–70, cancels the task, increments session, and makes phase idle. A late deliver with the old ID fails the guard at line 219. If a new dictation has already begun, it also has a newer ID. The old result cannot insert, add history, clear the newer task, or replace failed audio.

For latch-stop or a busy ignored press, machine can be awaitingRelease during processing. Escape cancels processing without resetting the machine. The physical release normally consumes awaitingRelease and restores idle. This is correct while releases are delivered. The following missing-release trace explains the recovery gap.

Cancellation cannot recall audio already sent to OpenRouter. This review does not claim that processing Escape retroactively prevents an upload. Its proven local behavior is to prevent delivery/history/clipboard mutation for the canceled result. The README's "nothing ... sent" wording for processing cancellation is stronger than this implementation can guarantee.

### Sleep and a missed physical release

Trace inputs: trigger down, willSleep, no trigger-up callback before wake, then a complete new press/release. WillSleep calls machine.reset. For a held trigger this makes awaitingRelease, then cancels the recorder and returns phase to idle. HotkeyMonitor still has `triggerDown == true`. On the next physical down, lines 44–45 see no change and suppress the event. The new release sets triggerDown false and lets the machine consume awaitingRelease. That whole first post-wake press does nothing. A subsequent press starts normally.

This is a proven trace for a missing release, not a claim that a real sleep test always loses releases. No wake resynchronization exists. The same stale physical-down condition can follow disabled-tap intervals. References: `Coordinator.swift:48–50,172–175`; `TriggerMachine.swift:78–82`; `HotkeyMonitor.swift:38–49`.

### Time limit, silence stop, and device interruption

All three use endFromApp. It resets the machine before finishing audio. Latched reset becomes idle, so the next press can start fresh after processing. Held reset becomes awaitingRelease, so the still-held trigger's eventual release cannot relatch a dead recording. A press while processing is rejected. Timer invalidation prevents the same recording from being submitted twice. References: `Coordinator.swift:131–153,180–186`; `AudioRecorder.swift:88–98`.

The automatic silence detector starts with lastVoiceAt at recording start. Its dynamic floor uses the first level and a slowly rising minimum at `Coordinator.swift:134–135`. It is not the exact same threshold computation as the final gate. A sequence with no level exceeding floor plus ten decibels stops a latched session ten seconds after start even if the recorder is receiving nonzero samples. No test proves this distinction harmless for steady quiet speech. That acoustic concern is unproven and is not a ranked finding.

### Retry

Retry requires failed audio and idle phase. It preserves the original profile and app name, sends no original target, and copies accepted text to the clipboard/history rather than pasting into a new field. Failure can replace the retained failed samples. Session IDs protect against an earlier canceled request overwriting a retry. References: `Coordinator.swift:53,189–219,224–248`.

Starting a new recording does not clear failed audio. A later noSpeech or tooShort result also does not clear it, so the menu can still retry the most recent failed utterance. That is consistent with "Retry Last Dictation" meaning the last failure, but the UI label does not explain the distinction. Sleep during processing cancels the current retry but retains the previously failed tuple. No retry target is resurrected.

### Shortcut change

F2 proves that resetting TriggerMachine without changing Coordinator phase leaves the active recording unreachable through ordinary stop and Escape events. This is the main stuck-state finding. The target is assigned before recording phase at `Coordinator.swift:115–120`, so the guard in finishRecording does not create a missing-target stuck state on the inspected normal start path.

## Verification gaps, not proven runtime defects

Real AX field behavior, secure-input suppression, Bluetooth startup/interruption, Pinyin composition, clipboard managers, slow paste consumption, fullscreen/Spaces, login, and memory stability remain unverified. No Apple documentation was fetched because this role prohibits network access. No provider output or semantic accuracy was tested live.

The highest-value next authorized checks are a same-app field switch, a shortcut change during a latched recording followed by Escape, overlapping pasteboard transactions, a crash before restoration, and a stubbed response with finish_reason length. These target the proven traces rather than repeat the passing pure trigger tests.
