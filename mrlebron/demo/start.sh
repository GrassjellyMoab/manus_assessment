#!/usr/bin/env bash
# Opens MrLebron with an isolated demo home. Run demo/reset.sh first for a clean start.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
[ -d "$HERE/project" ] || "$HERE/reset.sh"
export MRLEBRON_HOME="$HERE/home"
export MRLEBRON_AUTODEMO=1   # open straight into /demo-workflow; unset it to get a bare prompt
exec node "$HERE/../bin/mrlebron.js" "$@"
