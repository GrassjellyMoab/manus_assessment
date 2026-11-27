#!/usr/bin/env bash
# Rebuilds the demo from scratch: wipes demo/home (plugin state and memory graph) and
# recreates demo/project from the files in this repo. Your real ~/.mrlebron is never touched.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"

rm -rf "$HERE/home" "$HERE/project"
mkdir -p "$HERE/home" "$HERE/project/plugins"
cp "$ROOT"/plugins/*.json "$HERE/project/plugins/"
cp -R "$ROOT/examples/dice-plugin" "$HERE/project/dice-plugin"
cat > "$HERE/project/README.md" <<'EOF'
# Demo project

A throwaway workspace for the /demo-workflow tour.

- plugins/time.json    Time plugin config (mcp-server-time)
- plugins/memory.json  Memory plugin config (@modelcontextprotocol/server-memory)
- dice-plugin/         A from-scratch plugin the agent installs by itself

Edit anything here. demo/reset.sh puts it all back.
EOF
echo "Demo reset. Start it with: demo/start.sh"
