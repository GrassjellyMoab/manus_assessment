# LeaveBy design

## Intent
People in Singapore are late because the time to leave moves (bus bunching, rain, MRT faults) and an alarm does not. LeaveBy takes an arrival time, watches live conditions, and interrupts you at the right moment. It is not Maps (it never waits to be asked), not an alarm (the time moves), not a chatbot.

## Goals
- Trips set by arrival time, with legs (walk, bus, MRT, walk), per-leg overrides, packing time.
- Hybrid engine: deterministic baseline from the next catchable bus, plus bounded adjustments with reasons from an advisor (LLM or rules).
- Two-stage interrupts: soft corner card (no focus steal), hard full-screen overlay above fullscreen apps.
- Tray countdown, per-trip timeline, change log.
- Simulation panel with a fast clock so the whole story runs in about a minute.
- Light history with a "late without adjustments" stat.

## Non-goals
Auto-learning leg times, live place hours, mobile, accounts, turn-by-turn.

## Anti-goals
A generic admin dashboard. A "demo" that only works with API keys. An AI that silently fails.

## Calls I made (overrule any)
| Call | Why |
|---|---|
| Electron + electron-vite, React, TS, Tailwind v4, shadcn | Only way to get a tray item and an overlay above fullscreen apps on macOS. |
| Engine in the main process, pure TS modules, Vitest | The engine is the product. Pure functions are testable and the clock is injectable. |
| Renderer is a thin view of one state snapshot over IPC | One writer, no shared state. |
| Weather live from NEA data.gov.sg (keyless). Buses and MRT alerts live from LTA DataMall only if `LTA_ACCOUNT_KEY` is set. | LTA needs a key. Simulation is always available. |
| Auto leg times are estimates by leg kind and distance class, not a routing API | OneMap needs a token. Overrides always win. |
| Advisor: OpenAI-compatible endpoint if `OPENAI_API_KEY` is set, else rule-based fallback labelled "Rules (AI offline)" | Spec requires an honest fallback. |
| Public holidays for 2026 bundled | No network dependency. |
| Look: Singapore bus-stop LED board. Warm black, amber dot-matrix digits, MRT line colours as accents, mono + grotesk type. | Non-generic, on-topic. |

## Data shape
- `Trip { id, name, destination, arriveBy "HH:mm", days[0-6] | date, legs[], packMin, hours? }`
- `Leg = walk | bus{stop,service} | mrt{line,from,to}`, each `{ autoMin, overrideMin? }`; effective = override ?? auto.
- `Conditions { now, buses[{service, etaMin[]}], mrtAlerts[{line, severity}], rain{now,next2h}, holiday?, destOpen }`
- `Estimate { baselineLeaveAt, adjustments[{min, reason, trigger}], warnings[], summary, finalLeaveAt, source: "ai"|"rules" }`
- `Phase = idle | approaching | soft | hard | missed | done` (a state machine per trip run).

## Engine rules
1. Baseline: walk-to-stop leg, then next bus whose arrival is >= the moment you reach the stop. Bus wait comes from that bus. Later legs follow. Leave-by = arriveBy - total.
2. Advisor returns adjustments within [-10, +25] min, validated at the boundary. Invalid or missing output falls back to rules.
3. Stability: within 15 min of departure the final time may only move earlier. Changes under 2 min are not announced (time still stored internally unchanged).
4. Soft fires at leave-by minus packMin. Hard fires at leave-by.
5. Missed: after hard, if user did not confirm leaving, recompute from the next bus and report the honest new arrival.

## Verification
Vitest on engine, stability and phase machine. Electron run with CDP screenshots of main, soft card and overlay.
