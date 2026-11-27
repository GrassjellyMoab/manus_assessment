// The cage, as data. World units are pixels, y points up, 20px = 1 metre on the HUD.
// Everything time-based is a pure function of race time so both views always agree.

export const BALL_R = 9;
export const PX_PER_M = 20;
export const VOID_Y = -420; // terrain is filled down to here
export const KILL_Y = -200; // below this a hamster has fallen into the unknown
export const DOOR_X = 6380;

// Solid terrain: a top outline, filled down to the void. Gaps between pieces are pits.
export const GROUND = [
  { id: 'start', mat: 'wood', pts: [[-300, 0], [520, 0], [520, 28], [720, 28], [780, 12], [960, 12]] },
  { id: 'bedding', mat: 'wood', pts: [[1060, 12], [1500, 12], [1580, -8], [2100, -8]] },
  { id: 'slope', mat: 'wood', pts: [[2860, 0], [3020, 0], [3520, 150], [3720, 150], [3880, 40], [4840, 40]] },
  { id: 'bog', mat: 'bog', pts: [[4840, 40], [5420, 40]] },
  { id: 'final', mat: 'wood', pts: [[5420, 40], [5700, 40]] },
  { id: 'home', mat: 'wood', pts: [[5860, 40], [6800, 40]] },
];

// Floating platforms. oneWay shelves let you jump up through them from below.
export const PLATFORMS = [
  { id: 'shelf1', pts: [[1540, 70], [1960, 70]], thick: 10, oneWay: true },
  { id: 'step1', pts: [[2180, 0], [2290, 0]], thick: 14, oneWay: false },
  { id: 'step2', pts: [[2680, 30], [2780, 30]], thick: 14, oneWay: false },
  { id: 'highroad', pts: [[4880, 230], [5300, 230]], thick: 10, oneWay: true },
];

// Moving platforms: a solid block easing between x0 and x1.
export const MOVERS = [
  { id: 'raft', w: 100, h: 14, y: 10, x0: 2390, x1: 2580, period: 3.2 },
];

// Beetles patrol between x0 and x1 on the surface at y. Jump on them to squash them.
export const BEETLES = [
  { id: 'b1', x0: 1180, x1: 1440, y: 12, speed: 70 },
  { id: 'b2', x0: 1640, x1: 2040, y: -8, speed: 90 },
  { id: 'b3', x0: 5040, x1: 5300, y: 40, speed: 60 },
  { id: 'b4', x0: 6000, x1: 6250, y: 40, speed: 100 },
];

// Cat paws slam down from above on a fixed rhythm. The shadow is the warning.
export const PAWS = [
  { id: 'p1', x: 4100, y: 40, w: 64, period: 2.4, phase: 0 },
  { id: 'p2', x: 4380, y: 40, w: 64, period: 2.4, phase: 0.8 },
  { id: 'p3', x: 4660, y: 40, w: 64, period: 2.4, phase: 1.6 },
];
export const PAW_TIMING = { warn: 0.7, slam: 0.12, hold: 0.45, rise: 0.5 };
export const PAW_RISE_H = 210;

// Marbles roll down the slope toward you, one every period seconds.
export const MARBLE_R = 8;
export const MARBLE_RUNS = [
  { id: 'm1', from: [3520, 150], to: [3020, 0], speed: 230, period: 1.7, phase: 0 },
];

export const SPRINGS = [
  { id: 's1', x: 4790, y: 40, power: 720 },
];

// Respawn flags. Falling into the unknown puts you back at the last flag you passed.
export const CHECKPOINTS = [
  { x: 40, y: 0 },
  { x: 800, y: 12 },
  { x: 1100, y: 12 },
  { x: 2040, y: -8 },
  { x: 2900, y: 0 },
  { x: 3760, y: 130 },
  { x: 5460, y: 40 },
];

export const SIGNS = [
  { x: 400, y: 0, title: 'JUMP', lines: ['P1 W   P2 UP', 'HOLD FOR HIGHER'] },
  { x: 1150, y: 12, title: 'BEETLES', lines: ['LAND ON THEM', 'OR GET BONKED'] },
  { x: 1985, y: -8, title: 'MIND THE GAPS', lines: ['FALL = BACK TO FLAG'] },
  { x: 2965, y: 0, title: 'MARBLE RUN', lines: ['HOP THE MARBLES'] },
  { x: 3930, y: 40, title: 'PAW ALLEY', lines: ['WATCH THE SHADOW', 'S/DOWN = BRAKE'] },
  { x: 4720, y: 40, title: 'SPRING', lines: ['HIT IT: HIGH ROAD', 'MISS IT: BOG'] },
  { x: 5540, y: 40, title: 'FINAL SQUEAK', lines: ['ONE LAST GAP'] },
];

