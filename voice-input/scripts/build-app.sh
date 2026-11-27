#!/bin/bash
# Builds build/VoiceInput.app. Signs with the "VoiceInput Dev" identity when it exists, so macOS keeps the
# Accessibility, Microphone, and Keychain grants across rebuilds. Falls back to ad-hoc signing, which
# works but makes macOS ask again after every rebuild.
#   scripts/build-app.sh            build only
#   scripts/build-app.sh --install  also copy to /Applications and relaunch
set -euo pipefail
cd "$(dirname "$0")/.."
SPMFLAGS=${SPMFLAGS:-}
IDENTITY=${VOICEINPUT_SIGN_IDENTITY:-"VoiceInput Dev"}

swift build $SPMFLAGS -c release --product VoiceInput
BIN="$(swift build $SPMFLAGS -c release --show-bin-path)/VoiceInput"

APP=build/VoiceInput.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/VoiceInput"
cp App/Info.plist "$APP/Contents/Info.plist"
plutil -lint "$APP/Contents/Info.plist" >/dev/null

if security find-identity -v -p codesigning | grep -q "\"$IDENTITY\""; then
  codesign --force --sign "$IDENTITY" --identifier com.junchao.voiceinput "$APP"
  echo "Signed with \"$IDENTITY\""
else
  codesign --force --sign - --identifier com.junchao.voiceinput "$APP"
  echo "Signed ad-hoc. Run scripts/create-signing-cert.sh once so permissions survive rebuilds."
fi
codesign --verify --strict "$APP"
echo "Built $PWD/$APP"

if [[ "${1:-}" == "--install" ]]; then
  pkill -x VoiceInput 2>/dev/null || true
  sleep 0.5
  rm -rf /Applications/VoiceInput.app
  cp -R "$APP" /Applications/VoiceInput.app
  open /Applications/VoiceInput.app
  echo "Installed /Applications/VoiceInput.app"
fi
