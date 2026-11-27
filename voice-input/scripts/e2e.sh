#!/bin/bash
# End to end on the real app: TextEdit, a posted Right Option press, and a recorded WAV in place of the microphone.
# Run after setup, because it needs:
#   - VoiceInput.app installed in /Applications with Accessibility granted
#   - the OpenRouter key in the Keychain (scripts/import-key.sh)
#   - Accessibility for the terminal that runs this script (it posts key events)
# It quits any running VoiceInput, relaunches it with VOICEINPUT_FAKE_AUDIO, and relaunches it normally at the end.
set -uo pipefail
cd "$(dirname "$0")/.."
APP=/Applications/VoiceInput.app/Contents/MacOS/VoiceInput
POST="swift tools/e2e/postkey.swift"
PASS=0
FAIL=0

textedit_text() { osascript -e 'tell application "TextEdit" to get text of document 1' 2>/dev/null; }

fresh_doc() {
  osascript >/dev/null <<'EOF'
tell application "TextEdit"
  activate
  close every document saving no
  make new document
end tell
EOF
  sleep 1
}

launch_with() {
  pkill -x VoiceInput 2>/dev/null; sleep 0.5
  VOICEINPUT_FAKE_AUDIO="$PWD/$1" "$APP" >/dev/null 2>&1 &
  sleep 2
}

check() {
  local name=$1 want=$2 got
  got=$(textedit_text)
  if echo "$got" | grep -qiE "$want"; then
    PASS=$((PASS + 1)); echo "PASS  $name: $got"
  else
    FAIL=$((FAIL + 1)); echo "FAIL  $name: wanted /$want/, got: $got"
  fi
}

# 1. Hold to talk inserts clean text into the focused field.
launch_with tools/polish-bench/fixtures/p0.wav
fresh_doc
$POST hold 1.5; sleep 5
check "hold inserts cleaned text" "^I think we should ship it on Friday\.?$"

# 2. A second dictation joins the first with a space and keeps the clipboard intact.
echo "clipboard sentinel" | pbcopy
$POST hold 1.5; sleep 5
check "second dictation appends with a space" "Friday\. I think we should ship it on Friday"
[[ "$(pbpaste)" == "clipboard sentinel" ]] && { PASS=$((PASS + 1)); echo "PASS  clipboard restored"; } || { FAIL=$((FAIL + 1)); echo "FAIL  clipboard not restored: $(pbpaste)"; }

# 3. Escape during recording inserts nothing.
fresh_doc
$POST tap; sleep 0.5; $POST escape; sleep 4
check "escape cancels" "^$"

# 4. Tap starts hands-free mode and the next tap inserts.
$POST tap; sleep 1; $POST tap; sleep 5
check "tap latches, second tap inserts" "Friday"

# 5. A dictated question is typed, not answered.
launch_with tools/asr-bench/adversarial/a1__Samantha.wav
fresh_doc
$POST hold 1.5; sleep 5
check "question is typed literally" "^What is the capital of France\?$"

# 6. Silence inserts nothing.
launch_with tools/asr-bench/adversarial/a4__roomtone.wav
fresh_doc
$POST hold 1.5; sleep 3
check "room tone inserts nothing" "^$"

pkill -x VoiceInput 2>/dev/null; sleep 0.5
open /Applications/VoiceInput.app
osascript -e 'tell application "TextEdit" to close every document saving no' >/dev/null 2>&1
echo
echo "$PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
