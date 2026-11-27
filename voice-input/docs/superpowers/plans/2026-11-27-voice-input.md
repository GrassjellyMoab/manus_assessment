# VoiceInput implementation plan

The spec is `docs/superpowers/specs/2026-11-27-voice-input-design.md`, which is approved. Each unit ends in a state that can be checked. The status column records what was actually observed.

| # | Unit | Done when | Status |
|---|---|---|---|
| 1 | Model benchmark (`tools/asr-bench`, `tools/polish-bench`) | WER, latency and trap results recorded in the spec, section 11 | Done. Gemini 3 Flash: 0.1% / 0.2% WER, 1.45 s median |
| 2 | Core logic (`VoiceInputCore`) | `swift build` is clean | Done, no warnings |
| 3 | CLI (`VoiceInputCLI gate`, `transcribe`) | Gate is run on all 80 fixtures | Done. 78 speech pass, silence and room tone are rejected |
| 4 | Gate tuning | Every speech clip passes and every non-speech clip fails | Done. The percentile verdict was replaced after review by total voiced time: speech at 0.15 s or more (lowered from 0.4 s after real one-word takes measured 0.20 to 0.38 s), too short below that, silence at zero |
| 5 | Unit tests (`CoreTests.swift`, `AdversarialTests.swift`) | `swift test` is green | Done, 96 of 96 |
| 6 | Integration test against the real API (`scripts/integration-test.sh`) | Traps typed literally, cleanup rules hold, silence never uploaded | Done, 13 of 13 |
| 7 | App target (event tap, recorder, focus, paste, HUD, settings, coordinator) | Builds clean, launches without crashing | Done, smoke launch of 3 s |
| 8 | Bundle, signing, key import, e2e scripts | `build-app.sh` produces a signed `.app`, scripts pass `bash -n` | Done. E2E needs permissions, so it runs during setup |
| 9 | Independent review and adversarial testing (3 agents) | Findings proven or dismissed, and proven ones fixed | Done. The 16 failing adversarial tests were fixed in core. App fixes: same-field check, serialized clipboard restore, Escape and shortcut change cancel cleanly, a missing key keeps the audio for Retry, literal joiner in terminals, recorder starts before the focus query, `BASE_URL` honored, key import without argv. Reports in `docs/reviews/` |
| 10 | Setup guide (`README.md`) | A user can go from clone to first dictation | Done |
| 11 | Local setup on the user's Mac | `scripts/e2e.sh` passes | Steps 1 to 4 done. Signed with "VoiceInput Dev", key in Keychain, permissions granted, event tap enabled. `e2e.sh` not run, because Terminal has no Accessibility grant |

## Verification commands

```bash
swift test
scripts/integration-test.sh
scripts/build-app.sh
scripts/e2e.sh          # after setup
```
