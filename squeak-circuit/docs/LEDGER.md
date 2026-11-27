# Squeak Circuit build ledger

Project: /Users/junchao/Desktop/manus-assessment/squeak-circuit (standalone Node.js, user chose this over Manus-managed game, 2026-11-27).
User request: /Users/junchao/Library/Application Support/Manus/uploads/B72JubfCgz5QIYXX0Jeysy/1QW7LPbj2d5ksMgl9aCdoS/1-pasted_content.txt
Skills to honor: poteto-mode (restate goal, name principles, unslop reply, prove it works), ask-emil -> animate rules (ease-out cubic-bezier(0.23,1,0.32,1), <300ms UI, reduced motion), swarm for verification, subagent-driven-development (ruling: core is tightly coupled, built inline; swarm used for review).

## External facts (saved)
- REA: https://github.com/morluto/rea (reverse-engineering MCP/CLI). `npx rea-agents@latest` was DENIED by permission reviewer (unpinned). REA skill downloaded to /tmp/flipside/REA-SKILL.md. Rule: separate observations / inferences / unknowns.
- Flipside (Nitrome) build: https://cf8e1cc0-9bf6-4f7c-9ebe-969dbc80e93e.gdn.poki.com/8e6679c2-e37d-4740-982d-19c3748d6cf9/index.html (referer games.poki.com). SWF assets/flipside_sdk.swf. Study in docs/flipside-study.md, tool tools/abc_dump.py, pool docs/flipside-constants.json.
- deps pinned: ws 8.18.0, playwright-core 1.48.2 (use channel 'chrome', Chrome 158 installed). npm needs `--cache /tmp/sc-npm-cache`.

## Design decisions
- World low-res px, y-up. Paths = ball-centre polylines (shared/track.js), registry PATHS with end rules next/fork/saw/launch/wall, start rules prev/catflap/wall.
- Forks: hold TUCK = high/ramp, hold BRAKE = low route. Mid fork: default tube, brake -> low. Final fork: default safe, tuck -> ramp.
- Saw: first ball past plank end tips it (rising 4.5s then falling, then spent). Tipped -> launch from lip; fast -> shelf, slow -> bog.
- Tube loop slip when v^2/r + g*slope*ny < 0 -> slide back -> catflap -> low route.
- Server-authoritative 60Hz; snapshots 30Hz; local split-screen = one socket owning both seats on the same server.
- Room phases: waiting -> ready -> countdown/racing (sim) -> results (rematch votes) ; opponent leave -> 'opponentLeft' + back to lobby.
- Input bits: LEFT1 RIGHT2 TUCK4 BRAKE8.

## Status (11:10)
All code written: shared/{track,sim,protocol}.js, server/{room,index}.js, public/{index.html,style.css,main.js,net.js,input.js,render.js,art.js,audio.js}, tests/{sim,room}.test.js (18 pass), tests/e2e.js (PASSED: join, ready, same saw tip angle 0.524 both, trailer Bo won via shortcut, both agree, rematch clean, rival-left, local simultaneous keys P1=6 P2=10).
Tuning results: finish 30-38s; saw shortcut ~1.9s; tube needs ~410 entry (tuck the drop); ramp needs ~400; exit fan on tubeTop; chute drag 0.15, safe drag 0.5; tuck slope 1.15 downhill only.
e2e needs exec network:true (listen EPERM otherwise). Remaining: README, commit, swarm review, final reply.

## Redesign (12:04), user request: jump/enemies/pits/respawn, Esc quits, no online; versus race + solo time trial
Done: removed server/room.js, shared/protocol.js, shared/track.js, public/net.js, tests/room.test.js, ws dep; server/index.js is static-only (port 6767, EADDRINUSE message).
New: shared/level.js (GROUND/PLATFORMS/MOVERS/BEETLES/PAWS/MARBLE_RUNS/SPRINGS/CHECKPOINTS/SIGNS, DOOR_X 6380, KILL_Y -200, 20px=1m),
shared/sim.js (circle vs segments, KEY LEFT1 RIGHT2 JUMP4 DOWN8, jump/coyote/buffer/variable height, slam, bonk knockback, fall->respawn at checkpoint, stomp beetles, springs, movers carry, ball-ball bump, createRace({players})),
shared/bot.js (MPC planner over structuredClone of race), tools/tune.js (runRace).
TODO: tune course until bots finish 30-45s; tests/sim.test.js; client rewrite (main.js no net, solo full view + ghost + best time, versus split, Esc quit, render new hazards, audio new sfx, index.html menu Solo/Versus); e2e single browser (?bots=1); README; commit.
12:23 Redesign complete. Bot: solo 27.88s, versus 29.43/34.10s. npm test 14/14; e2e passes twice in a row (menu, solo keys, fall->respawn at flag, Esc, versus both key sets, bot races->results, Enter rematch, best time + ghost). Client: solo 1.5x zoom full view, ground-anchored camera, pit shafts fade to the unknown, BONK/SQUISH/FELL popups. README rewritten; online removed at user request.
