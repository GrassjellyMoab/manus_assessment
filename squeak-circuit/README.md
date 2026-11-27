# Squeak Circuit

A side-view hamster-ball platform racer for one keyboard. Roll, jump and slam through a cage full of beetles, marbles, cat paws and pits into the unknown. Get to the open door first.

## Problem statement

> Build a real-time multiplayer game that can be played directly in the browser. At least two players can enter the same match, see each other's actions, and go through the full flow of joining, starting, playing, and finishing or playing again. The game genre and mechanics are up to you.
>
> It must be a truly networked product, not two unrelated local game screens. The gameplay does not need to be complex, but it should make people want to finish a match and let them feel the fun of playing with another real person.

The pitch was Squeak Circuit, a two-player hamster-ball racer through an oversized cage, with Nitrome's Flipside as the design reference. During the build the scope changed to solo and local split screen on one keyboard, and the online rooms were deleted. This build does not meet the networked-play requirement. See [Architecture](#architecture) for details.

## Setup

Requires Node 20 or later. There are no runtime dependencies.

```sh
npm install   # dev-only: playwright-core, used by the browser test
npm start     # http://localhost:6767
```

Change the port or host with `PORT=7000 npm start` or `HOST=127.0.0.1 npm start`. If the port is in use, the server says so and exits.

## Modes

- **Solo time trial** (`1` on the menu). One hamster, full screen. WASD and the arrow keys both work. Your best time is saved in the browser. A dashed ghost ball replays your best run so you can race it.
- **Local versus** (`2` on the menu). Two hamsters on one keyboard, split screen: P1 on top, P2 below. The first one through the door wins. The loser gets 8 seconds to finish.

| | P1 | P2 |
|---|---|---|
| Roll | `A` `D` | `←` `→` |
| Jump (hold for higher) | `W` | `↑` |
| Slam in the air, brake on the ground | `S` | `↓` |

`Esc` quits to the menu from a race or from the results. `R` restarts. `Enter` rematches from the results. `M` mutes.

## The cage (about 30 to 45 seconds)

The cage is 319 m long, at 20 px per metre. Holding right will not get you out. A step in the first few metres already needs a jump.

1. **Jump**: the step and the first pit teach jumping. Jump height is variable: a full jump rises about 5 m, and a tap gives a short hop.
2. **Beetles**: they patrol the bedding and a one-way shelf, which you can jump up through. Landing on a beetle (or slamming it) squashes it for 6 s and bounces you up. Touching one from the side bonks you back a couple of metres and stuns you briefly.
3. **Mind the gaps**: two floating steps and a moving raft over a long pit.
4. **Marble run**: marbles roll down the slope at you. Hop them.
5. **Paw Alley**: three cat paws slam down in rhythm. Each paw's shadow grows and a `!` flashes before it comes down. Brake with `S`/`↓` to wait for a gap.
6. **Spring**: hit it to reach the high road with its beetle. If you miss it, you wade through a slow bog.
7. **Final Squeak**: one last gap, a beetle, and the door.

A bonk costs you a few metres plus a moment of stun, and then you are briefly invulnerable. Falling into the unknown costs about 1 s and puts you back at the last flag you passed. The HUD counts falls and bonks for each player.

## Tests

```sh
npm test      # sim, level, bot and server tests (node:test)
npm run e2e   # real Chrome: menu, solo controls, fall and respawn, Esc, versus with both key sets, bot races to results, rematch, ghost
npm run tune  # headless bot races with checkpoint splits; `node tools/tune.js trace` for a tick trace
```

The unit tests check:

- Resting on the ground and the countdown hold.
- Jump height, no double jump, and short hops.
- That the first step blocks a player who only holds right.
- Pit falls respawning at the last flag.
- Beetle bonks with invulnerability, and stomps.
- The spring reaching the high road, and one-way shelves.
- Ball-to-ball bumps.
- Determinism.
- Results ordering.
- The static server, including its path-traversal guard.

They also play a full solo and a full versus race with the bot and require times between 20 and 50 s. The planning bot finishes solo in 27.9 s and versus in 29.4 s and 34.1 s. Expect a human to take about 35 to 50 s.

The e2e drives the page with real key events. It uses the `?bots=all&speed=4` URL hook to finish the races quickly. Set `HEADED=1` to watch it. Screenshots go to `.e2e/`.

## Architecture

```
shared/level.js   the cage as data: ground, shelves, raft, beetles, paws, marbles, spring, flags, signs; all motion is a pure function of race time
shared/sim.js     deterministic 60 Hz race: circle-vs-segment physics, jump/coyote/buffer, slam, bonk knockback, stomp, falls and respawn, finish
shared/bot.js     planning bot: tries short input plans on a copy of the race and keeps the best; used for tests, tuning and the demo hook
server/index.js   static file server (public/ and shared/) on port 6767
public/           canvas client: main.js (fixed-step loop, modes, results, best time and ghost), input.js, render.js, art.js, audio.js
```

Everything runs in the browser. The game steps one `race` object at a fixed 60 Hz from held-key bitmasks. Because the sim is deterministic and hazards depend only on time, the tests, the bot and the browser all run exactly the same game.

**Online play was removed on purpose.** You asked for solo and local split screen only, so the WebSocket rooms, protocol and netcode were deleted rather than left behind a flag. The game no longer meets the original networked-play requirement.

## What Flipside taught, and how it is applied

[docs/flipside-study.md](docs/flipside-study.md) records a study of Nitrome's Flipside (the Poki HTML5 build). It follows the REA method of separating observations, inferences and unknowns. The `npx rea-agents` CLI could not run in this environment. The evidence instead comes from a static parse of the game's ActionScript constant pool with [tools/abc_dump.py](tools/abc_dump.py), with the output in [docs/flipside-constants.json](docs/flipside-constants.json).

- **Readable motion.** Flipside gives each car a light trail. Here, each ball's trail grows with speed, the shell vents spin as it rolls, and the hamster's pose shows its state: running, airborne, tucked to brake, dizzy after a bonk, or cheering at the door.
- **See a hazard before you reach it.** Flipside's camera extrapolates the car's position. The camera here leads along your velocity, and it frames from the last floor you stood on, so a jump does not pull the floor off screen. Every section has a signpost. Paws telegraph with a growing shadow and a `!`, and beetles face the way they walk.
- **Failure is cheap and quick.** Flipside resets you in moments. A bonk here costs a couple of metres, and a fall costs about 1 s back to a nearby flag, so the race stays close and nobody quits.

The controls, level, art, UI and audio are original. All sounds are synthesised at runtime.
