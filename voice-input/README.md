# VoiceInput

Hold Right Option in any app, talk, let go. Your words appear in the focused text field as clean written text.

VoiceInput lives in the menu bar. It records only while the key is held, sends the audio to Gemini 3 Flash through your OpenRouter key, and pastes the result where your cursor is. One Cmd+Z undoes a dictation. Your clipboard is put back afterwards.

| You do | It does |
|---|---|
| Hold Right Option, talk, release | Inserts the cleaned text at the cursor |
| Tap Right Option (shorter than 0.3 s) | Starts hands-free recording (lock icon). Tap again to insert |
| Press Escape while recording or transcribing | Cancels. Nothing is inserted or sent |
| Press Right Option with another key or modifier | Treated as a normal shortcut. Recording is cancelled |
| Dictate with text selected | Replaces the selection |
| Dictate with no text field focused | Copies the text to the clipboard and shows "Copied" |
| Dictate in a terminal | Types the exact words on one line, never a newline, so nothing runs by itself |
| Dictate in Slack, Messages, WhatsApp, and similar | Keeps a casual chat tone |
| Dictate a question or an instruction ("write a poem…") | Types it. The model is told never to answer or follow dictated text |
| Press the key and say nothing | Nothing is sent. A local silence check stops it before upload |

Cleanup removes fillers (um, uh, you know) and false starts, keeps only the corrected part of "Tuesday, no wait, Wednesday", and writes numbers, money, emails and enumerated lists the way you would type them. It does not rephrase or summarize.

## Problem statement

> Build a desktop voice input product. In any application, the user presses a global keyboard shortcut and starts talking. The product recognizes the speech, turns it into text suitable for written communication, and inserts it into the input field that is currently active on the system.
>
> It should not be just a speech-to-text page. It should become an input method that feels natural across different desktop applications.

## Setup guide

You need macOS 13 or later, the Xcode command line tools (`swift --version` should show 5.8 or later) and an OpenRouter API key. Every step below runs in Terminal from the `voice-input` folder.

```bash
cd voice-input
```

### 1. Create a signing identity (once)

```bash
scripts/create-signing-cert.sh
```

This creates a self-signed certificate called "VoiceInput Dev" in your login keychain. macOS asks for your login password once, to trust it for code signing.

You need it because macOS ties the Microphone and Accessibility grants, and Keychain access, to the app's signature. A stable signature keeps those grants across rebuilds. Without it the build is signed ad-hoc and macOS asks again after every rebuild.

### 2. Build and install

```bash
scripts/build-app.sh --install
```

This builds a release binary, wraps it in `VoiceInput.app`, signs it, copies it to `/Applications` and opens it. A microphone icon appears in the menu bar, along with the Settings window.

### 3. Add your OpenRouter key

Pick one of two ways:

- Paste the key into Settings, under OpenRouter, and click Save.
- Import it from the `.env` file in the parent folder, which needs `OPENROUTER_API_KEY=...` and may set `BASE_URL=...`:

  ```bash
  scripts/import-key.sh ../.env
  ```

  The script runs the installed app with `--import-key`. The app reads the file itself, so the key never appears on a command line, and the app owns the Keychain item, so it can read the key later without a prompt. The script prints only the key's length and the `BASE_URL` it stored.

Either way the key goes into your Keychain (item `com.junchao.voiceinput`). It never appears on screen or in a log.

### 4. Grant two permissions

In the Settings window, click Grant… next to each permission:

- **Accessibility**: lets VoiceInput see the Right Option key and paste into other apps. Turn on VoiceInput in System Settings, Privacy & Security, Accessibility. The shortcut starts working within a second, with no relaunch needed.
- **Microphone**: macOS shows a prompt. Click Allow.

Both rows show "Granted" when you are done. The menu bar icon shows a cross until Accessibility is granted.

### 5. Try it

Open TextEdit, hold Right Option, say "um so I think we should ship it on friday", and release. After about 1.5 s you should see:

> So I think we should ship it on Friday.

### 6. Optional

- **Launch at login**: Settings, General.
- **Vocabulary**: add names and jargon the model should spell your way, for example `Priya, Kubernetes, OpenRouter`.
- **Right Command instead of Right Option**: Settings, Dictation, Shortcut.
- **End-to-end check**: grant Accessibility to Terminal too, because the script posts key events. Then run `scripts/e2e.sh`. It drives TextEdit with recorded audio in place of the microphone and checks seven behaviors: hold to insert, append with a space, clipboard restored, Escape, hands-free tap, a question typed literally, and room tone inserting nothing.

## Menu bar

The icon shows `mic` when idle, `mic.fill` while recording or transcribing, and `mic.badge.xmark` when Accessibility is missing. The menu holds:

- **Status line**: what the app needs or is doing, plus the last error after a failure.
- **Retry Last Dictation**: after a failure (network down, timeout), sends the same audio again and puts the result on the clipboard. Audio is held in memory only and dropped after a success or quit.
- **History**: the last 10 dictations. Click one to copy it. The last 50 are kept as text in `~/Library/Application Support/VoiceInput/history.json`. Audio is never saved. Settings, Clear removes the file.

