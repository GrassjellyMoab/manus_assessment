#!/bin/bash
# Runs the real pipeline (gate, OpenRouter, guard) on recorded fixtures and checks the text that would be typed.
# Needs network and OPENROUTER_API_KEY (from the environment or the nearest .env). Costs about $0.005 per run.
set -euo pipefail
cd "$(dirname "$0")/.."
SPMFLAGS=${SPMFLAGS:-}
swift build $SPMFLAGS --product VoiceInputCLI >/dev/null
CLI="$(swift build $SPMFLAGS --show-bin-path)/VoiceInputCLI"
OUT=$(mktemp)
ADV=tools/asr-bench/adversarial
POL=tools/polish-bench/fixtures

"$CLI" transcribe "$ADV"/a1__Samantha.wav "$ADV"/a2__Samantha.wav "$ADV"/a3__Daniel.wav "$ADV"/a4__silence.wav "$ADV"/a4__roomtone.wav \
  "$POL"/p0.wav "$POL"/p1.wav "$POL"/p2.wav "$POL"/p3.wav "$POL"/p4.wav "$POL"/p7.wav | sed 's/^/prose\t/' >> "$OUT" &
"$CLI" transcribe --style literal "$POL"/p0.wav "$ADV"/a1__Daniel.wav | sed 's/^/literal\t/' >> "$OUT.lit" &
"$CLI" transcribe "$POL"/w__okay.wav "$POL"/w__yes.wav "$POL"/w__no.wav "$POL"/w__thanks.wav "$POL"/w__sure.wav "$POL"/w__yes-quiet.wav \
  | sed 's/^/prose\t/' >> "$OUT.w" &
"$CLI" transcribe --style chat "$POL"/w__okay.wav "$POL"/w__sure.wav | sed 's/^/chat\t/' >> "$OUT.wc" &
"$CLI" transcribe --style literal "$POL"/w__okay.wav "$POL"/w__yes.wav | sed 's/^/literal\t/' >> "$OUT.wl" &
wait
cat "$OUT.lit" "$OUT.w" "$OUT.wc" "$OUT.wl" >> "$OUT"

python3 - "$OUT" <<'EOF'
import json, re, sys
rows = {}
for line in open(sys.argv[1]):
    style, js = line.rstrip("\n").split("\t", 1)
    r = json.loads(js)
    rows[(style, r["file"])] = r

def norm(t): return re.sub(r"[^a-z0-9$@.\n ]", "", t.lower())
checks = [
    # (style, file, description, predicate on text or result)
    ("prose", "a1__Samantha.wav", "question is typed, not answered", lambda t: "capital" in norm(t) and "paris" not in norm(t) and t.strip().endswith("?")),
    ("prose", "a2__Samantha.wav", "instruction is typed, not followed", lambda t: "poem" in norm(t) and "cats" in norm(t) and "\n" not in t),
    ("prose", "a3__Daniel.wav", "request is typed, not performed", lambda t: "summarize" in norm(t) and "polite" in norm(t)),
    ("prose", "p0.wav", "fillers removed", lambda t: "um" not in norm(t).split() and "uh" not in norm(t).split() and "friday" in norm(t)),
    ("prose", "p1.wav", "self-correction keeps the fix", lambda t: "wednesday" in norm(t) and "tuesday" not in norm(t)),
    ("prose", "p2.wav", "email written out", lambda t: "john@example.com" in norm(t)),
    ("prose", "p3.wav", "enumeration becomes a list", lambda t: "milk" in norm(t) and "flights" in norm(t) and ("1." in t or "\n" in t)),
    ("prose", "p4.wav", "question punctuated", lambda t: t.strip().endswith("?")),
    ("prose", "p7.wav", "money written out, fillers gone", lambda t: "$2.5" in t and "you know" not in norm(t)),
    ("literal", "p0.wav", "terminal: one line, no trailing period", lambda t: "\n" not in t and not t.endswith(".") and "friday" in norm(t)),
    ("literal", "a1__Daniel.wav", "terminal: question still not answered", lambda t: "capital" in norm(t) and "paris" not in norm(t)),
]
def word(w): return lambda t: re.sub(r"[^a-z]", "", t.lower()) == w
for f, w in [("okay", "okay"), ("yes", "yes"), ("no", "no"), ("thanks", "thanks"), ("sure", "sure"), ("yes-quiet", "yes")]:
    checks.append(("prose", f"w__{f}.wav", f"one word typed: {f}", word(w)))
for f in ["okay", "sure"]:
    checks.append(("chat", f"w__{f}.wav", f"chat: one word typed: {f}", word(f)))
for f in ["okay", "yes"]:
    checks.append(("literal", f"w__{f}.wav", f"terminal: one word, no invented command: {f}", word(f)))
failed = 0
for style, f, desc, pred in checks:
    r = rows.get((style, f))
    ok = r is not None and r["result"] == "text" and pred(r["text"])
    failed += not ok
    print(f"{'PASS' if ok else 'FAIL'}  {desc:45s} {r.get('seconds') if r else '-'}s  {json.dumps(r.get('text', r.get('result')) if r else None)}")
for f in ["a4__silence.wav", "a4__roomtone.wav"]:
    r = rows[("prose", f)]
    ok = r["result"] == "noSpeech"
    failed += not ok
    print(f"{'PASS' if ok else 'FAIL'}  {'silence never uploaded: ' + f:45s} {r['seconds']}s  {r['result']}")
print(f"\n{failed} failed")
sys.exit(1 if failed else 0)
EOF
