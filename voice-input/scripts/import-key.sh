#!/bin/bash
# Copies OPENROUTER_API_KEY and BASE_URL from a .env file into the installed app. The key is never printed
# and never passed on a command line. The app binary reads the file and owns the Keychain item.
#   scripts/import-key.sh [path/to/.env]     default: the .env next to the voice-input folder
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=${1:-../.env}
[[ -f "$ENV_FILE" ]] || { echo "No .env at $ENV_FILE"; exit 1; }

BIN=/Applications/VoiceInput.app/Contents/MacOS/VoiceInput
[[ -x "$BIN" ]] || { echo "Install the app first: scripts/build-app.sh --install"; exit 1; }
"$BIN" --import-key "$(cd "$(dirname "$ENV_FILE")" && pwd)/$(basename "$ENV_FILE")"
