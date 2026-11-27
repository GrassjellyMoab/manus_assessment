# macOS platform review

Reviewed on 2026-11-27 for macOS 13.3, Xcode 14.3.1, and Swift 5.8.1.

## Scope and result

This review covers `Sources/VoiceInput/*.swift`, `App/Info.plist`, and the three signing, packaging, and key-import scripts. The approved design and edge-case catalogue were read first. Five findings are listed below. Four are high severity and one is medium severity.

No existing source, script, app metadata, or documentation file was changed. This report is a new file. No tests were added. The app was not launched. No keyboard events were posted, clipboard operations performed, microphone opened, Keychain item accessed, signing identity imported, System Settings changed, or network request made. The `.env` file was not read.

`proven=true` means an executed offline check, an explicit code-path counterexample, or a quoted installed Apple API contract establishes the finding. It does not mean a live failure was reproduced in a named app. Hardware and interactive cases remain unverified where stated.

## Findings

### M1. High: insertion validates a process, not the original field

**Location:** `Sources/VoiceInput/Insertion.swift:6-14, 32-52, 89-93`; `Sources/VoiceInput/Coordinator.swift:103-115, 228-231`.

**Evidence:** `FocusSnapshot` stores a PID and field metadata, but no `AXUIElement` or window identity. `Inserter.decide` checks the current frontmost PID against the saved PID. It then checks the saved `acceptsText`, not the current focused element.

A concrete counterexample is dictating in one Slack conversation, then selecting another conversation in the same process before transcription completes. The PID remains equal, the saved field accepts text, and Secure Input remains off. `decide` returns `.paste`, and `postCommandV` targets the new conversation. The same problem applies to another editor window, a browser tab, or another ordinary field. Checking Secure Input does not establish that focus still belongs to the original field. The saved preceding text can also shape the output for the wrong cursor position.

This violates the design requirement that text return to the original field or nowhere. **Proven: true**, by the complete branch trace above. No real paste was performed.

**Suggested fix:** Retain the focused AX element and window identity at capture. Re-read focus, field identity, secure-field status, and insertion context immediately before insertion. Copy to the clipboard when identity changed or cannot be established. Do not reactivate a different window to force insertion.

### M2. High: the clipboard swap can paste old content or lose the old clipboard

**Location:** `Sources/VoiceInput/Insertion.swift:84-85, 102-124`.

**Evidence:** The implementation saves readable representations, replaces the clipboard, posts Cmd+V, and restores after a fixed 0.5 seconds. There is no acknowledgement that the target consumed the text.

The following source-level schedules establish the failure modes:

1. The target's event queue is busy. Cmd+V is posted at time zero. The restoration callback runs at 0.5 seconds. The target handles Cmd+V at 0.6 seconds and reads the restored old clipboard. The user gets the wrong text, image, or other content.
2. A clipboard manager republishes the temporary dictated text before 0.5 seconds. This advances `changeCount`. The restoration guard returns without restoring the saved original clipboard. The transient marker is advisory and does not prevent a writer from doing this.
3. The process exits or crashes after `clearContents` and before the delayed callback. The old data exists only in the callback's captured in-memory array. The clipboard remains replaced, with no persistent recovery path in this implementation. This is the S3 case.
4. Another app copies data while the snapshot loop is fetching a slow promised representation. The implementation does not compare the clipboard generation before and after snapshot collection. Its later unconditional `clearContents` can overwrite that newer copy.

**Proven: true**, as scheduling counterexamples through the indicated lines. These schedules were not executed against the real clipboard or a particular clipboard manager.

**Suggested fix:** Treat snapshot, publication, consumption, and restoration as one insertion operation. Abort if the clipboard changes during snapshot collection. Keep insertion busy until restoration completes. Prefer verified non-clipboard insertion where supported. A pasteboard fallback needs consumption confirmation or a bounded, documented failure policy that keeps dictated text available. Preserve a recoverable original snapshot when a swap is unavoidable. A longer fixed delay reduces risk but cannot guarantee correct consumption. Do not overwrite genuinely new user copies during recovery.

### M3. High: key import exposes the API key in process arguments

**Location:** `scripts/import-key.sh:9, 16`.

**Evidence:** The script expands the secret into `security add-generic-password ... -w "$KEY"`. The password therefore becomes an argument to the `security` process. A process inspector with sufficient local access can read that argument while the command runs. This is a local exposure, not evidence that anyone retrieved the real key.

The installed `security help add-generic-password` explicitly states: "Use of the -p or -w options is insecure. Specify -w as the last option to be prompted."

The script's statement that the key is never printed does not prevent this exposure. **Proven: true**, by the command construction and the local Apple tool's warning. The script and real key were not executed or read.