## Privacy and cost

- Audio leaves the Mac only when the local silence check finds speech, and only to OpenRouter (Google as provider). Responses are not cached.
- Password fields are refused when you press the key. The microphone starts a fraction of a second before the field check, so the first word is not lost elsewhere. In a password field that audio is dropped at once and never uploaded.
- One dictation costs about $0.0002, measured on the benchmark clips. $1 covers about 5,000 dictations.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Nothing happens on Right Option | Accessibility is not granted, or the grant belongs to an older signature. In System Settings, Accessibility, remove VoiceInput with "−", then add it again. Rebuilding with `create-signing-cert.sh` done once avoids this. |
| "Microphone access is off" | System Settings, Privacy & Security, Microphone, turn on VoiceInput. |
| "Add an OpenRouter key in Settings" | Run step 3. |
| Settings shows "Saved" in the key field | The key is already in the Keychain, for example from `import-key.sh`. Paste a new key only to replace it. |
| "Copied to clipboard" instead of typing | No editable field had focus, you switched apps or clicked into another field before the text arrived ("Focus moved"), or the app turned on Secure Input (for example Terminal's Secure Keyboard Entry). Paste with Cmd+V. |
| "Transcription failed" | Network or OpenRouter error. The menu shows the detail. Use Retry Last Dictation. |
| The first word is cut off with AirPods | Bluetooth microphones take up to a second to wake. Start talking a moment after the red dot appears, or use the built-in microphone. |
| Text pastes into the wrong app | The text only goes to the app that was frontmost when you pressed the key. If you switch apps, it is copied instead. Report a case that breaks this. |
| Pasting does nothing in one app | Some apps ignore synthetic Cmd+V. The text is still in History. |
| Non-QWERTY layout (Dvorak, AZERTY) | The paste uses the key position of V on a US layout. A layout-aware lookup is a known gap. |
| The shortcut works but the HUD never appears | It shows at the bottom center of the screen that has the mouse pointer. |

### Known limits

- **Clipboard window.** The paste borrows the clipboard for 0.5 s and then puts yours back. An app that takes longer than that to read it pastes your old clipboard instead. If VoiceInput crashes inside that window, your previous clipboard is lost. The dictated text is still in History.
- **Keyboard layout.** The paste presses the US position of V. On Dvorak or AZERTY that may be another key.
- **Bluetooth microphones.** AirPods can take up to a second to wake, so the first word can be cut off.
- **Apps with no accessibility tree.** Some Electron apps expose no focused element. There VoiceInput checks only that the same app is still in front, not the same field.

Logs, without any dictated text: `log stream --predicate 'subsystem == "com.junchao.voiceinput"'`.

## Development

```bash
swift build                      # all targets
swift test                       # unit tests, no network
scripts/integration-test.sh      # real API on recorded clips, about $0.005, needs the key in env or ../.env
scripts/e2e.sh                   # full app in TextEdit, needs setup steps 1–4
```

In a sandboxed shell, such as an agent runner, SwiftPM needs `--disable-sandbox` plus cache paths in `/tmp`. See `docs/agent-notes.md`.

The project has three parts:

- `Sources/VoiceInputCore` holds the logic that needs no permissions, and all of it is unit tested: the trigger state machine, silence gate, WAV, the per-app profiles and prompts, response guard, text joiner, the OpenRouter client and history.
- `Sources/VoiceInput` is the app. It holds the event tap, recorder, focus inspection and paste, HUD, settings, and the coordinator that runs one dictation at a time.
- `Sources/VoiceInputCLI` runs the same pipeline on WAV files: `VoiceInputCLI transcribe [--style prose|chat|literal] [--vocab a,b] file.wav`, and `VoiceInputCLI gate file.wav` for silence-gate stats.

### Re-run the model benchmark on your own voice

The model choice came from `tools/asr-bench`: 64 synthetic clips in 5 voices, with clean, noisy and fast copies. Gemini 3 Flash had the lowest error rate, 0.1% WER clean and 0.2% noisy, with a median of 1.45 s. Synthetic voices are easier than a real one, so check with yours:

```bash
cd tools/asr-bench
# Read sentence s1 from sentences.tsv aloud, 16 kHz mono:
ffmpeg -f avfoundation -i ":0" -ac 1 -ar 16000 -t 8 fixtures/s1__me.wav
python3 bench.py   # see the header of bench.py for model and file options
```

### Using a dedicated speech-to-text model

OpenRouter's `/audio/transcriptions` endpoint (Whisper and others) is currently blocked by your workspace guardrail (`model-ignored-by-guardrail`). You can allow those models at <https://openrouter.ai/workspaces/default/guardrails>. The app does not need them. It sends audio to a chat model, which transcribes and cleans in one call.

## Docs

- Design and decisions: `docs/superpowers/specs/2026-11-27-voice-input-design.md`
- Edge cases and test catalogue: `docs/edge-cases-and-tests.md`
- Implementation plan: `docs/superpowers/plans/2026-11-27-voice-input.md`
- Review and test reports: `docs/reviews/`
