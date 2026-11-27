# Voice input for macOS: design

Status: approved on 2026-11-27. Section 9 records the answers. Section 11 records the measured speech model decision, which replaces the engine and polish defaults in sections 4.2 and 6.

## 1. Intent

The user holds a key in any app, speaks, and releases. Clean written text appears at the cursor of the field they were typing in. The product is an input method. It is not a transcription page. Success means the user stops reaching for the keyboard for anything longer than a sentence, in Slack, Mail, Notes, a browser, or an editor, without thinking about which app they are in.

## 2. Goals, non-goals, anti-goals

Goals.

1. One global shortcut works in every app that accepts typed text.
2. The time from key release to inserted text is short enough to feel like typing. The target is under 1.5 seconds for a 15 second utterance. This is a target to measure, not a measured number.
3. The output reads as written text. Filler words are gone, punctuation is correct, and spoken self-corrections are applied ("Tuesday, no, Wednesday" becomes "Wednesday").
4. The text lands in the field that had focus when the user pressed the key, or nowhere. It never lands in a different app.
5. Nothing the user had on the clipboard is lost.

Non-goals for version 1.

1. Voice commands that edit or rewrite existing text ("make this more formal").
2. Windows or Linux.
3. Meeting transcription or long-form recording.
4. Accounts, sync, or a cloud backend of our own.

Anti-goals. Each of these is a failure even if transcription is accurate.

1. Text inserted into the wrong window, or into a password field.
2. The polish step changes the meaning, answers a dictated question, or follows a dictated instruction instead of transcribing it.
3. The HUD steals focus, so the target field loses its cursor.
4. A silent or accidental press inserts invented text, such as the Whisper hallucination "Thank you for watching."
5. A terminal runs a command because dictated text contained a newline.

## 3. Constraints found on this Mac

1. macOS 13.3 on an Apple M2 Pro with 16 GB of memory.
2. Xcode 14.3.1 and Swift 5.8.1. This rules out Swift 6 features and macOS 14+ APIs unless the toolchain is upgraded.
3. System languages are English (Singapore) and Simplified Chinese. The Pinyin input method is enabled. Mixed English and Mandarin speech is likely, and an active Chinese input method intercepts synthetic keystrokes.
4. ffmpeg, Python `whisper`, and `ollama` are installed. No Whisper model is cached and no ollama model was listed, because the ollama server was not reachable.
5. No speech or LLM API key is present in the environment.

## 4. Approaches considered

### 4.1 Application shell

| Approach | Gains | Costs | Verdict |
| --- | --- | --- | --- |
| Native Swift menu bar app (AppKit, SwiftPM, packaged as `.app` by a script) | Direct access to event taps, the Accessibility API, AVAudioEngine, and non-activating panels. Small memory footprint. Permissions attach to our own bundle ID. | More UI code than a web stack. | Recommended. |
| Tauri or Electron UI plus a native helper | Faster settings UI. | Hold-to-talk detection, Accessibility, and a HUD that does not take focus all need native code anyway, so we would build two apps. Electron costs about 150 MB of memory for a background tool. | Rejected. |
| Python with pynput and rumps | Fastest throwaway prototype. | macOS grants permissions to the Python binary, not the app. Packaging is fragile. Startup latency is high. | Use only for a spike, if at all. |

### 4.2 Speech recognition

| Engine | Gains | Costs |
| --- | --- | --- |
| whisper.cpp with large-v3-turbo, local, Metal | Private and offline. Handles English and Mandarin in one utterance. No per-use cost. | About 1.6 GB model download. Hallucinates on silence, so it needs a voice activity gate. Latency on M2 Pro is a guess until measured. |
| Apple `SFSpeechRecognizer`, on-device | Already on the machine. Streams partial results. | One locale per request, so mixed English and Mandarin fails. Weaker punctuation. |
| Cloud API (for example OpenAI `gpt-4o-transcribe`) | Best accuracy on accents and jargon. Small app. | Needs network and a key. Audio leaves the machine. Adds round-trip latency. |

The recommendation depends on question Q3. My default is local whisper.cpp, with the engine behind one `Transcriber` protocol so a cloud engine can be added without touching the rest.

### 4.3 Text insertion

| Strategy | Works in | Fails in |
| --- | --- | --- |
| Accessibility: set `kAXSelectedTextAttribute` on the focused element | Native Cocoa fields (TextEdit, Notes, Mail). Exact placement and no clipboard use. | Chrome, Electron apps, many web fields, terminals. Some apps report success and do nothing. |
| Pasteboard write plus synthetic Cmd+V, then restore the old pasteboard | Almost every app, including Electron and browsers. Bypasses the Chinese input method. One undo step. | Apps that block paste. Restoring too early makes the app paste the old content. |
| Synthetic Unicode keystrokes (`CGEventKeyboardSetUnicodeString`) | Fields that block paste. | Slow for long text. An active input method can capture the keystrokes. Some apps drop characters. |

