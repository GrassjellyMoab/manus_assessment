#!/usr/bin/env bash
# MrLebron demo: empty roster -> install two third-party MCP servers -> inspect -> configure -> run -> ask.
# Uses a throwaway home so it is repeatable. Set DEMO_HOME to keep state somewhere else.
set -euo pipefail
cd "$(dirname "$0")"
export MRLEBRON_HOME="${DEMO_HOME:-$(mktemp -d /tmp/mrlebron-demo.XXXX)}"
M="node bin/mrlebron.js"
step() { printf '\n\033[1m$ %s\033[0m\n' "$*"; "$@"; }
mr() { printf '\n\033[1m$ mrlebron %s\033[0m\n' "$*"; $M "$@"; }

echo "MRLEBRON_HOME=$MRLEBRON_HOME"
mr list
mr install plugins/time.json --yes
mr install plugins/memory.json --yes
mr list
mr inspect time
mr inspect memory | head -30
mr config time
mr enable time
mr enable memory
mr run time get_current_time
mr run time convert_time source_timezone=Asia/Singapore time=09:00 target_timezone=America/New_York
mr run memory create_entities --json '{"entities":[{"name":"MrLebron demo","entityType":"project","observations":["remembered across separate processes"]}]}'
echo; echo "--- new process, same graph file:"
mr run memory search_nodes query=demo
echo; echo "--- graph file on disk:"; cat "$MRLEBRON_HOME/data/memory-demo.jsonl"
if [ "${WITH_MODEL:-1}" = "1" ]; then
  mr ask "What time is it in Tokyo right now, and what is 09:00 Singapore time in New York? Then store in memory an entity named User with the observation 'favourite city is Tokyo'." --yes
  echo; echo "--- later session, fresh process:"
  mr ask "Call read_graph on memory with no arguments and tell me my favourite city." --yes
fi