**Suggested fix:** Use a small helper that reads the secret from standard input and calls `SecItemAdd` or `SecItemUpdate`. Do not put the key in argv or a generated command string. Keep the secret out of logs and shell tracing. Continue to restrict the item's trusted application.

### M4. High: changing the shortcut during hands-free recording leaves Escape swallowed

**Location:** `Sources/VoiceInput/Coordinator.swift:40-47, 67-78, 138-145`; `Sources/VoiceInput/HotkeyMonitor.swift:58-61`; `Sources/VoiceInputCore/TriggerMachine.swift:66-73, 78-82`.

**Evidence:** Start hands-free dictation, then change the shortcut in Settings while recording. The preference subscription calls `machine.reset()` and changes the hotkey. It does not stop the recorder or set `phase` to `.idle`.

The executed offline probe used the actual `TriggerMachine` source. A short press reaches `.latched`. Reset reaches `.idle`. Handling `.escape` then returns `.none`. Meanwhile `shouldSwallowEscape` still returns true because it tests the coordinator's `.recording` phase. `HotkeyMonitor` discards each Escape key-down even though the coordinator does not cancel recording.

The latch silence timeout also stops applying because `tick` tests `machine.state == .latched`. Recording can continue until the five-minute cap. Pressing the newly selected trigger first tries `.start`, hits the busy guard, and resets the machine again. It does not directly stop the existing recording.

**Proven: true**, by the executed reducer probe and the coordinator branch trace. The temporary probe did not instantiate the app or recorder.

**Suggested fix:** Cancel the active session before applying a shortcut change, or disable the picker while recording and processing. Handle Escape cancellation according to the coordinator phase before consulting the reducer, so a reducer mismatch cannot disable cancellation. Maintain the invariant that a recording phase has a recording reducer state.

### M5. Medium: cold-start capture has no pre-roll to protect the first word

**Location:** `Sources/VoiceInput/Coordinator.swift:87-110`; `Sources/VoiceInput/AudioRecorder.swift:34-48, 71-85, 62-63`.

**Evidence:** On trigger-down, the coordinator reads the key and performs synchronous AX inspection before calling `recorder.start`. The recorder then queries the input format, constructs a converter, installs the tap, prepares the engine, and starts it. The engine is stopped and the tap removed after each session. No capture or rolling buffer exists before engine startup.

Speech during that startup interval is therefore outside this recording. Keeping all samples after the tap starts cannot recover speech from before capture. This proves that the design's first-300-ms retention guarantee and T13 pre-roll mechanism are not implemented. It does not establish the delay of this Mac's microphone or AirPods. Those were not exercised.

**Proven: true**, for the absent pre-roll and cold-start sequence, by code trace. **Suggested fix:** Either provide an explicitly authorized warm-capture pre-roll buffer or narrow the guarantee and show a reliable recording-ready cue before the user speaks. Do not silently keep the microphone running outside the stated privacy policy. Move avoidable synchronous work out of the capture-critical path.

## Answers to the eight platform questions

### 1. Right Option, Right Command, left-plus-right, and timeout recovery

The keycodes and device masks are correct. `System.swift:13-20` uses Right Option 61 with `0x40`, and Right Command 54 with `0x10`. The installed Carbon `Events.h:276-278` defines `kVK_RightCommand = 0x36` and `kVK_RightOption = 0x3D`. IOKit's `hidsystem/IOLLEvent.h:256-259` defines the right Command and Option bits as `0x10` and `0x40`, and the left bits as `0x08` and `0x20`.

`HotkeyMonitor.swift:43-49` tests the right-specific bit instead of the aggregate Command or Option flag. Releasing the right key while the left remains held therefore produces `.triggerUp`. The left key is deliberately treated as a chord. A left-first press produces `.otherKey`, not a dictation start. A left press during a right-key hold cancels the dictation through `.otherKey`.

An offline probe fed allocated, unposted CGEvents into a temporary copy of `handle`. The only changes to that copy were removing the module import and exposing the private method for the probe. Both trigger choices produced the expected down, other-key, and up sequence. Both left-first cases produced other-key and up without starting.

`HotkeyMonitor.swift:38-40` calls `CGEvent.tapEnable(..., enable: true)` for both timeout and user-input disable notifications. Re-enabling is present. The callback still performs recorder startup and AX calls synchronously through `onEvent`; re-enable does not recover an event missed during a disable interval. No actual event tap was installed or deliberately timed out.

### 2. Can Escape swallowing get stuck?

Yes, through M4. Normal recording and processing cancellation paths clear the coordinator phase, so the common path is not stuck. The stuck path is the reducer reset while `.recording` remains active. It is bounded by the five-minute recording cap, not permanent.

### 3. Paste, restore, rich items, clipboard managers, and file promises

