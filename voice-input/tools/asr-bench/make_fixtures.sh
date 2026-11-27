#!/bin/bash
# Builds 16 kHz mono WAV clips from sentences.tsv using macOS voices, plus a noisy copy of each clip for one voice.
set -euo pipefail
cd "$(dirname "$0")"
out=fixtures
rm -rf "$out" && mkdir -p "$out"
voices=(Samantha Daniel Karen Moira Rishi)
while IFS=$'\t' read -r id text; do
  [[ -z "$id" || "$id" == \#* ]] && continue
  for v in "${voices[@]}"; do
    say -v "$v" -o "/tmp/asr_${id}_${v}.aiff" "$text"
    ffmpeg -loglevel error -y -i "/tmp/asr_${id}_${v}.aiff" -ar 16000 -ac 1 "$out/${id}__${v}.wav"
  done
  ffmpeg -loglevel error -y -i "$out/${id}__Samantha.wav" \
    -f lavfi -i "anoisesrc=color=pink:amplitude=0.06:sample_rate=16000" \
    -filter_complex "[0][1]amix=inputs=2:duration=first:normalize=0" -ac 1 "$out/${id}__Samantha-noisy.wav"
  ffmpeg -loglevel error -y -i "$out/${id}__Daniel.wav" \
    -f lavfi -i "anoisesrc=color=brown:amplitude=0.25:sample_rate=16000" \
    -filter_complex "[0][1]amix=inputs=2:duration=first:normalize=0" -ac 1 "$out/${id}__Daniel-noisy.wav"
  say -v Karen -r 280 -o "/tmp/asr_${id}_fast.aiff" "$text"
  ffmpeg -loglevel error -y -i "/tmp/asr_${id}_fast.aiff" -ar 16000 -ac 1 "$out/${id}__Karen-fast.wav"
done < sentences.tsv
ls "$out" | wc -l
