// Deterministic 60Hz race. A ball is a circle that rolls on, jumps off and collides with line segments.
// The same code runs every race in the browser and every test and bot run in Node.
import {
  BALL_R, KILL_Y, DOOR_X, STATIC_SEGMENTS, MOVERS, BEETLES, PAWS, MARBLE_RUNS, MARBLE_R, SPRINGS, CHECKPOINTS, SPAWN,
  moverX, moverSegments, beetleX, pawState, marblePositions,
} from './level.js';

export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;
export const SUBSTEPS = 4;
export const COUNTDOWN_S = 3;
export const AFTER_WIN_S = 8;
export const END_PAUSE_S = 1.2;

export const KEY = { LEFT: 1, RIGHT: 2, JUMP: 4, DOWN: 8 };

export const PHYS = {
  gravity: 980,
  rollAccel: 640,
  airAccel: 420,
  runMax: 330,      // air control can't push you past rolling top speed
  drag: { wood: 1.9, shelf: 1.9, raft: 1.9, bog: 6.5 },
  brakeDrag: 6,
  airDrag: 0.35,
  jump: 440,
  jumpCut: 0.5,     // releasing jump early keeps this fraction of upward speed
  coyote: 0.1,      // seconds after leaving a ledge you can still jump
  jumpBuffer: 0.12, // seconds a press is remembered before landing
  slam: 640,
  maxSpeed: 900,
  groundNy: 0.45,   // contacts steeper than this are walls
  bounce: 0.25,     // restitution on hard wall impacts only
  hardImpact: 380,
  knockVx: 250,
  knockVy: 240,
  stun: 0.4,
  invuln: 1.1,
  stompBounce: 430,
  beetleW: 24, beetleH: 14, beetleDown: 6,
  fallDelay: 0.9,
  bump: 0.6,
};

function newBall(i) {
  const [x, y] = SPAWN[i];
  return {
    x, y, vx: 0, vy: 0,
    ground: null, coyote: 0, jumpBuf: 0, rising: false, slam: false, air: 0,
    keys: 0, prev: 0, stun: 0, invuln: 0, dead: 0,
    cp: 0, fin: false, ft: null, spin: 0, falls: 0, bonks: 0,
  };
}

export function createRace({ players = 2 } = {}) {
  return {
    players,
    tick: 0,
    time: 0,
    clock: -COUNTDOWN_S,
    phase: 'countdown',
    balls: Array.from({ length: players }, (_, i) => newBall(i)),
    beetles: BEETLES.map(() => ({ downUntil: -1 })),
    winner: null,
    endAt: null,
    events: [],
  };
}

export function worldSegments(time) {
  const out = STATIC_SEGMENTS.slice();
  for (const m of MOVERS) out.push(...moverSegments(m, time));
  return out;
}

function collide(b, segs) {
  let ground = null;
  let impact = 0;
  for (const s of segs) {
    if (b.x + BALL_R < s.minX || b.x - BALL_R > s.maxX) continue;
    const ex = s.bx - s.ax; const ey = s.by - s.ay;
    const len2 = ex * ex + ey * ey || 1;
    const t = Math.max(0, Math.min(1, ((b.x - s.ax) * ex + (b.y - s.ay) * ey) / len2));
    const qx = s.ax + ex * t; const qy = s.ay + ey * t;
    let dx = b.x - qx; let dy = b.y - qy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= BALL_R * BALL_R) continue;
    if (s.oneWay) {
      // Shelves only hold you from above: centre on the top side and not moving up through it.
      const side = (b.x - s.ax) * s.nx + (b.y - s.ay) * s.ny;
      if (side < 0 || b.vx * s.nx + b.vy * s.ny > 0) continue;
    }
    let d = Math.sqrt(d2);
    if (d < 1e-6) { dx = s.nx; dy = s.ny; d = 0; } else { dx /= d; dy /= d; }
    b.x += dx * (BALL_R - d); b.y += dy * (BALL_R - d);
    const vn = b.vx * dx + b.vy * dy;
    if (vn < 0) {
      impact = Math.max(impact, -vn);
      const e = -vn > PHYS.hardImpact && dy < PHYS.groundNy ? PHYS.bounce : 0;
      b.vx -= (1 + e) * vn * dx; b.vy -= (1 + e) * vn * dy;
    }
    if (dy > PHYS.groundNy && (!ground || dy > ground.ny)) ground = { nx: dx, ny: dy, mat: s.mat, mover: s.mover ?? null };
  }
  return { ground, impact };
}

