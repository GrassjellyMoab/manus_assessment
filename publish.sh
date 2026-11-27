#!/usr/bin/env bash
# Copies the assessment projects into a clean checkout and commits them.
#   ./publish.sh          export and commit only
#   PUSH=1 ./publish.sh   also push to origin main
# Safe to rerun. Each project's own .gitignore applies. Nested .git folders are not copied.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="${OUT:-/tmp/manus_assessment}"
REMOTE="${REMOTE:-https://github.com/GrassjellyMoab/manus_assessment.git}"
PROJECTS=(chrome-agent leaveby mrlebron p2p-chat squeak-circuit terminal-mcp voice-input)

mkdir -p "$OUT"
[ -d "$OUT/.git" ] || git -C "$OUT" init -q -b main
git -C "$OUT" remote get-url origin >/dev/null 2>&1 || git -C "$OUT" remote add origin "$REMOTE"

for p in "${PROJECTS[@]}"; do
	rsync -a --delete \
		--exclude .git --exclude node_modules --exclude .build --exclude .pw-browsers \
		--exclude .cft --exclude .npm-cache --exclude .electron-cache --exclude .DS_Store \
		"$ROOT/$p/" "$OUT/$p/"
done
cp "$ROOT/README.md" "$ROOT/.gitignore" "$ROOT/.env.example" "$ROOT/publish.sh" "$OUT/"

cd "$OUT"
git add -A

# Refuse to commit any key or token value from the local .env.
if [ -f "$ROOT/.env" ]; then
	while IFS='=' read -r key value; do
		case "$key" in *KEY*|*TOKEN*|*SECRET*) ;; *) continue ;; esac
		[ -n "$value" ] || continue
		if git grep --cached -qF -- "$value"; then
			echo "Refusing to commit: the value of $key appears in staged files." >&2
			git grep --cached -lF -- "$value" >&2
			exit 1
		fi
	done < "$ROOT/.env"
fi

if git diff --cached --quiet; then
	echo "No changes to commit."
else
	git commit -q -m "${MESSAGE:-Publish assessment projects}" -m "Co-authored-by: Manus <dev-agent@manus.ai>"
	git log --oneline -1
fi

[ "${PUSH:-0}" = 1 ] && git push -u origin main
exit 0
