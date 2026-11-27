# LeaveBy

You set when to arrive. LeaveBy tells you when to go. A local macOS desktop prototype for Singapore commuters (Electron, React, TypeScript).

## Problem statement

> Bring your own idea. This problem is completely open: build whatever you want. The form, domain and tech stack are all up to you. Build it from scratch with Manus Studio during this session. Do not reuse a project you built before.

The idea for this build is "Late No More". LeaveBy is a desktop app that tells you when to leave, based on live Singapore transport conditions. You set when you need to arrive, not an alarm time. It interrupts whatever you are doing when it is time to go. It is not a maps app, because it does not wait for you to ask for a route. It is not an alarm, because the leave time moves by itself. It is not a chatbot, because you do not ask it anything.

The planned features were these:

- Trips set by arrival time, with repeat days and saved destinations.
- A commute split into legs (walk, bus, MRT), where your own time for a leg always overrides the map estimate.
- Live inputs: bus arrivals, MRT disruption alerts, weather, public holidays, and destination opening hours.
- A hybrid engine. The algorithm computes a baseline leave time, and an AI model adds adjustments with reasons. If the AI or live data is unavailable, the app falls back to fixed buffers and says so.
- Two-stage interrupts. A soft corner card fires at "start packing" time, and a full-screen overlay fires at "leave now" time.
- A "Why did it change" log, a tray countdown, a simulation panel, and a light history.

## Setup

You need macOS and Node 20 or later.

```
npm install
npm run dev
```
Optional keys in `.env.local` (also read from `../.env` and `.env`): `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `LEAVEBY_MODEL` (AI adjustments), `LTA_ACCOUNT_KEY` (live buses and MRT alerts). NEA weather needs no key. Without keys the app uses the simulator and rules, and says "AI offline".

## Demo (2 minutes)
1. Pick Simulation mode. Click "New demo trip".
2. Turn on an MRT disruption (EWL) and light rain. Watch the timeline and the "Why did it change" log update.
3. Click "To soft" for the corner card (Snooze 2 min, Got it).
4. Click "To hard" for the full-screen overlay (I'm leaving, hold to skip).
5. Dismiss it and advance the clock to see the Missed state with an honest new arrival.
6. Open History for how often you would have been late without adjustments.
Use clock speeds 30x to 600x to fast-forward.

## Map times
Each leg can have a from and to place (trip editor). "Get map time" fills the leg's auto estimate. Your override always wins, so if the map says 8 min and you walk it in 5, type 5 in the override box.
- Walk legs: OpenStreetMap (Nominatim plus OSRM foot routing), no key needed.
- Walk, bus and MRT legs with Google Directions: set `GOOGLE_MAPS_API_KEY` in `.env`.
- "Open in Google Maps" opens the same route in your browser to compare.

## Layout
- `src/core`: pure engine (baseline, advisor, stability, phases, simulator, runtime) and 22 tests (`npx vitest run`)
- `src/main`: windows, tray countdown, live data
- `src/renderer`: UI
- `docs`: design spec, ledger
- `shots`: verification screenshots

## Honest notes
- Leg times are estimates unless you override them. An override always wins.
- shadcn CLI was blocked in this environment, so shadcn-style components were written by hand.
- `--no-sandbox` was used only for the automated screenshot run.
- Out of scope: learning leg times, places API, mobile, accounts, turn-by-turn.

## Saved routes, alerts and the Punggol demo

- **Google route as default.** Set `GOOGLE_MAPS_API_KEY` in `.env`. The Route tab fetches transit options from the Google Routes API (New). Every leg has an auto time and a "mine" box. Your number always wins.
- **Saved routes.** Save a route once, then create a trip by choosing it in the Route tab (Saved routes / New route toggle). Set only the arrival time. Live data re-runs on top of your edited leg times.
- **Alarm sounds.** Fire, siren, bell, chime, arcade, none, or your own audio file (max 12 MB, copied to the app data folder). Test it in the Alerts tab.
- **Floaters.** Optional. Invaders and Snorlax bounce across the screen on a click-through layer. Modes: off, hard stage, or soft and hard. The Snorlax art is third party and used locally only.
- **AI.** Set `OPENAI_API_KEY` or `OPENROUTER_API_KEY`, plus `BASE_URL` (for example `https://openrouter.ai/api/v1`). Optional `LEAVEBY_MODEL`, default `openai/gpt-4.1-mini`. If a call fails, the app falls back to rules and says so.
- **Demo.** "Karaoke with friends": 681A Punggol Drive to The Centrepoint, Orchard Road. Arrive 19:00 on 2026-11-28. Two saved routes: LRT + NEL (47 min) and Bus 50 + NEL (55 min).

Known limits: rail wait is a fixed 3 min. Audio and a real LLM reply are not verified in screenshots.

## My routes, usual times vs live
- **My routes tab.** Every saved route, with an editable "mine" box per leg. Edits save on blur and flow to every trip that uses the route. "Plan a trip with this route" opens a new trip with that route; you only set the arrival time.
- **Saving a trip also saves your edited leg times** back to its saved route. The Save button now says what is missing when it is disabled.
- **Usual vs live.** More than 3 h out, a trip shows "Usually leave by" from your leg times (Google's typical times plus your edits). Inside 3 h, live bus arrivals, MRT alerts and weather apply.
- **Timetable for the day.** For a trip arriving within 48 h, LeaveBy asks Google for that day's timetable and refreshes the auto minutes. Your own times are kept. Bus arrivals only exist for the next few buses, so they cannot be checked earlier than the 3 h window.
- **Live mode hides the simulator.**