function bonk(race, i, hx, scale = 1) {
  const b = race.balls[i];
  if (b.invuln > 0 || b.dead > 0 || b.fin) return;
  const dir = b.x >= hx ? 1 : -1;
  b.vx = dir * PHYS.knockVx * scale;
  b.vy = PHYS.knockVy * scale;
  b.ground = null; b.coyote = 0; b.rising = false; b.slam = false;
  b.stun = PHYS.stun; b.invuln = PHYS.invuln; b.bonks++;
  race.events.push({ type: 'bonk', ball: i, x: b.x, y: b.y });
}

function respawn(race, i) {
  const b = race.balls[i];
  const cp = CHECKPOINTS[b.cp];
  Object.assign(b, { x: cp.x, y: cp.y + BALL_R + 1, vx: 0, vy: 0, ground: null, rising: false, slam: false, stun: 0, invuln: PHYS.invuln, dead: 0 });
  race.events.push({ type: 'respawn', ball: i, cp: b.cp });
}

function jump(race, i) {
  const b = race.balls[i];
  // Mostly upward, tilted a little by the slope you leave from.
  const n = b.ground ?? { nx: 0, ny: 1 };
  let jx = n.nx * 0.35; let jy = n.ny * 0.35 + 0.65;
  const l = Math.hypot(jx, jy); jx /= l; jy /= l;
  const vn = b.vx * jx + b.vy * jy;
  const add = PHYS.jump - Math.max(0, vn);
  b.vx += jx * add; b.vy += jy * add;
  b.ground = null; b.coyote = 0; b.jumpBuf = 0; b.rising = true;
  race.events.push({ type: 'jump', ball: i });
}