M2 establishes incorrect timing and ownership cases. For ordinary eagerly readable items, the code copies every advertised type that yields `Data` and reconstructs every item. It does not reduce the clipboard to plain text. Creating fresh `NSPasteboardItem` objects for restoration is correct.

Apple's `NSPasteboardItem.h:29` states that writing an already-bound item to a pasteboard raises an exception. Line 31 states that an item is valid only until the pasteboard owner changes. The reconstruction avoids that bound-item exception.

The exact-preservation claim is nevertheless too broad. The snapshot omits any type whose `data(forType:)` returns nil, and it does not retain data-provider behavior. Apple's `NSPasteboardItem.h:47-49` describes provider registration as a promise for a requested type. Lines 73-74 tie provider lifetime to fulfilled promises or changed ownership. File promises can involve source-side behavior, not just replayable bytes. Exact file-promise restoration was not proven, and no specific provider failure is asserted as a separate proven finding.

The transient marker is correctly named `org.nspasteboard.TransientType`, but support is a clipboard-manager policy. It does not guarantee that every manager ignores the temporary text.

### 4. Cmd+V while Right Option remains physically down

Setting `e.flags = .maskCommand` for both V events is correct at the event-payload level. The code does not OR the physical Option bit into those payloads. Apple's `CGEvent.h:180-182` defines `CGEventSetFlags` as setting the event's flags. No evidence was found that the physical Option bit must be present in the posted V payload.

This is not a live guarantee for apps that inspect global key state or for downstream event taps that rewrite events. Those cases were not tested. Do not add synthetic Option releases without a demonstrated need; they could interfere with the user's real modifier state.

The source choice deserves a follow-up. `postCommandV` uses `.hidSystemState`. Apple's `CGEventSource.h:31-40` recommends `.combinedSessionState` for programs posting from a login session, and describes HID state for hardware interpreters or device drivers. Using session or private state would follow that guidance more closely. No wrong paste caused by this choice was demonstrated, so this is not a proven finding.

### 5. Audio callback, converter reuse, input changes, startup, and AirPods

The accumulated float buffer is protected by `NSLock` in start, append, and stop. The callback creates its output buffers locally and dispatches meter delivery to the main queue. It does not directly mutate SwiftUI state. One converter is captured per installed tap, correctly retained across chunks. A new converter is created after reopening, so an old converter is not intentionally reused for a new sample rate.

Allocation and a blocking lock occur in the tap callback. Callback quiescence during removal, stale callbacks across sessions, and actual hardware underruns were not demonstrated. They remain hardware and stress-test questions, not proven crashes.

The configuration observer is restricted to this engine and delivered on the main queue. `reopen` removes the tap, stops the engine, keeps the accumulated buffer, and creates a new converter from the current input format. If reopening throws, `onInterrupted` reaches `endFromApp` and processes the samples already captured. That implements the intended continue-or-process path for configuration notifications.

Apple's `AVAudioEngine.h:875-881` states that an I/O hardware channel-count or sample-rate change stops the engine and issues a configuration notification. It also states that connections retain previously set formats and must be reestablished where needed. This implementation has an input tap rather than a custom input connection chain. No separate listener for a same-format change of the default input device is present. Whether the engine delivers every relevant route change, including AirPods connection and profile changes, remains unverified.

M5 covers the missing pre-roll. AirPods profile-switch delay, first-word accuracy, device disconnect, and microphone-busy behavior were not tested.

A separate offline converter check confirms a small unflushed tail. Six chunks of 2,048 frames at 48 kHz produced 4,090 frames at 16 kHz before EOF. An explicit `.endOfStream` flush produced six more frames, for 4,096 total. `AudioRecorder` uses `.noDataNow` between chunks and discards the converter on stop without EOF flush. Apple's `AVAudioConverter.h:94-98` explicitly allows pending data until more input or end-of-stream. The measured six-frame loss is not evidence of a lost word, so it is not elevated to a user-facing finding. Retaining and flushing the converter at stop would make stream completion exact.

### 6. HUD focus and full-screen visibility

The HUD uses a borderless, non-activating `NSPanel`, ignores mouse events, and calls `orderFrontRegardless`, not `makeKeyAndOrderFront`. It does not activate the application. Its hosted view contains display-only content. The separate Settings window deliberately activates the app, which is not HUD behavior.

Apple's `NSWindow.h:51` states that the non-activating panel style does not activate the owning application. The code also uses `.canJoinAllSpaces`, `.fullScreenAuxiliary`, a floating-panel flag, and `.statusBar` level. Apple's `NSWindow.h:120` states that full-screen auxiliary windows can be shown with the full-screen window. These are appropriate settings for the requested overlay.

No HUD focus theft or full-screen failure was demonstrated. A small NSPanel subclass overriding `canBecomeKey` and `canBecomeMain` to false would encode the stronger "never key" invariant explicitly. Actual full-screen, Stage Manager, and multiple-display behavior still require the manual I16 and S4 checks. The screen is selected from the mouse position, as required by S4, rather than from the AX cursor.

