# Working notes (agent continuity)

## External facts (sources)
- OpenRouter STT endpoint: POST {BASE_URL}/audio/transcriptions, JSON {model, input_audio:{data(base64), format}, language, prompt, keyterms, temperature}. Source: https://openrouter.ai/docs/guides/overview/multimodal/stt
- STT model list: GET https://openrouter.ai/api/v1/models?output_modalities=transcription (30 models, 2026-11-27).
- User's OpenRouter workspace guardrail blocks ALL 30 STT models (error reason "model-ignored-by-guardrail", configure at https://openrouter.ai/workspaces/default/guardrails). Chat models allowed.
- Audio via chat: POST {BASE_URL}/chat/completions with content part {"type":"input_audio","input_audio":{"data":b64,"format":"wav"}}. Works for google/gemini-3-flash-preview, gemini-3.1-flash-lite, gemini-3.5-flash, gemini-2.5-flash, openai/gpt-audio(-mini), mistralai/voxtral-small-24b-2507.
- `reasoning: {"effort":"minimal"}` accepted by gemini-3-flash-preview; median latency 1.45 s one-call transcribe+clean.
- .env at /Users/junchao/Desktop/manus-assessment/.env : OPENROUTER_API_KEY, BASE_URL=https://openrouter.ai/api/v1 (no trailing newline issue irrelevant).
- Machine: macOS 13.3, Xcode 14.3.1, Swift 5.8.1 (no if-expressions, no macros), M2 Pro 16GB, langs en-SG + zh-Hans, Pinyin IME enabled.

## Benchmark results (tools/asr-bench, hardened prompt)
gemini-3-flash-preview WER 0.1% clean / 0.2% hard, 1.45s, passes traps; voxtral & gpt-audio-mini blank dictated instructions; gemini-3.1-flash-lite 0.7/1.8%, misheard "um so" -> "I'm so". All models hallucinate on silence -> local gate mandatory.

## User answers
personal use; English only, accuracy first; cloud ASR via OpenRouter ($1000 key limit); macOS only; Right Option hold/tap; light cleanup + per-app style, literal terminals; replace selection; insert on release; clipboard fallback; local self-signed build; stay on toolchain. UI: simple; shadcn N/A (native) ; Emil: no animation for keyboard-triggered HUD. Use swarm/agents for testing + review. Final: show setup guide; user will later ask me to set it up locally.

## Build state
All units built. See docs/superpowers/plans/2026-11-27-voice-input.md for status. Only local setup remains, and it waits for the user to ask.

## 2026-11-27 app review fixes
- M1/F1: `FocusSnapshot.element` keeps the focused AXUIElement. `Inserter.decide` re-queries and copies with "Focus moved" when `CFEqual` fails. No AX element means only the pid check runs.
- M2/F3: `Inserter.pending` serializes restores. A second paste inside 0.5 s reuses the original snapshot if our changeCount still holds. A crash in the window still loses the clipboard. This limit is documented.
- M3: `VoiceInput --import-key <env>` (main.swift) replaces `security -w`. It stores BASE_URL in the UserDefaults key `baseURL`.
- M4/F2: a shortcut change calls cancelEverything(). Escape while recording resets the machine and cancels.
- M5: the recorder starts before the AX focus query. There is still no pre-roll buffer. This is an open privacy decision.
- F5: a missing key at transcribe keeps the samples for Retry. F6: deliver passes `literal:`. F9: `Preferences.baseURL`.
- Verified: build has no warnings, 96/96 tests, integration 13/13, build-app.sh signs ad-hoc, 3 s smoke launch, and the --import-key error paths exit 1/1/2.

## 2026-11-27 field fix: one-word dictations
- Real built-in mic: 48 kHz mono, speech p90 -36 to -31 dBFS, floor about -50. Synthetic fixtures sit near -13, about 20 dB louder. One-word takes measured 0.20 to 0.38 s voiced, and a silent take 0.00.
- minVoicedSeconds is now 0.15. Regression test: testOneQuietWordIsSpeech, using w1__yes at -20 dB with a noise floor.
- Prompt: the model dropped "okay" and "sure" as no speech, and in literal mode turned "okay" into `ls -la | grep config`. The preamble now keeps single-word dictations and forbids unspoken words. The literal rules forbid invented commands. integration-test.sh has 23 checks, with 0 failed over 3 runs.
- Coordinator logs gate stats per take (numbers only). The debugSaveAudio flag exists but is off. The reviewer denied turning it on without the user's consent.