function stepBall(race, i, segs, moverDx, control) {
  const b = race.balls[i];
  const keys = control ? b.keys : 0;
  if (b.dead > 0) {
    b.dead -= DT;
    b.vy -= PHYS.gravity * DT; b.x += b.vx * DT; b.y += b.vy * DT;
    if (b.dead <= 0) respawn(race, i);
    return;
  }
  b.stun = Math.max(0, b.stun - DT);
  b.invuln = Math.max(0, b.invuln - DT);
  const canAct = b.stun === 0 && !b.fin;
  const dir = canAct ? ((keys & KEY.RIGHT) ? 1 : 0) - ((keys & KEY.LEFT) ? 1 : 0) : 0;
  const pressed = keys & ~b.prev;
  b.prev = keys;

  if (b.ground?.mover && moverDx[b.ground.mover]) b.x += moverDx[b.ground.mover];

  b.coyote = b.ground ? PHYS.coyote : Math.max(0, b.coyote - DT);
  b.jumpBuf = (pressed & KEY.JUMP) && canAct ? PHYS.jumpBuffer : Math.max(0, b.jumpBuf - DT);
  if (b.jumpBuf > 0 && b.coyote > 0 && canAct) jump(race, i);
  if (b.rising && (!(keys & KEY.JUMP) || b.vy <= 0)) {
    if (b.vy > 0 && !(keys & KEY.JUMP)) b.vy *= PHYS.jumpCut;
    b.rising = false;
  }
  if (!b.ground && canAct && (pressed & KEY.DOWN) && !b.slam) {
    b.slam = true; b.rising = false;
    b.vy = Math.min(b.vy, -PHYS.slam); b.vx *= 0.6;
    race.events.push({ type: 'slam', ball: i });
  }

  const wasGround = !!b.ground;
  const h = DT / SUBSTEPS;
  let landed = 0;
  for (let k = 0; k < SUBSTEPS; k++) {
    if (b.ground) {
      const { nx, ny, mat } = b.ground;
      const tx = ny; const ty = -nx; // tangent pointing right along the surface
      let ts = b.vx * tx + b.vy * ty;
      const vn = b.vx * nx + b.vy * ny;
      ts += dir * PHYS.rollAccel * h;
      const drag = (PHYS.drag[mat] ?? PHYS.drag.wood) + (canAct && (keys & KEY.DOWN) ? PHYS.brakeDrag : 0);
      ts -= ts * drag * h;
      b.vx = tx * ts + nx * vn; b.vy = ty * ts + ny * vn;
    } else {
      if (dir * b.vx < PHYS.runMax) b.vx += dir * PHYS.airAccel * h;
      b.vx -= b.vx * PHYS.airDrag * h;
    }
    b.vy -= PHYS.gravity * h;
    const sp = Math.hypot(b.vx, b.vy);
    if (sp > PHYS.maxSpeed) { b.vx *= PHYS.maxSpeed / sp; b.vy *= PHYS.maxSpeed / sp; }
    b.x += b.vx * h; b.y += b.vy * h;
    const hit = collide(b, segs);
    landed = Math.max(landed, hit.impact);
    b.ground = hit.ground;
  }
  if (b.ground) {
    if (!wasGround && b.air > 0.12) race.events.push({ type: 'land', ball: i, impact: Math.round(landed), slam: b.slam, mat: b.ground.mat });
    b.slam = false; b.air = 0;
  } else b.air += DT;
  b.spin += (b.ground ? (b.vx * b.ground.ny - b.vy * b.ground.nx) : b.vx * 0.3) * DT / BALL_R;

  if (b.y < KILL_Y) {
    b.dead = PHYS.fallDelay; b.falls++;
    b.vx *= 0.2;
    race.events.push({ type: 'fall', ball: i, x: b.x });
  }
}

function overlapCircleRect(cx, cy, r, x0, y0, x1, y1) {
  const qx = Math.max(x0, Math.min(x1, cx)); const qy = Math.max(y0, Math.min(y1, cy));
  return (cx - qx) ** 2 + (cy - qy) ** 2 < r * r;
}

function hazards(race, i) {
  const b = race.balls[i];
  if (b.dead > 0 || b.fin) return;
  const t = race.time;

  BEETLES.forEach((bt, k) => {
    const st = race.beetles[k];
    if (st.downUntil > t) return;
    const x = beetleX(bt, t);
    if (!overlapCircleRect(b.x, b.y, BALL_R, x - PHYS.beetleW / 2, bt.y, x + PHYS.beetleW / 2, bt.y + PHYS.beetleH)) return;
    if (b.slam || (b.vy < -30 && b.y > bt.y + PHYS.beetleH - 2)) {
      st.downUntil = t + PHYS.beetleDown;
      b.vy = PHYS.stompBounce; b.y = bt.y + PHYS.beetleH + BALL_R; b.slam = false; b.ground = null; b.rising = false;
      race.events.push({ type: 'stomp', ball: i, beetle: k, x, y: bt.y });
    } else bonk(race, i, x);
  });

  for (const run of MARBLE_RUNS) {
    for (const m of marblePositions(run, t)) {
      if ((b.x - m.x) ** 2 + (b.y - m.y) ** 2 < (BALL_R + MARBLE_R) ** 2) bonk(race, i, m.x);
    }
  }

  for (const p of PAWS) {
    const s = pawState(p, t);
    if (s.danger && overlapCircleRect(b.x, b.y, BALL_R, p.x - p.w / 2, s.bottom, p.x + p.w / 2, s.bottom + 400)) bonk(race, i, p.x, 1.25);
  }

  for (const sp of SPRINGS) {
    if (b.vy <= 60 && overlapCircleRect(b.x, b.y, BALL_R, sp.x - 14, sp.y, sp.x + 14, sp.y + 8)) {
      b.vy = sp.power; b.vx = Math.max(b.vx, 160);
      b.ground = null; b.coyote = 0; b.rising = false; b.slam = false;
      race.events.push({ type: 'spring', ball: i, spring: sp.id });
    }
  }

  while (b.cp + 1 < CHECKPOINTS.length && b.x >= CHECKPOINTS[b.cp + 1].x && b.y > CHECKPOINTS[b.cp + 1].y - 40) {
    b.cp++;
    race.events.push({ type: 'checkpoint', ball: i, cp: b.cp });
  }

  if (b.x >= DOOR_X) {
    b.fin = true;
    b.ft = Math.max(0, race.clock - (b.x - DOOR_X) / Math.max(b.vx, 1));
    race.events.push({ type: 'finish', ball: i, time: b.ft });
    if (race.winner == null) { race.winner = i; race.events.push({ type: 'winner', ball: i, time: b.ft }); }
  }
}