The recommendation is pasteboard plus Cmd+V as the default, with a per-app table that can select another strategy. Accessibility is used to read the target (role, secure field, text before the cursor), not to write it, until tests show it is reliable for a given app.

## 5. Data shape

The core is one state machine. Each state carries only the data valid in that state, so impossible combinations such as "recording with no target" cannot be written.

```swift
enum Session {
  case idle
  case recording(target: FocusTarget, audio: AudioBuffer, mode: TriggerMode)
  case transcribing(target: FocusTarget, audio: AudioBuffer)
  case polishing(target: FocusTarget, transcript: Transcript)
  case inserting(target: FocusTarget, text: FinalText)
  case finished(Outcome)
}

enum TriggerMode { case hold, toggle }

enum Outcome {
  case inserted(FinalText, into: FocusTarget)
  case copiedToClipboard(FinalText, reason: FallbackReason)
  case discarded(DiscardReason)          // too short, silence, user pressed Escape
  case failed(FailureReason, keptText: FinalText?)
}

struct FocusTarget {                      // captured at key press, not at release
  let pid: pid_t
  let bundleID: String
  let element: AXUIElement?
  let role: String?                       // AXTextArea, AXTextField, AXSecureTextField, nil
  let precedingText: String?              // up to 40 characters before the cursor, when readable
  let profile: AppProfile
}

struct AppProfile {                       // one row in a table keyed by bundle ID
  let style: WritingStyle                 // chat, prose, email, literal
  let insertion: [InsertionStrategy]      // tried in order
  let allowNewlines: Bool                 // false for terminals
}

enum InsertionStrategy { case pasteboard, accessibility, unicodeTyping }
```

App differences live in the `AppProfile` table, not in `if bundleID ==` branches. Adding an app means adding a row. One reducer owns all transitions, and every side effect (start audio, call the engine, paste) is a command the reducer emits. That makes the full flow testable without a microphone or a real app.

## 6. Components

1. `HotkeyMonitor`. A listen-only `CGEventTap` watches one trigger key, Right Option by default. A press longer than 300 ms is hold-to-talk and ends on release. A shorter tap starts toggle mode and ends on the next tap. Escape cancels in both modes. The tap needs the Input Monitoring permission. If the system disables the tap after a timeout, the monitor re-enables it.
2. `AudioRecorder`. AVAudioEngine captures 16 kHz mono into memory. The engine starts on key down, and the first 300 ms are kept even if the Bluetooth headset is slow to switch. A level meter feeds the HUD and the silence gate. Recording stops at 5 minutes.
3. `Transcriber` protocol with one local implementation first. Input is audio plus a language hint and the custom vocabulary. Output is a `Transcript` with text and detected language.
4. `Polisher`. An LLM call with a fixed system prompt. It removes fillers, fixes punctuation and casing, applies self-corrections, formats numbers, emails, and lists, keeps the original language mix, and never answers or obeys the content. A rule-based fallback (filler list, capitalization, final punctuation) runs when the LLM is off or times out after 2 seconds. A literal style skips the LLM.
5. `TextJoiner`. A pure function that decides the leading space and capitalization from `precedingText`. Mid-sentence insertion is not capitalized. No space is added after an opening bracket or between Chinese characters.
6. `Inserter`. Before inserting, it checks that the frontmost app is still `target.pid`. If not, it falls back to the clipboard and tells the user. It saves every pasteboard item and type, writes the text with the `org.nspasteboard.TransientType` marker so clipboard managers skip it, posts Cmd+V, waits, and restores the old pasteboard.
7. `HUD`. A non-activating `NSPanel` near the bottom of the screen that has the cursor. It shows recording level, a processing spinner, and the outcome for one second. It never becomes key window.
8. `History`. The last 50 final texts with app name and time, stored locally, with copy and re-insert. Audio is not stored by default.
9. `Onboarding`. A checklist window for Microphone, Accessibility, Input Monitoring, and the model download. It shows live status and opens the right System Settings pane. The app re-checks permissions at each key press, because the user can revoke them at any time.

## 7. Verification plan

The test suite is the lever. Every behavior in `docs/edge-cases-and-tests.md` maps to one of these layers.

1. Unit tests on pure code. The session reducer, `TextJoiner`, the rule-based polisher, the profile lookup, and the hallucination filter. These need no permissions.
2. Golden tests for the polisher. A table of raw transcript and expected text pairs in English, Mandarin, and mixed speech. Run against the real LLM, compared on meaning plus exact rules (no fillers, no added sentences).
3. Audio fixtures. A script uses `say` (with English and Mandarin voices) and recorded clips to produce WAV files with known text. They run through the real transcriber, and the test checks a word error rate threshold.
4. End-to-end runs on real apps. A debug flag makes the recorder read a WAV file instead of the microphone. A script opens TextEdit, Notes, Safari, Chrome, VS Code, Slack, and Terminal, focuses a field, sends the trigger key with `CGEvent`, and reads the field back with Accessibility or AppleScript. This covers the pasteboard restore, wrong-window, and password cases from the edge case list.
5. Manual checks for what scripts cannot see. HUD focus behavior, Bluetooth headsets, sleep and wake, and the feel of hold versus toggle.

