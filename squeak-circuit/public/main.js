import { Input } from './input.js';
import { Renderer } from './render.js';
import { Audio } from './audio.js';
import { createRace, stepRace, results, DT } from '/shared/sim.js';
import { createBot, botKeys } from '/shared/bot.js';
import { COATS } from './art.js';

const $ = (s) => document.querySelector(s);
const panels = ['#menu', '#results'];
const params = new URLSearchParams(location.search);
const BEST_KEY = 'sc-best-v2';

const audio = new Audio();
const renderer = new Renderer($('#game'));

// The whole game runs here: one deterministic sim stepped at a fixed 60Hz.
const app = {
  screen: 'menu',
  race: null,
  players: 1,
  botSeats: [], // seats driven by the bot (?bots=all | ?bots=p2), for demos and the e2e test
  bots: [],
  speed: Math.max(1, Math.min(8, Number(params.get('speed')) || 1)),
  acc: 0,
  lastCount: null,
  rec: [],
  best: loadBest(),
  newBest: false,
  log: [], // test hook: what this page saw
};
window.__sc = app;

function loadBest() {
  try { return JSON.parse(localStorage.getItem(BEST_KEY)) ?? null; } catch { return null; }
}

function show(id) {
  app.screen = id;
  for (const p of panels) $(p).toggleAttribute('data-open', p === `#${id}`);
  input.enabled = id === 'race';
  $('#esc-hint').toggleAttribute('data-open', id === 'race');
  if (id === 'menu') renderMenu();
  app.log.push({ t: 'screen', id });
}

const input = new Input();

function botSeatsFor(players) {
  const b = params.get('bots');
  if (b === 'all' || b === '1') return [...Array(players).keys()];
  if (b === 'p2' && players === 2) return [1];
  return [];
}

function start(players) {
  audio.unlock();
  app.players = players;
  app.race = createRace({ players });
  app.botSeats = botSeatsFor(players);
  app.bots = app.race.balls.map(() => createBot());
  app.acc = 0; app.lastCount = null; app.rec = []; app.newBest = false;
  renderer.resetRace();
  input.clear();
  app.log.push({ t: 'start', players });
  show('race');
}

function quit() {
  audio.silence();
  app.race = null;
  renderer.resetRace();
  app.log.push({ t: 'quit' });
  show('menu');
}

app.start = start;
app.quit = quit;

function finishRace() {
  const race = app.race;
  if (race.players === 1) {
    const b = race.balls[0];
    if (b.fin && (app.best == null || b.ft < app.best.time)) {
      app.best = { time: b.ft, path: app.rec };
      app.newBest = true;
      try { localStorage.setItem(BEST_KEY, JSON.stringify(app.best)); } catch { /* storage full or blocked */ }
    }
  }
  renderResults();
  show('results');
}

function row(cls, left, right) {
  const li = document.createElement('li');
  if (cls) li.className = cls;
  const a = document.createElement('span'); a.textContent = left;
  const b = document.createElement('span'); b.textContent = right;
  li.append(a, b);
  return li;
}

function renderResults() {
  const race = app.race;
  const list = $('#times');
  list.innerHTML = '';
  if (race.players === 1) {
    const r = results(race)[0];
    $('#results-title').textContent = app.newBest ? 'New best time!' : r.time == null ? 'Time up' : 'Out the door!';
    list.append(row('seat0', 'Time', r.time == null ? 'did not finish' : `${r.time.toFixed(2)}s`));
    list.append(row('', 'Falls into the unknown', String(r.falls)));
    list.append(row('', 'Bonks', String(r.bonks)));
    if (app.best) list.append(row('', 'Best', `${app.best.time.toFixed(2)}s`));
    $('#results-sub').textContent = app.newBest ? 'Your ghost will race you next time.' : 'Beat your ghost: the dashed ball is your best run.';
  } else {
    const res = results(race);
    $('#results-title').textContent = race.winner == null ? 'Nobody escaped' : `${COATS[race.winner].name} wins!`;
    for (const r of res) {
      list.append(row(`seat${r.seat}`, `${COATS[r.seat].name}  ${r.seat ? 'ARROWS' : 'WASD'}`, r.time == null ? 'still in the cage' : `${r.time.toFixed(2)}s`));
    }
    $('#results-sub').textContent = res.map((r) => `${COATS[r.seat].name}: ${r.falls} falls, ${r.bonks} bonks`).join('   ');
  }
}