function bumpBalls(race) {
  const [a, c] = race.balls;
  if (!c || a.dead > 0 || c.dead > 0) return;
  const dx = c.x - a.x; const dy = c.y - a.y;
  const d = Math.hypot(dx, dy);
  if (d >= BALL_R * 2 || d < 1e-6) return;
  const nx = dx / d; const ny = dy / d;
  const push = (BALL_R * 2 - d) / 2;
  a.x -= nx * push; a.y -= ny * push; c.x += nx * push; c.y += ny * push;
  const rv = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
  if (rv >= 0) return;
  const j = -(1 + PHYS.bump) * rv / 2;
  a.vx -= j * nx; a.vy -= j * ny; c.vx += j * nx; c.vy += j * ny;
  if (-rv > 90) race.events.push({ type: 'bump', x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, power: Math.round(-rv) });
}

// Advances one fixed tick. keys[i] is the held-key bitmask for seat i.
export function stepRace(race, keys = []) {
  race.events = [];
  if (race.phase === 'done') return race;
  race.tick++;
  const prevTime = race.time;
  race.time = race.tick * DT;
  race.clock = race.time - COUNTDOWN_S;
  if (race.phase === 'countdown' && race.clock >= 0) {
    race.phase = 'racing';
    race.events.push({ type: 'go' });
  }
  const control = race.phase === 'racing';
  const moverDx = {};
  for (const m of MOVERS) moverDx[m.id] = moverX(m, race.time) - moverX(m, prevTime);
  const segs = worldSegments(race.time);
  race.balls.forEach((b, i) => { b.keys = keys[i] | 0; stepBall(race, i, segs, moverDx, control); });
  bumpBalls(race);
  if (control) race.balls.forEach((_, i) => hazards(race, i));

  if (race.phase === 'racing') {
    const allIn = race.balls.every((b) => b.fin);
    if (allIn) race.endAt = Math.min(race.endAt ?? Infinity, race.clock + END_PAUSE_S);
    else if (race.winner != null && race.endAt == null) race.endAt = race.balls[race.winner].ft + AFTER_WIN_S;
    if (race.endAt != null && race.clock >= race.endAt) { race.phase = 'done'; race.events.push({ type: 'done' }); }
  }
  return race;
}

export function results(race) {
  return race.balls
    .map((b, seat) => ({ seat, time: b.fin ? b.ft : null, falls: b.falls, bonks: b.bonks }))
    .sort((p, q) => (p.time ?? Infinity) - (q.time ?? Infinity) || p.seat - q.seat);
}

export function progressOf(b) {
  return Math.max(0, Math.min(1, b.x / DOOR_X));
}
