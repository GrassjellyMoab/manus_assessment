// End-to-end in a real Chrome: solo start and controls, Esc back to the menu, local versus with both
// key sets held at once, then bot-driven races to the results screen, a rematch, and the solo ghost.
// Usage: npm run e2e   (uses the installed Google Chrome; screenshots land in .e2e/)
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { startServer } from '../server/index.js';

const OUT = new URL('../.e2e/', import.meta.url).pathname;
await mkdir(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (msg) => console.log(`\u2022 ${msg}`);

const server = await startServer({ port: 0, host: '127.0.0.1', log: () => {} });
const base = `http://127.0.0.1:${server.port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: process.env.HEADED !== '1', args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
page.on('pageerror', (e) => { console.error('page error:', e); process.exitCode = 1; });
page.on('console', (m) => { if (m.type() === 'error') { console.error('console error:', m.text()); process.exitCode = 1; } });

const state = () => page.evaluate(() => {
  const a = window.__sc;
  return { screen: a.screen, phase: a.race?.phase ?? null, players: a.race?.players ?? null, winner: a.race?.winner ?? null, balls: a.race?.balls.map((b) => ({ x: b.x, y: b.y, vx: b.vx, fin: b.fin, ft: b.ft })) ?? [] };
});
const events = async (type) => (await page.evaluate(() => window.__sc.log)).filter((e) => e.t === 'event' && e.type === type);
const waitFor = async (fn, what, ms = 60000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return; await sleep(100); }
  throw new Error(`timed out waiting for ${what}`);
};
const racing = async () => (await state()).phase === 'racing';
const tally = { fall: 0, respawn: 0, bonk: 0, stomp: 0, spring: 0 };
const count = async () => { for (const k in tally) tally[k] += (await events(k)).length; };

try {
  step('menu offers Solo and Local versus, no online room');
  await page.goto(base);
  await page.waitForSelector('#menu[data-open]');
  assert.equal(await page.locator('#btn-create, #join-form, #code').count(), 0);
  await sleep(400);
  await page.screenshot({ path: `${OUT}01-menu.png` });

  step('solo: countdown, then D rolls the hamster right and W jumps');
  await page.click('#btn-solo');
  let s = await state();
  assert.equal(s.screen, 'race'); assert.equal(s.players, 1); assert.equal(s.phase, 'countdown');
  await page.screenshot({ path: `${OUT}02-solo-countdown.png` });
  await waitFor(racing, 'GO');
  const x0 = (await state()).balls[0].x;
  await page.keyboard.down('KeyD');
  await sleep(700);
  await page.keyboard.down('KeyW');
  await sleep(250);
  await page.screenshot({ path: `${OUT}03-solo-jump.png` });
  await page.keyboard.up('KeyW');
  await sleep(500);
  await page.keyboard.up('KeyD');
  s = await state();
  assert.ok(s.balls[0].x > x0 + 150, `rolled right: ${x0} -> ${s.balls[0].x}`);
  assert.ok((await events('jump')).length >= 1, 'W jumped');

  step('arrow keys also drive the solo hamster');
  await sleep(600);
  await page.keyboard.down('ArrowLeft'); await sleep(600);
  const back = (await state()).balls[0].vx;
  await page.keyboard.up('ArrowLeft');
  assert.ok(back < -60, `ArrowLeft rolls back, vx=${back}`);

  step('Esc quits to the menu');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#menu[data-open]');
  assert.equal((await state()).screen, 'menu');
  assert.equal((await state()).phase, null);

  step('rolling off a ledge drops you into the unknown, then you respawn at the last flag');
  await page.click('#btn-solo');
  await waitFor(racing, 'GO');
  await page.evaluate(() => Object.assign(window.__sc.race.balls[0], { x: 900, y: 21, vx: 0, vy: 0, cp: 1 }));
  await page.keyboard.down('KeyD');
  await waitFor(async () => (await events('fall')).length > 0, 'fall');
  await page.keyboard.up('KeyD');
  await sleep(450);
  await page.screenshot({ path: `${OUT}03b-solo-fell.png` });
  await waitFor(async () => (await events('respawn')).length > 0, 'respawn', 5000);
  s = await state();
  assert.ok(Math.abs(s.balls[0].x - 800) < 1 && s.balls[0].y > 0, `respawned at flag 1: ${s.balls[0].x},${s.balls[0].y}`);
  await sleep(150);
  await page.screenshot({ path: `${OUT}03c-solo-respawn.png` });

  step('Esc quits again');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#menu[data-open]');

  step('local versus: P1 (D) and P2 (Right arrow) held at the same time both move');
  await page.keyboard.press('Digit2');
  await waitFor(async () => (await state()).players === 2 && (await racing()), 'versus GO');
  const v0 = (await state()).balls.map((b) => b.x);
  await page.keyboard.down('KeyD'); await page.keyboard.down('ArrowRight');
  await sleep(600);
  await page.keyboard.down('KeyW'); await page.keyboard.down('ArrowUp');
  await sleep(200);
  await page.screenshot({ path: `${OUT}04-versus-both-keys.png` });
  await page.keyboard.up('KeyW'); await page.keyboard.up('ArrowUp');
  await sleep(500);
  s = await state();
  await page.keyboard.up('KeyD'); await page.keyboard.up('ArrowRight');
  assert.ok(s.balls[0].x > v0[0] + 150 && s.balls[1].x > v0[1] + 150, `both rolled: ${v0} -> ${s.balls.map((b) => b.x | 0)}`);
  const jumps = await events('jump');
  assert.ok(jumps.some((e) => e.ball === 0) && jumps.some((e) => e.ball === 1), 'both jumped');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#menu[data-open]');

  step('bot-driven versus race (sped up 4x) runs to the results screen');
  await page.goto(`${base}/?bots=all&speed=4`);
  await page.click('#btn-versus');
  const shots = [[1250, '05-versus-beetles'], [3200, '06-versus-marbles'], [4380, '07-versus-paw-alley'], [5000, '08-versus-highroad']];
  await waitFor(async () => {
    const st = await state();
    while (shots.length && st.balls[0]?.x > shots[0][0]) await page.screenshot({ path: `${OUT}${shots.shift()[1]}.png` });
    return st.screen === 'results';
  }, 'results', 90000);
  await sleep(300);
  await page.screenshot({ path: `${OUT}09-versus-results.png` });
  s = await state();
  assert.ok(s.balls.every((b) => b.fin), 'both bots got out');
  assert.equal(await page.locator('#times li').count(), 2);
  assert.match(await page.textContent('#results-title'), /P[12] wins!/);
  console.log(`  versus: ${s.balls.map((b, i) => `P${i + 1} ${b.ft.toFixed(2)}s`).join(', ')}; winner P${s.winner + 1}`);
  await count();

  step('Enter rematches: fresh race at the start line');
  await page.keyboard.press('Enter');
  s = await state();
  assert.equal(s.screen, 'race'); assert.equal(s.phase, 'countdown');
  assert.ok(s.balls.every((b) => b.x < 60 && !b.fin));
  await page.keyboard.press('Escape');

  step('bot solo time trial: finishes, saves a best time, and the ghost appears next run');
  await page.evaluate(() => localStorage.removeItem('sc-best-v2'));
  await page.goto(`${base}/?bots=all&speed=4`);
  await page.click('#btn-solo');
  let pitShot = false;
  await waitFor(async () => {
    const st = await state();
    if (!pitShot && st.balls[0] && st.balls[0].y < -60) { pitShot = true; await page.screenshot({ path: `${OUT}10-solo-falling.png` }); }
    return st.screen === 'results';
  }, 'solo results', 90000);
  await sleep(300);
  await page.screenshot({ path: `${OUT}11-solo-results.png` });
  const best = await page.evaluate(() => JSON.parse(localStorage.getItem('sc-best-v2')));
  assert.ok(best.time > 20 && best.time < 50, `best ${best.time}`);
  assert.ok(best.path.length > 500);
  assert.match(await page.textContent('#results-title'), /New best/);
  console.log(`  solo: ${best.time.toFixed(2)}s`);
  await count();
  await page.keyboard.press('Enter');
  await waitFor(async () => (await state()).balls[0]?.x > 2300, 'ghost run underway');
  await page.screenshot({ path: `${OUT}12-solo-ghost.png` });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#menu[data-open]');
  assert.match(await page.textContent('#best'), /Best \d+\.\d\ds/);
  await sleep(300);
  await page.screenshot({ path: `${OUT}13-menu-best.png` });
  console.log(`  bot runs: ${tally.fall} falls, ${tally.respawn} respawns, ${tally.bonk} bonks, ${tally.stomp} stomps, ${tally.spring} springs`);
  assert.equal(tally.fall, tally.respawn, 'every fall respawned');
  console.log('\nE2E PASSED');
} catch (err) {
  console.error('\nE2E FAILED:', err);
  await page.screenshot({ path: `${OUT}failure.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