### 7. Keychain identity, prompts, and `-T`

The installed Apple `SecTrustedApplication.h:55-57` says: "The path to the application or tool to trust. For application bundles, use the path to the bundle directory." Therefore `-T /Applications/VoiceInput.app` is correct. Replacing it with the executable path is not required.

When the installed app is absent, the script does not add that trusted application. The local `security` help states that the creator is trusted by default. An item created only for `security` does not establish prompt-free access for the future app. Existing-item ACLs were not inspected.

The local `codesign` manual states: "Ad-hoc signing does not use an identity at all, and identifies exactly one instance of code." A rebuilt ad-hoc app can therefore fail the old trusted-code requirement and prompt again. A stable self-signed certificate and bundle identifier are the right direction for stable code identity across builds. They do not remove prompts caused by a locked Keychain, an existing incompatible ACL, first authorization, or a denied access decision.

`Keychain.read` treats every non-success status as nil. Consequently, a denied or unavailable item is indistinguishable from a missing item to `APIKey.current`. No real Keychain access was attempted. M3 is the confirmed import privacy problem.

### 8. Certificate and app-build scripts on macOS 13

All three scripts pass `bash -n`. `App/Info.plist` passes `plutil -lint` and contains the bundle identifier, `LSUIElement`, macOS 13 minimum, and microphone usage description.

The installed `/usr/bin/openssl` is LibreSSL 3.3.6. Its local help supports all the `req` and `pkcs12` options used by the certificate script, including `-x509`, `-newkey`, `-nodes`, `-days`, `-config`, `-name`, and `-passout`. No unsupported OpenSSL-3-only `-legacy` option is used.

The local `security import` help supports `-k`, `-P`, and `-T`. The local `security add-trusted-cert` help supports user-domain trust by default, `-r trustRoot`, `-p codeSign`, and `-k`. The certificate config requests digital-signature usage and code-signing extended usage. No flag incompatibility was demonstrated. Certificate creation, import, trust authorization, and signing were not run, so their full success is not claimed.

The build script packages the binary and plist before signing, uses the same explicit identifier for self-signed and ad-hoc signatures, and verifies with `--strict`. These flags are supported by the installed `codesign` manual. A personal unsandboxed local app does not require Developer ID distribution, notarization, or a hardened-runtime entitlement merely to capture audio with its usage description. No nested helper or framework is packaged here that would require an additional signing order.

The sandbox-specific `SPMFLAGS` must reach the script's environment. Sourcing `/tmp/vi-env.sh` sets a shell variable; invoking the script as a child does not export it automatically. Pass `SPMFLAGS="$SPMFLAGS"` in the command environment or export it first. The script itself does not load this local helper. The packaging script, install path, certificate script, and key-import script were not executed.

## TCC and login-item limits

The active event tap is consistent with the app's Accessibility onboarding, unlike a listen-only design. AX inspection and keyboard posting also require the relevant access. The microphone authorization check runs before real recording, and the plist contains its usage description.

Availability reporting is based on the tap object existing, rather than a complete live permission and secure-input model. `statusLine` does not query Secure Input. Initial tap creation is retried after failure, but permission revocation and recovery were not exercised. Manual T8, T10, and S1 checks remain necessary.

`SMAppService.mainApp.register`, `unregister`, and the SwiftUI controls compile on this macOS 13 SDK. Login-item approval, registration from the installed bundle, and behavior after login were not tested. Compilation does not establish S5.

## Verification performed

Both SwiftPM commands first sourced `/tmp/vi-env.sh` and used the specified flags. The package has no external dependency declarations.

| Check | Result |
| --- | --- |
| `swift build $SPMFLAGS` | Passed on Swift 5.8.1. No app launch. |
| `swift test $SPMFLAGS` | 37 XCTest tests passed, zero failures. |
| Offline modifier probe | Right-specific release detected for both keys while the corresponding left key remains held. Left-first chords do not start dictation. |
| Offline reducer probe | Reset during latch makes Escape return `.none`, confirming M4's reducer half. |
| Offline AVAudioConverter probe | Converter reuse works across chunks. Explicit EOF releases six pending output frames in the tested stream. |
| `bash -n` for the three reviewed scripts | Passed. Scripts not executed. |
| `plutil -lint App/Info.plist` | Passed. |
| Installed SDK headers, CLI help, and `codesign` manual | Read locally. No web lookup. |

The probes are temporary files under `/tmp/vi-macos-platform-probe`. They are not project tests. The Swift build log is `/tmp/vi-macos-review-build.log`; the test log is `/tmp/vi-macos-review-tests.log`. No existing XCTest covers the AppKit insertion transaction or a real audio engine.