export const SPAWN = [[44, BALL_R], [18, BALL_R]];

// ---------- derived geometry ----------

function seg(a, b, extra) {
  const dx = b[0] - a[0]; const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy) || 1;
  // Left normal of travel: up for floors traced left to right, outward for walls.
  return { ax: a[0], ay: a[1], bx: b[0], by: b[1], nx: -dy / l, ny: dx / l, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), ...extra };
}

function chain(pts, extra) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) out.push(seg(pts[i], pts[i + 1], extra));
  return out;
}

function solidStrip(pts, thick, extra) {
  // Closed loop traced clockwise so every left normal points outward.
  const under = pts.map(([x, y]) => [x, y - thick]).reverse();
  return chain([...pts, ...under, pts[0]], extra);
}

export const STATIC_SEGMENTS = [];
for (const g of GROUND) {
  const first = g.pts[0]; const last = g.pts.at(-1);
  STATIC_SEGMENTS.push(...chain([[first[0], VOID_Y], ...g.pts, [last[0], VOID_Y]], { mat: g.mat }));
}
for (const p of PLATFORMS) {
  if (p.oneWay) STATIC_SEGMENTS.push(...chain(p.pts, { mat: 'shelf', oneWay: true }));
  else STATIC_SEGMENTS.push(...solidStrip(p.pts, p.thick, { mat: 'wood' }));
}

const ease = (u) => 0.5 - 0.5 * Math.cos(u * Math.PI * 2);

export function moverX(m, time) {
  return m.x0 + (m.x1 - m.x0) * ease(((time % m.period) + m.period) % m.period / m.period);
}

export function moverSegments(m, time) {
  const cx = moverX(m, time);
  const l = cx - m.w / 2; const r = cx + m.w / 2;
  return chain([[l, m.y - m.h], [l, m.y], [r, m.y], [r, m.y - m.h], [l, m.y - m.h]], { mat: 'raft', mover: m.id });
}

export function beetleX(b, time) {
  const span = b.x1 - b.x0;
  const d = (time * b.speed) % (span * 2);
  return d < span ? b.x0 + d : b.x1 - (d - span);
}

export function beetleDir(b, time) {
  const span = b.x1 - b.x0;
  return (time * b.speed) % (span * 2) < span ? 1 : -1;
}

// Paw phases within one cycle: idle, warn (shadow grows), slam, hold, rise.
export function pawState(p, time) {
  const T = PAW_TIMING;
  const u = (((time + p.phase) % p.period) + p.period) % p.period;
  let bottom = p.y + PAW_RISE_H; let phase = 'idle'; let k = 0;
  if (u < T.warn) { phase = 'warn'; k = u / T.warn; }
  else if (u < T.warn + T.slam) { phase = 'slam'; k = (u - T.warn) / T.slam; bottom = p.y + PAW_RISE_H * (1 - k); }
  else if (u < T.warn + T.slam + T.hold) { phase = 'hold'; bottom = p.y; }
  else if (u < T.warn + T.slam + T.hold + T.rise) { phase = 'rise'; k = (u - T.warn - T.slam - T.hold) / T.rise; bottom = p.y + PAW_RISE_H * k; }
  return { phase, k, bottom, danger: phase === 'slam' || phase === 'hold' };
}

export function marblePositions(run, time) {
  const [fx, fy] = run.from; const [tx, ty] = run.to;
  const len = Math.hypot(tx - fx, ty - fy);
  const ux = (tx - fx) / len; const uy = (ty - fy) / len;
  // Surface normal pointing up, so marbles ride on top of the slope.
  const [nx, ny] = ux >= 0 ? [-uy, ux] : [uy, -ux];
  const out = [];
  const n = Math.ceil(len / (run.speed * run.period)) + 1;
  const base = (((time + run.phase) % run.period) + run.period) % run.period;
  for (let k = 0; k < n; k++) {
    const s = (base + k * run.period) * run.speed;
    if (s > len) continue;
    out.push({ x: fx + ux * s + nx * MARBLE_R, y: fy + uy * s + ny * MARBLE_R, spin: s / MARBLE_R });
  }
  return out;
}

// Highest walkable surface under x (for cosmetics and the bot), or null over a pit.
export function surfaceBelow(x, y, segments = STATIC_SEGMENTS) {
  let best = null;
  for (const s of segments) {
    if (s.ny < 0.3 || x < s.minX || x > s.maxX || s.bx === s.ax) continue;
    const sy = s.ay + (s.by - s.ay) * ((x - s.ax) / (s.bx - s.ax));
    if (sy <= y + 4 && (best == null || sy > best)) best = sy;
  }
  return best;
}
