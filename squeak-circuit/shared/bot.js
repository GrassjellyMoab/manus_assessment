// A bot that plays with the same key bits a player sends. Every few ticks it tries a handful of
// short input plans on a copy of the race and keeps the one that goes furthest without a fall or a bonk.
// It proves the cage can be finished, drives tuning, and stands in for players in tests and the demo.
import { KEY, stepRace } from './sim.js';

const HORIZON = 80; // ticks: long enough to see a jump land or a pit swallow you
const REPLAN = 3;

// A plan maps (tick, ball) to held keys. Jump plans roll right, jump after `at` ticks and hold for full height.
const roll = { name: 'roll', bias: 0, keys: () => KEY.RIGHT };
const jumpAt = (at) => ({ name: `jump${at}`, at, bias: 10, keys: (t, b, st) => {
  if (t < at) return KEY.RIGHT;
  if (!st.jumped) return KEY.RIGHT | KEY.JUMP;
  return KEY.RIGHT | (b.rising ? KEY.JUMP : 0);
} });
const wait = { name: 'wait', bias: 25, keys: () => KEY.DOWN };
const GROUND = [roll, jumpAt(0), jumpAt(5), jumpAt(10), jumpAt(18), jumpAt(28), wait];

const hold = (base) => (t, b) => base | (b.rising ? KEY.JUMP : 0);
const AIR = [
  { name: 'push', bias: 0, keys: hold(KEY.RIGHT) },
  { name: 'float', bias: 6, keys: hold(0) },
  { name: 'pull', bias: 12, keys: hold(KEY.LEFT) },
  { name: 'slam', bias: 20, keys: (t) => (t < 2 ? KEY.DOWN : 0) },
];

export function createBot() {
  return { plan: null, t: 0, st: null, air: false, left: 0 };
}

function evaluate(race, seat, plan) {
  const sim = structuredClone({ ...race, events: [] });
  const start = sim.balls[seat].x;
  const st = { jumped: false };
  for (let t = 0; t < HORIZON && sim.phase === 'racing'; t++) {
    const b = sim.balls[seat];
    const k = plan.keys(t, b, st);
    stepRace(sim, sim.balls.map((_, i) => (i === seat ? k : 0)));
    for (const e of sim.events) {
      if (e.ball !== seat) continue;
      if (e.type === 'jump') st.jumped = true;
      if (e.type === 'fall') return -1e6 + t;
      if (e.type === 'bonk') return -1e4 + t * 10;
      if (e.type === 'finish') return 1e5 - t;
    }
  }
  const b = sim.balls[seat];
  return b.x - start;
}

export function botKeys(race, seat, bot) {
  const b = race.balls[seat];
  if (race.phase !== 'racing' || b.dead > 0 || b.fin) { bot.plan = null; return 0; }
  const air = !b.ground;
  if (!bot.plan || bot.left <= 0 || bot.air !== air) {
    let best = null; let bestScore = -Infinity;
    for (const p of air ? AIR : GROUND) {
      const s = evaluate(race, seat, p) - p.bias;
      if (s > bestScore) { bestScore = s; best = p; }
    }
    // Follow a scheduled jump through; replanning every few ticks would keep postponing it.
    bot.plan = best; bot.t = 0; bot.st = { jumped: false }; bot.air = air; bot.left = Math.max(REPLAN, (best.at ?? -1) + 1);
  }
  const k = bot.plan.keys(bot.t, b, bot.st);
  if (k & KEY.JUMP && b.ground) bot.st.jumped = true;
  bot.t++; bot.left--;
  return k;
}
