# LeaveBy build ledger

Project: /Users/junchao/Desktop/manus-assessment/leaveby (Electron + electron-vite + React + TS + Tailwind v4, shadcn-style hand-authored components)
Spec: docs/superpowers/specs/2026-11-27-leaveby-design.md

## Run notes
- npx is blocked from writing ~/.npm. Use local bins: ./node_modules/.bin/{vitest,tsc,electron-vite,electron}. export npm_config_cache=$PWD/.npm-cache.
- shadcn CLI via npx was DENIED by reviewer. Components hand-written in src/renderer/src/components/ui (button, badge, input, label, switch, toggle-group, dialog, tabs).
- Electron binary installed via electron_config_cache=$PWD/.electron-cache node node_modules/electron/install.js (network).
- Run app for screenshots: LB_SHOT=$PWD/shots ./node_modules/.bin/electron out/main/index.js --no-sandbox --disable-gpu --user-data-dir=/tmp/lb-ud-X (background, sleep 26, read /tmp log). --no-sandbox only for sandboxed verification.
- Build: ./node_modules/.bin/electron-vite build. Tests: ./node_modules/.bin/vitest run (22 passing at last green).
- Avoid "rm -rf /..." strings in commands (safety filter).

## Done
Engine (src/core): types, baseline, advisor (rules + LLM adapter + zod-less parse), stability, phase machine, sim, runtime, seed, tests. Main (src/main): index (windows, tray, IPC), live (NEA weather keyless, LTA optional), shots harness. Renderer views: App, TripDetail, SimPanel, HistoryView, TripEditor, SoftCard, Overlay.

## In progress / known issues
1. Engine fix: final leave-by must re-target arriveBy - totalAdjustments and snap to an earlier bus (Estimate.plan), so overlay says Bus in ~4 min. Use plan (not baseline) for phases, overlay, missed, history.
2. shots harness: soft jump must be < packMin (use 8); wait longer for missed overlay.
3. Main window screenshots looked stale (no demo trip shown) - investigate (capturePage when occluded?).
4. Doto LED font: placeholder "--:--" looks like blocks; use mono dash. Check legibility small sizes.
5. TODO after: README with run instructions, final git commit, report to user (what was built, calls made, how to demo).

## Round 3: maps, saved routes, alerts
- Google Routes API (New) replaced legacy Directions (REQUEST_DENIED). Bus stops matched to LTA codes by nearest location.
- Saved routes with migration. Empty list is respected.
- Alert profiles per trip, WebAudio synth sounds, custom audio.
- Floaters window, screen-saver level, click-through.
- AI config accepts OpenRouter env names.
- Sidebar LED overlap fixed.
