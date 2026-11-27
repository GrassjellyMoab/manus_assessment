import test from 'node:test';
import assert from 'node:assert/strict';
import { createRace, stepRace, results, KEY, DT, COUNTDOWN_S, PHYS } from '../shared/sim.js';
import { BALL_R, CHECKPOINTS, BEETLES, SPRINGS, PLATFORMS, beetleX } from '../shared/level.js';
import { createBot, botKeys } from '../shared/bot.js';
import { startServer } from '../server/index.js';

const raceAt = (players = 1) => {
  const r = createRace({ players });
  while (r.phase !== 'racing') stepRace(r, []);
  return r;
};
const run = (r, keys, ticks, onTick) => {
  const seen = [];
  for (let t = 0; t < ticks; t++) {
    stepRace(r, typeof keys === 'function' ? keys(t, r) : keys);
    seen.push(...r.events);
    onTick?.(r, t);
  }
  return seen;
};
const place = (b, x, y, extra = {}) => Object.assign(b, { x, y, vx: 0, vy: 0, ground: null, ...extra });

test('a ball settles on flat ground and stays put', () => {
  const r = raceAt();
  run(r, [0], 60);
  const b = r.balls[0];
  assert.ok(Math.abs(b.y - BALL_R) < 0.5, `y=${b.y}`);
  assert.ok(Math.abs(b.vx) < 1);
  assert.ok(b.ground);
});

test('countdown holds everyone still until GO', () => {
  const r = createRace({ players: 2 });
  for (let i = 0; i < COUNTDOWN_S * 60 - 2; i++) stepRace(r, [KEY.RIGHT, KEY.RIGHT]);
  assert.equal(r.phase, 'countdown');
  assert.ok(Math.abs(r.balls[0].vx) < 1);
});

test('a full jump clears about five metres up, and there is no double jump', () => {
  const r = raceAt();
  run(r, [0], 20);
  let peak = 0; let jumps = 0;
  const ev = run(r, (t) => [t === 30 ? 0 : KEY.JUMP], 70, (rr) => { peak = Math.max(peak, rr.balls[0].y - BALL_R); });
  jumps = ev.filter((e) => e.type === 'jump').length;
  assert.ok(peak > 90 && peak < 105, `peak ${peak}`);
  assert.equal(jumps, 1, 're-pressing jump in the air must not jump again');
});

test('letting go of jump early gives a lower hop', () => {
  const tap = raceAt(); run(tap, [0], 20);
  let low = 0;
  run(tap, (t) => [t < 4 ? KEY.JUMP : 0], 60, (rr) => { low = Math.max(low, rr.balls[0].y - BALL_R); });
  assert.ok(low < 60 && low > 10, `tap peak ${low}`);
});

test('holding right alone is not enough: the first step needs a jump', () => {
  const r = raceAt();
  run(r, [KEY.RIGHT], 60 * 5);
  assert.ok(r.balls[0].x < 520, `stuck at the step, x=${r.balls[0].x}`);
});

test('falling into a pit respawns you at the last flag you passed', () => {
  const r = raceAt();
  place(r.balls[0], 820, 12 + BALL_R);
  run(r, [0], 5);
  const ev = run(r, [KEY.RIGHT], 60 * 4);
  const fall = ev.find((e) => e.type === 'fall');
  const back = ev.find((e) => e.type === 'respawn');
  assert.ok(fall, 'rolling off the ledge without jumping falls into the unknown');
  assert.ok(back);
  const cp = CHECKPOINTS[back.cp];
  assert.ok(cp.x < fall.x);
  assert.equal(r.balls[0].falls >= 1, true);
});

test('rolling into a beetle bonks you backwards; landing on it squashes it', () => {
  const bt = BEETLES[0];
  const r = raceAt();
  const bx = beetleX(bt, r.time);
  place(r.balls[0], bx - 30, bt.y + BALL_R, { vx: 200 });
  const ev = run(r, [KEY.RIGHT], 30);
  const bonk = ev.find((e) => e.type === 'bonk');
  assert.ok(bonk, 'side hit bonks');
  assert.ok(r.balls[0].invuln > 0);
  // Invulnerable right after: no second bonk while pushing through.
  assert.equal(ev.filter((e) => e.type === 'bonk').length, 1);

  const s = raceAt();
  const sx = beetleX(bt, s.time + DT);
  place(s.balls[0], sx, bt.y + PHYS.beetleH + BALL_R + 2, { vy: -200 });
  const ev2 = run(s, [0], 2);
  assert.ok(ev2.find((e) => e.type === 'stomp'), 'falling onto a beetle stomps it');
  assert.ok(s.balls[0].vy > 300, 'and bounces you up');
  assert.equal(s.balls[0].bonks, 0);
});