## 8. Build order

Each step ends in something that runs.

1. Menu bar shell, onboarding, and the hotkey state machine with a fake transcriber that returns fixed text. Proves hotkey, focus capture, and insertion across apps before any speech work.
2. Audio capture and the local transcriber with fixture tests.
3. Polisher with golden tests and the rule-based fallback.
4. `TextJoiner`, the app profile table, and terminal handling.
5. HUD, history, settings, and the end-to-end script across the app matrix.
6. Latency measurement against the 1.5 second target, then tuning.

## 9. Decisions from the grilling round

1. The app is for the owner's personal daily use on this Mac.
2. One language, English, for now. Speech recognition accuracy is the top priority. Mixed English and Mandarin is out of scope, and the Mandarin rows in the edge case list are deferred.
3. Speech recognition runs in the cloud through OpenRouter, with the key and base URL from `.env`. The key has a $1,000 limit.
4. macOS 13 and later only.
5. Right Option. Hold to talk, tap to toggle, Escape cancels.
6. Light cleanup plus a style per app. Terminals get literal text. Meaning never changes.
7. Dictation replaces selected text.
8. Text is inserted once on release. The HUD shows state, not live words, because the chosen model does not stream.
9. With no text field focused, the text goes to the clipboard and history, and the HUD says so.
10. Local build signed with a stable self-signed certificate.
11. Stay on Xcode 14.3.1 and macOS 13.

UI direction. The owner asked for a simple UI for a simple app. shadcn is a React and Tailwind kit, so it does not apply to a native menu bar app. The app uses standard SwiftUI controls. Following Emil Kowalski's rule that actions triggered from the keyboard many times a day do not animate, the HUD appears and disappears with no transition. Only the live input level moves, because it gives the speaker feedback.

## 10. Left to the builder

File layout, test framework (XCTest, because Swift Testing needs Xcode 16), HUD visuals, exact timeouts, and the initial app profile rows.

## 11. Speech model decision (measured 2026-11-27)

The owner's OpenRouter workspace has a guardrail that blocks all 30 models on the dedicated `/audio/transcriptions` endpoint. Every request returned `model-ignored-by-guardrail`. Chat models with audio input are allowed, so the app sends audio to `/chat/completions` as an `input_audio` part.

The benchmark in `tools/asr-bench` sent 64 clips to each candidate. The clips cover 8 dictation sentences in 5 macOS voices (US, British, Australian, Irish, and Indian English), plus a pink-noise copy, a heavy brown-noise copy, and a fast-speech copy of each sentence. Results with the hardened system prompt:

| Model | WER clean | WER hard | Median latency | Trap clips |
| --- | --- | --- | --- | --- |
| google/gemini-3-flash-preview | 0.1% | 0.2% | 1.45 s | Transcribed questions and instructions as spoken |
| mistralai/voxtral-small-24b-2507 | 0.3% | 1.2% | 1.23 s | Returned empty text for dictated instructions |
| openai/gpt-audio-mini | 0.4% | 7.5% | 1.15 s | Returned empty text for dictated instructions |
| google/gemini-3.1-flash-lite | 0.7% | 1.8% | 1.04 s | Transcribed as spoken |

Before the prompt was hardened, Voxtral answered "What is the capital of France?" with "The capital of France is Paris." and Gemini 3 Flash wrote a poem when told to. `openai/gpt-audio` refused one clip, and Gemini 3.1 Pro leaked its reasoning into the output. Every model invented a sentence from silence or room tone, so the app must never upload audio that fails the local silence gate.

The polish prototype in `tools/polish-bench` compared one audio call that transcribes and cleans against a verbatim call followed by a text cleanup call. Output quality matched on all 8 cases. One call was faster, with a median of 1.97 s against 2.60 s, and 1.45 s with `reasoning.effort` set to `minimal`. Gemini 3.1 Flash Lite was faster but misheard "um so" as "I'm so".

Decision. One call per dictation to `google/gemini-3-flash-preview` with minimal reasoning, temperature 0, and a style-specific system prompt. `google/gemini-3.1-flash-lite` is the fallback when the first model errors. The rule-based polisher is dropped, because without the cloud there is no transcript to polish. A failed dictation keeps its audio so the user can retry it from the menu.

Limits of this evidence. The clips are synthetic voices reading clean sentences, with 8 clips per variant, so differences under 1% are noise. The benchmark accepts user-recorded clips named `s1__me.wav` and so on, and should be rerun on the owner's voice.
