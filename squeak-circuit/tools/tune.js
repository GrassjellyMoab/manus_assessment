// Headless bot races. `node tools/tune.js` prints finish time, falls and bonks per seat,
// and the time each seat reached every checkpoint. `node tools/tune.js trace` adds a position trace.
import { createRace, stepRace, results, DT } from '../shared/sim.js';
import { createBot, botKeys } from '../shared/bot.js';
import { CHECKPOINTS } from '../shared/level.js';

export function runRace({ players = 2, maxSeconds = 120, trace = false } = {}) {
  const race = createRace({ players });
  const bots = race.balls.map(() => createBot());
  const splits = race.balls.map(() => []);
  const log = [];
  while (race.phase !== 'done' && race.time < maxSeconds) {
    stepRace(race, race.balls.map((_, i) => botKeys(race, i, bots[i])));
    for (const e of race.events) {
      if (e.type === 'checkpoint') splits[e.ball][e.cp] = +race.clock.toFixed(2);
      if (trace && ['fall', 'bonk', 'stomp', 'spring', 'respawn', 'finish'].includes(e.type)) log.push(`${race.clock.toFixed(2)}s seat${e.ball} ${e.type} x=${Math.round(race.balls[e.ball ?? 0].x)}`);
    }
    if (trace && race.tick % 60 === 0) log.push(race.balls.map((b, i) => `t=${race.clock.toFixed(1)} s${i} x=${Math.round(b.x)} y=${Math.round(b.y)} vx=${Math.round(b.vx)}`).join(' | '));
  }
  return { race, results: results(race), splits, log, timedOut: race.phase !== 'done' };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const trace = process.argv[2] === 'trace';
  for (const players of [1, 2]) {
    const r = runRace({ players, trace });
    console.log(`\n${players === 1 ? 'SOLO' : 'VERSUS'}${r.timedOut ? ' (timed out)' : ''}`);
    for (const row of r.results) console.log(`  seat ${row.seat}: ${row.time == null ? 'DNF' : row.time.toFixed(2) + 's'}  falls ${row.falls}  bonks ${row.bonks}  x=${Math.round(r.race.balls[row.seat].x)}`);
    r.splits.forEach((s, i) => console.log(`  seat ${i} checkpoints: ${CHECKPOINTS.map((c, k) => `${c.x}@${s[k] ?? '-'}`).join(' ')}`));
    if (trace) console.log(r.log.join('\n'));
  }
}