test('the spring launches you onto the high road', () => {
  const sp = SPRINGS[0];
  const high = PLATFORMS.find((p) => p.id === 'highroad');
  const r = raceAt();
  place(r.balls[0], sp.x - 60, sp.y + BALL_R, { vx: 250 });
  let landedHigh = false;
  const ev = run(r, [KEY.RIGHT], 150, (rr) => {
    const b = rr.balls[0];
    if (b.ground && Math.abs(b.y - BALL_R - high.pts[0][1]) < 2) landedHigh = true;
  });
  assert.ok(ev.find((e) => e.type === 'spring'));
  assert.ok(landedHigh, 'lands on the high road shelf');
});

test('one-way shelves let you jump up through them and land on top', () => {
  const shelf = PLATFORMS.find((p) => p.id === 'shelf1');
  const top = shelf.pts[0][1];
  const r = raceAt();
  place(r.balls[0], 1700, -8 + BALL_R);
  run(r, [0], 5);
  let maxY = 0;
  run(r, [KEY.JUMP], 70, (rr) => { maxY = Math.max(maxY, rr.balls[0].y); });
  assert.ok(maxY > top + BALL_R, 'passes up through the shelf');
  run(r, [0], 30);
  assert.ok(Math.abs(r.balls[0].y - (top + BALL_R)) < 1.5, `rests on shelf, y=${r.balls[0].y}`);
});

test('two balls bump apart instead of overlapping', () => {
  const r = raceAt(2);
  place(r.balls[0], 300, BALL_R, { vx: 200 });
  place(r.balls[1], 330, BALL_R, { vx: -200 });
  const ev = run(r, [0, 0], 20);
  assert.ok(ev.find((e) => e.type === 'bump'));
  assert.ok(r.balls[1].x - r.balls[0].x >= BALL_R * 2 - 0.5);
  assert.ok(r.balls[0].vx < 0 && r.balls[1].vx > 0);
});

test('the sim is deterministic for the same inputs', () => {
  const play = () => {
    const r = createRace({ players: 2 });
    const bots = [createBot(), createBot()];
    for (let i = 0; i < 60 * 12; i++) stepRace(r, [botKeys(r, 0, bots[0]), (i % 50 < 30 ? KEY.RIGHT : KEY.JUMP)]);
    return JSON.stringify(r.balls);
  };
  assert.equal(play(), play());
});

test('bots finish the cage in a 25-50s solo time trial and a versus race', () => {
  for (const players of [1, 2]) {
    const r = createRace({ players });
    const bots = r.balls.map(() => createBot());
    while (r.phase !== 'done' && r.clock < 90) stepRace(r, r.balls.map((_, i) => botKeys(r, i, bots[i])));
    const res = results(r);
    assert.equal(r.phase, 'done');
    for (const p of res) assert.ok(p.time > 20 && p.time < 50, `${players}p seat ${p.seat}: ${p.time}`);
    if (players === 2) assert.equal(res[0].seat, r.winner);
  }
});

test('results put finishers first by time, then unfinished seats', () => {
  const r = createRace({ players: 2 });
  r.balls[1].fin = true; r.balls[1].ft = 31.2;
  const res = results(r);
  assert.deepEqual(res.map((p) => p.seat), [1, 0]);
  assert.equal(res[1].time, null);
});

test('static server serves the game and shared modules but not outside files', async () => {
  const srv = await startServer({ port: 0 });
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    assert.equal((await fetch(`${base}/health`)).status, 200);
    const html = await fetch(`${base}/`);
    assert.equal(html.status, 200);
    assert.match(await html.text(), /Squeak Circuit/);
    const mod = await fetch(`${base}/shared/sim.js`);
    assert.match(mod.headers.get('content-type'), /javascript/);
    assert.notEqual((await fetch(`${base}/shared/..%2f..%2fpackage.json`)).status, 200);
  } finally { await srv.close(); }
});