function renderMenu() {
  $('#best').textContent = app.best ? `Best ${app.best.time.toFixed(2)}s` : 'No best time yet';
}

$('#btn-solo').onclick = () => start(1);
$('#btn-versus').onclick = () => start(2);
$('#btn-rematch').onclick = () => start(app.players);
$('#btn-menu').onclick = () => quit();
$('#btn-mute').onclick = (e) => { e.currentTarget.textContent = audio.toggleMute() ? 'SOUND OFF' : 'SOUND ON'; e.currentTarget.blur(); };
$('#btn-mute').textContent = audio.muted ? 'SOUND OFF' : 'SOUND ON';

addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'Escape') {
    if (app.screen === 'race' || app.screen === 'results') { e.preventDefault(); quit(); }
    return;
  }
  if (e.code === 'KeyM') $('#btn-mute').click();
  if (app.screen === 'results' && (e.code === 'Enter' || e.code === 'KeyR')) { e.preventDefault(); start(app.players); }
  else if (app.screen === 'race' && e.code === 'KeyR') start(app.players);
  else if (app.screen === 'menu' && e.code === 'Digit1') start(1);
  else if (app.screen === 'menu' && e.code === 'Digit2') start(2);
});

// ---- simulation and frame loop ----

function playEvents(events) {
  const race = app.race;
  for (const e of events) {
    app.log.push({ t: 'event', type: e.type, ball: e.ball ?? null, time: e.time ?? null });
    renderer.onEvent(e, race);
    const pitch = e.ball === 1 ? 1.15 : 1;
    switch (e.type) {
      case 'go': audio.beep(true); break;
      case 'jump': audio.jump(pitch); break;
      case 'slam': audio.slam(); break;
      case 'land': if (e.mat === 'bog') audio.squelch(); else if (e.impact > 120) audio.thud(e.impact > 400); break;
      case 'bonk': audio.bonk(); break;
      case 'stomp': audio.stomp(); break;
      case 'spring': audio.spring(); break;
      case 'checkpoint': audio.checkpoint(); break;
      case 'fall': audio.fall(); break;
      case 'respawn': audio.respawn(); break;
      case 'bump': audio.thud(false); break;
      case 'finish': audio.fanfare(race.players === 1 || race.winner === e.ball); break;
      default: break;
    }
  }
}

function tick() {
  const race = app.race;
  const keys = input.seatKeys(race.players);
  for (const s of app.botSeats) keys[s] = botKeys(race, s, app.bots[s]);
  stepRace(race, keys);
  if (race.players === 1 && race.phase === 'racing' && !race.balls[0].fin) {
    const b = race.balls[0];
    app.rec[Math.floor(race.clock * 30)] = [Math.round(b.x), Math.round(b.y)];
  }
  playEvents(race.events);
  if (race.phase === 'countdown') {
    const n = Math.ceil(-race.clock);
    if (n !== app.lastCount && n > 0 && n <= 3) { app.lastCount = n; audio.beep(false); }
  }
}

function ghostAt(race) {
  if (race.players !== 1 || !app.best?.path?.length || race.phase === 'countdown') return null;
  const i = Math.floor(race.clock * 30);
  return app.best.path[Math.min(i, app.best.path.length - 1)] ?? null;
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const race = app.race;
  if (race && app.screen === 'race') {
    app.acc += dt * app.speed;
    let n = 0;
    while (app.acc >= DT && n < 8 * app.speed && race.phase !== 'done') { tick(); app.acc -= DT; n++; }
    if (race.phase === 'done') finishRace();
    race.balls.forEach((b, i) => audio.rumble(i, Math.hypot(b.vx, b.vy), !!b.ground && race.phase === 'racing' && !b.fin));
  }
  renderer.frame(race, { keys: race ? input.seatKeys(race.players) : null, ghost: race ? ghostAt(race) : null, best: app.best?.time ?? null }, race ? dt * app.speed : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
show('menu');
const auto = params.get('mode');
if (auto === 'solo') start(1); else if (auto === 'versus') start(2);
