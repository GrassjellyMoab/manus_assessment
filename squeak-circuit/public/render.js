import {
  GROUND, PLATFORMS, MOVERS, BEETLES, PAWS, MARBLE_RUNS, MARBLE_R, SPRINGS, CHECKPOINTS, SIGNS,
  BALL_R, DOOR_X, VOID_Y, PX_PER_M, moverX, beetleX, beetleDir, pawState, marblePositions,
} from '/shared/level.js';
import { KEY, PHYS } from '/shared/sim.js';
import { drawText, drawTextCentered, textWidth, hamsterSprite, COATS, hash } from './art.js';

export const W = 640;
export const H = 360;
export const GAP = 6;
const SPLIT_H = (H - GAP) / 2; // 177
const TOP_SPEED = 500;
const DOOR_Y = 40;
const TOTAL_M = Math.round(DOOR_X / PX_PER_M);
const INK = '#1b1426';

// Layouts: solo gets the whole screen, zoomed in a little; versus stacks P1 over P2.
export const LAYOUTS = {
  1: [{ seat: 0, top: 0, h: H, zoom: 1.5, label: 'TIME TRIAL' }],
  2: [{ seat: 0, top: 0, h: SPLIT_H, zoom: 1, label: 'P1 WASD' }, { seat: 1, top: SPLIT_H + GAP, h: SPLIT_H, zoom: 1, label: 'P2 ARROWS' }],
};

const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

export class Renderer {
  constructor(canvas) {
    this.ctx = canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.time = 0;
    this.vw = W;
    this.resetRace();
  }

  resetRace() {
    this.cams = [{ init: false, x: 0, y: 0 }, { init: false, x: 0, y: 0 }];
    this.trails = [[], []];
    this.particles = [];
    this.popups = [];
    this.flash = [0, 0];
    this.shake = [0, 0];
    this.springHit = {};
  }

  // Cosmetic reactions to sim events.
  onEvent(e, race) {
    const b = e.ball != null ? race.balls[e.ball] : null;
    const coat = e.ball != null ? COATS[e.ball] : null;
    switch (e.type) {
      case 'land': {
        const bog = e.mat === 'bog';
        const n = Math.min(18, 3 + Math.round(e.impact / 40));
        this.burst(b.x, b.y - BALL_R, bog ? n + 6 : n, bog ? ['#e8c98a', '#c79a5b', '#fff1cf'] : ['#f6e2b8', '#d8b98a'], bog ? 120 : 70 + e.impact * 0.1);
        if (e.slam) this.shake[e.ball] = 0.18;
        break;
      }
      case 'jump': this.burst(b.x, b.y - BALL_R, 4, ['#f6e2b8'], 50); break;
      case 'bonk':
        this.burst(e.x, e.y, 12, ['#ffffff', '#ffd23f', coat.rim], 150);
        this.popup(e.x, e.y + 22, 'BONK!', '#ff8f3f');
        this.flash[e.ball] = 0.25; this.shake[e.ball] = 0.25;
        break;
      case 'stomp':
        this.burst(e.x, e.y + 8, 14, ['#3a7a4e', '#9be37a', '#ffffff'], 140);
        this.popup(e.x, e.y + 30, 'SQUISH!', '#9be37a');
        break;
      case 'spring':
        this.springHit[e.spring] = this.time;
        this.burst(b.x, b.y - BALL_R, 10, ['#ffd23f', '#ffffff'], 130);
        this.popup(b.x, b.y + 30, 'BOING!', '#ffd23f');
        break;
      case 'checkpoint':
        this.burst(CHECKPOINTS[e.cp].x, CHECKPOINTS[e.cp].y + 32, 10, [coat.rim, '#ffffff'], 90);
        this.popup(CHECKPOINTS[e.cp].x, CHECKPOINTS[e.cp].y + 48, 'FLAG', coat.rim);
        break;
      case 'fall': this.popup(e.x, -40, 'FELL!', '#c58bff'); break;
      case 'respawn': this.burst(b.x, b.y, 14, ['#ffffff', coat.rim], 90); this.flash[e.ball] = 0.35; break;
      case 'bump': this.burst(e.x, e.y, 6, ['#ffffff'], 90); break;
      case 'finish': this.burst(b.x, b.y, 40, ['#ff5d73', '#ffd23f', '#3ee0a1', '#59a5ff', '#ffffff'], 260); break;
      default: break;
    }
  }

  burst(x, y, n, colors, speed) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.8 + speed * 0.4, life: 0.5 + Math.random() * 0.5, c: colors[i % colors.length], sz: 1 + (Math.random() * 2) | 0 });
    }
  }

  popup(x, y, text, color) { this.popups.push({ x, y, text, color, life: 1 }); }

  // opts: { keys: per-seat held bits, ghost: [x,y] | null, best: seconds | null }
  frame(race, opts, dt) {
    const ctx = this.ctx;
    this.time += dt;
    ctx.fillStyle = INK;
    ctx.fillRect(0, 0, W, H);
    if (!race) { this.attract(); return; }

    this.trailTick(race);
    this.stepFx(dt);
    const layout = LAYOUTS[race.players];
    layout.forEach((view, vi) => {
      const b = race.balls[view.seat];
      const cam = this.cams[vi];
      const z = view.zoom;
      this.vw = W / z;
      const vh = view.h / z;
      this.follow(cam, b, vh, dt);
      const sh = this.shake[view.seat] > 0 ? Math.round((hash(Math.floor(this.time * 60)) - 0.5) * 6 * this.shake[view.seat] / 0.25) : 0;
      ctx.save();
      ctx.beginPath(); ctx.rect(0, view.top, W, view.h); ctx.clip();
      ctx.translate(0, view.top);
      ctx.save(); ctx.scale(z, z);
      this.world({ x: cam.x + sh, y: cam.y }, vh, race, view.seat, opts);
      ctx.restore();
      this.vw = W;
      this.hud(view, race, opts, cam, z);
      if (this.flash[view.seat] > 0) {
        ctx.fillStyle = `rgba(255,255,255,${this.flash[view.seat].toFixed(3)})`;
        ctx.fillRect(0, 0, W, view.h);
      }
      ctx.restore();
    });
    this.flash = this.flash.map((f) => Math.max(0, f - dt * 1.5));
    this.shake = this.shake.map((f) => Math.max(0, f - dt));
    this.minimap(race, race.players === 2 ? SPLIT_H : H - GAP);
  }

  attract() {
    // Menu backdrop: a slow pan along the empty cage with every hazard running.
    const span = DOOR_X + 300;
    const x = (this.time * 80) % span - 200;
    const fake = { time: this.time, balls: [], beetles: BEETLES.map(() => ({ downUntil: -1 })), players: 0, winner: null };
    this.vw = W;
    this.world({ x, y: 90 }, H, fake, -1, {});
  }

  follow(cam, b, h, dt) {
    if (b.dead > 0 && cam.init) return; // hold the shot while the hamster drops into the unknown
    // Vertical framing hangs off the last floor you stood on, so a hop doesn't drag the floor off screen.
    if (b.ground || !cam.init) cam.anchor = b.y;
    else if (b.y > cam.anchor + h * 0.3) cam.anchor = b.y - h * 0.3;
    else if (b.y < cam.anchor - 30 && b.y > -60) cam.anchor = b.y + 30;
    const lead = Math.max(-60, Math.min(140, b.vx * 0.45));
    const tx = b.x + lead - this.vw / 2;
    const ty = cam.anchor + h * 0.16;
    if (!cam.init || Math.abs(tx - cam.x) > 400) { cam.x = tx; cam.y = ty; cam.init = true; return; }
    cam.x += (tx - cam.x) * (1 - Math.exp(-dt * 5));
    cam.y += (ty - cam.y) * (1 - Math.exp(-dt * 3.5));
  }

  // ----- world -----

  world(cam, h, race, seat, opts) {
    const ctx = this.ctx;
    const sx = (x) => Math.round(x - cam.x);
    const sy = (y) => Math.round(h / 2 - (y - cam.y));
    const vis = (x0, x1) => x1 > cam.x - 40 && x0 < cam.x + this.vw + 40;
    const t = race.time;
    this.background(cam, h);
    this.pits(sx, sy, vis, h);
    this.signs(sx, sy, vis);
    this.checkpoints(sx, sy, vis, race, seat);
    this.door(sx, sy, h);
    for (const g of GROUND) if (vis(g.pts[0][0], g.pts.at(-1)[0])) this.ground(g, sx, sy);
    for (const p of PLATFORMS) if (vis(p.pts[0][0], p.pts.at(-1)[0])) this.platform(p, sx, sy);
    for (const m of MOVERS) this.mover(m, moverX(m, t), sx, sy);
    this.unknown(sy, h);
    for (const sp of SPRINGS) if (vis(sp.x - 20, sp.x + 20)) this.spring(sp, sx, sy);
    BEETLES.forEach((bt, k) => { const x = beetleX(bt, t); if (vis(x - 20, x + 20)) this.beetle(bt, x, beetleDir(bt, t), race.beetles[k].downUntil - t, sx, sy); });
    for (const run of MARBLE_RUNS) for (const m of marblePositions(run, t)) if (vis(m.x - 10, m.x + 10)) this.marble(m, sx, sy);
    if (opts.ghost) this.ghost(opts.ghost, sx, sy);
    this.drawParticles(sx, sy);
    race.balls.forEach((b, i) => this.ball(b, i, sx, sy, race, opts));
    for (const p of PAWS) if (vis(p.x - 50, p.x + 50)) this.paw(p, pawState(p, t), sx, sy);
    this.drawPopups(sx, sy);
  }

  background(cam, h) {
    const ctx = this.ctx;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#ffe6b8'); g.addColorStop(1, '#f2c286');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.vw, h);
    ctx.fillStyle = 'rgba(214,140,90,0.35)';
    const px = cam.x * 0.2; const py = cam.y * 0.2;
    for (let x = -((px % 40) + 40); x < this.vw + 40; x += 40) for (let y = ((py % 40) + 40) % 40 - 40; y < h + 40; y += 40) {
      ctx.fillRect(Math.round(x), Math.round(y), 3, 3);
      ctx.fillRect(Math.round(x + 20), Math.round(y + 20), 2, 2);
    }
    const pm = 0.45;
    for (let i = 0; i < 9; i++) {
      const wx = i * 900 + 300 - cam.x * pm;
      const wy = h / 2 - (220 - cam.y) * pm;
      if (wx < -200 || wx > this.vw + 200) continue;
      if (i % 2 === 0) this.wheel(wx, wy + 30, 90);
      else this.bottle(wx, wy - 40);
    }
    const pb = 0.7;
    ctx.fillStyle = 'rgba(96,104,128,0.5)';
    const off = ((cam.x * pb) % 22 + 22) % 22;
    for (let x = -off; x < this.vw; x += 22) ctx.fillRect(Math.round(x), 0, 2, h);
    ctx.fillStyle = 'rgba(96,104,128,0.35)';
    const yo = ((cam.y * pb) % 90 + 90) % 90;
    for (let y = yo - 90; y < h; y += 90) ctx.fillRect(0, Math.round(y), this.vw, 3);
  }

  wheel(cx, cy, r) {
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(232,120,96,0.35)'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 + this.time * 0.3;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(160,90,70,0.35)'; ctx.fillRect(cx - 4, cy, 8, 200);
  }

  bottle(cx, cy) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(120,200,240,0.35)'; ctx.fillRect(cx - 22, cy - 80, 44, 110);
    ctx.fillStyle = 'rgba(80,150,220,0.35)'; ctx.fillRect(cx - 22, cy - 20, 44, 50);
    ctx.fillStyle = 'rgba(90,96,120,0.45)'; ctx.fillRect(cx - 4, cy + 30, 8, 36);
  }

  ground(g, sx, sy) {
    const ctx = this.ctx;
    const bog = g.mat === 'bog';
    const pts = g.pts;
    ctx.beginPath();
    ctx.moveTo(sx(pts[0][0]), sy(VOID_Y));
    for (const [x, y] of pts) ctx.lineTo(sx(x), sy(y));
    ctx.lineTo(sx(pts.at(-1)[0]), sy(VOID_Y));
    ctx.closePath();
    ctx.fillStyle = bog ? '#7b4a22' : '#c98b4f'; ctx.fill();
    // Strata so solid ground reads as a mass, not a line.
    ctx.save(); ctx.clip();
    ctx.fillStyle = bog ? 'rgba(0,0,0,0.12)' : 'rgba(122,74,38,0.35)';
    for (let k = 1; k < 8; k++) {
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, ay] = pts[i]; const [bx] = pts[i + 1];
        ctx.fillRect(sx(ax), sy(ay - k * 18), sx(bx) - sx(ax), 2);
      }
    }
    ctx.restore();
    ctx.strokeStyle = '#4a2a14'; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y) + 2) : ctx.moveTo(sx(x), sy(y) + 2)));
    ctx.strokeStyle = bog ? '#e8c98a' : '#f3c27a'; ctx.lineWidth = 3; ctx.stroke();
    if (bog) {
      // Fluffy shavings heaped on top: you sink in and slow down.
      const [x0] = pts[0]; const [x1, y1] = pts.at(-1);
      for (let x = x0; x < x1; x += 7) {
        const hh = hash(x);
        ctx.fillStyle = hh > 0.5 ? '#fff1cf' : '#e0b878';
        ctx.fillRect(sx(x), sy(y1 + 2 + hh * 5), 4, 2);
      }
    }
  }

  platform(p, sx, sy) {
    const ctx = this.ctx;
    const [[x0, y], [x1]] = p.pts;
    if (p.oneWay) {
      // A thin shelf on brackets: you can hop up through it.
      ctx.fillStyle = '#5a3a20';
      for (let x = x0 + 20; x < x1; x += 120) {
        ctx.fillRect(sx(x), sy(y) + 4, 3, 14);
        ctx.fillRect(sx(x), sy(y) + 15, 10, 3);
      }
      ctx.fillStyle = '#e0a45e'; ctx.fillRect(sx(x0), sy(y), sx(x1) - sx(x0), 6);
      ctx.fillStyle = '#f7d08c'; ctx.fillRect(sx(x0), sy(y), sx(x1) - sx(x0), 2);
      ctx.strokeStyle = '#4a2a14'; ctx.lineWidth = 1; ctx.strokeRect(sx(x0) + 0.5, sy(y) + 0.5, sx(x1) - sx(x0) - 1, 6);
    } else {
      this.block(sx(x0), sy(y), sx(x1) - sx(x0), p.thick, '#b07a44', '#f3c27a');
    }
  }

  block(x, y, w, h, fill, edge) {
    const ctx = this.ctx;
    ctx.fillStyle = fill; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = edge; ctx.fillRect(x, y, w, 3);
    ctx.strokeStyle = '#4a2a14'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
  }

  mover(m, cx, sx, sy) {
    const x = sx(cx - m.w / 2); const y = sy(m.y);
    if (x > this.vw + 20 || x + m.w < -20) return;
    this.block(x, y, m.w, m.h, '#3a8fd0', '#bfe6ff');
    const ctx = this.ctx;
    ctx.fillStyle = '#ffd23f';
    for (let i = 8; i < m.w - 4; i += 16) ctx.fillRect(x + i, y + 6, 6, 4);
  }

  unknown(sy, h) {
    // Below the cage floor is the unknown: the pits fade to black and swallow you.
    const ctx = this.ctx;
    const y0 = sy(-14); const y1 = sy(-130);
    if (y0 >= h) return;
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, 'rgba(13,8,21,0)'); g.addColorStop(1, 'rgba(13,8,21,1)');
    ctx.fillStyle = g; ctx.fillRect(0, y0, this.vw, Math.max(0, y1 - y0));
    ctx.fillStyle = '#0d0815'; ctx.fillRect(0, y1, this.vw, Math.max(0, h - y1));
    for (let i = 0; i < 30; i++) {
      const x = (hash(i) * this.vw + this.time * (8 + hash(i + 50) * 12)) % this.vw;
      const y = y1 + hash(i + 99) * 160 + Math.sin(this.time + i) * 6 - 40;
      ctx.fillStyle = `rgba(160,110,255,${(0.15 + 0.25 * hash(i + 7)).toFixed(2)})`;
      ctx.fillRect(Math.round(x), Math.round(y), 2, 2);
    }
  }

  // Gaps between ground pieces are shafts into the unknown: they go dark within a few metres.
  pits(sx, sy, vis, h) {
    const ctx = this.ctx;
    for (let i = 0; i < GROUND.length - 1; i++) {
      const [ax, ay] = GROUND[i].pts.at(-1); const [bx, by] = GROUND[i + 1].pts[0];
      if (bx <= ax || !vis(ax, bx)) continue;
      const top = sy(Math.min(ay, by) - 6); const deep = sy(Math.min(ay, by) - 70);
      const g = ctx.createLinearGradient(0, top, 0, deep);
      g.addColorStop(0, 'rgba(13,8,21,0)'); g.addColorStop(1, 'rgba(13,8,21,1)');
      ctx.fillStyle = g; ctx.fillRect(sx(ax), top, sx(bx) - sx(ax), deep - top);
      ctx.fillStyle = '#0d0815'; ctx.fillRect(sx(ax), deep, sx(bx) - sx(ax), Math.max(0, h - deep));
      const span = bx - ax;
      for (let k = 0; k < 10; k++) {
        const x = ax + (((hash(i * 31 + k) * span + this.time * 10 * (hash(k) - 0.5)) % span) + span) % span;
        const y = deep + 6 + hash(i * 17 + k) * 80 + Math.sin(this.time * 2 + k) * 4;
        ctx.fillStyle = `rgba(160,110,255,${(0.25 + 0.35 * hash(k + i)).toFixed(2)})`;
        ctx.fillRect(sx(x), Math.round(y), 2, 2);
      }
    }
  }

  spring(sp, sx, sy) {
    const ctx = this.ctx;
    const since = this.time - (this.springHit[sp.id] ?? -9);
    const squash = since < 0.25 ? Math.round(6 * (1 - since / 0.25)) : 0;
    const x = sx(sp.x); const base = sy(sp.y);
    ctx.fillStyle = '#5a6078'; ctx.fillRect(x - 14, base - 3, 28, 3);
    ctx.fillStyle = '#c9cede';
    const top = base - 12 + squash;
    for (let yy = base - 4; yy > top; yy -= 3) ctx.fillRect(x - 9, yy, 18, 1);
    ctx.fillStyle = '#d0493a'; ctx.fillRect(x - 14, top - 4, 28, 5);
    ctx.fillStyle = '#ff8f7a'; ctx.fillRect(x - 14, top - 4, 28, 1);
    if (Math.floor(this.time * 3) % 2 === 0) drawTextCentered(ctx, '^', x, top - 12, 1, '#d0493a', null);
  }

  beetle(bt, x, dir, downLeft, sx, sy) {
    const ctx = this.ctx;
    const px = sx(x); const py = sy(bt.y);
    const W2 = PHYS.beetleW / 2;
    if (downLeft > 0) {
      if (downLeft < 1 && Math.floor(this.time * 10) % 2 === 0) return; // flickers just before it pops back up
      ctx.fillStyle = '#244a30'; ctx.fillRect(px - W2 - 2, py - 4, PHYS.beetleW + 4, 4);
      ctx.fillStyle = '#9be37a'; ctx.fillRect(px - 4, py - 4, 2, 1); ctx.fillRect(px + 3, py - 4, 2, 1);
      return;
    }
    const step = Math.floor(this.time * 10 + x * 0.1) % 2;
    ctx.fillStyle = INK;
    for (let i = -1; i <= 1; i++) ctx.fillRect(px + i * 7 + (step ? 1 : -1), py - 3, 2, 3);
    ctx.fillStyle = '#2d5a3a';
    ctx.beginPath(); ctx.ellipse(px, py - 8, W2, 7, 0, Math.PI, 0); ctx.fill();
    ctx.fillRect(px - W2, py - 8, PHYS.beetleW, 5);
    ctx.fillStyle = '#5fa36a'; ctx.fillRect(px - 6, py - 13, 6, 2);
    ctx.fillStyle = INK; ctx.fillRect(px, py - 14, 1, 11);
    // Head and eyes face the way it walks.
    const hx = px + dir * (W2 + 1);
    ctx.fillStyle = '#1e3a27'; ctx.fillRect(hx - 3, py - 9, 6, 6);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(hx + dir * 1 - 1, py - 8, 2, 2);
    ctx.fillStyle = INK; ctx.fillRect(hx + dir * 2 - (dir > 0 ? 1 : 0), py - 8, 1, 1);
    ctx.fillRect(hx + dir * 3, py - 12, 1, 3);
  }

  marble(m, sx, sy) {
    const ctx = this.ctx;
    const x = sx(m.x); const y = sy(m.y);
    ctx.fillStyle = '#5fb4ff';
    ctx.beginPath(); ctx.arc(x, y, MARBLE_R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#1f4f8a'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = '#ff5d73';
    for (let k = 0; k < 2; k++) {
      const a = m.spin + k * Math.PI;
      ctx.fillRect(Math.round(x + Math.cos(a) * 4) - 1, Math.round(y + Math.sin(a) * 4) - 1, 3, 3);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(x - 4, y - 5, 3, 2);
  }

  paw(p, s, sx, sy) {
    const ctx = this.ctx;
    const x = sx(p.x); const ground = sy(p.y);
    // Shadow: grows during the warning, the cue for when to go.
    const k = s.phase === 'warn' ? s.k : s.danger ? 1 : s.phase === 'rise' ? 1 - s.k : 0;
    const sw = Math.round(p.w * (0.3 + 0.7 * k));
    ctx.fillStyle = `rgba(27,20,38,${(0.15 + 0.45 * k).toFixed(2)})`;
    ctx.beginPath(); ctx.ellipse(x, ground + 1, sw / 2, 4, 0, 0, Math.PI * 2); ctx.fill();
    if (s.phase === 'warn' && Math.floor(this.time * 8) % 2 === 0) drawTextCentered(ctx, '!', x, ground - 34, 3, '#d0493a', INK);
    const bottom = sy(s.bottom);
    if (bottom < -10) return;
    const wob = s.phase === 'warn' ? Math.round(Math.sin(this.time * 40) * 2) : 0;
    // Leg reaching down from above, tabby stripes.
    ctx.fillStyle = '#e8952e'; ctx.fillRect(x - 18 + wob, -2, 36, bottom - 18);
    ctx.fillStyle = '#b8681c';
    for (let y = bottom - 40; y > -20; y -= 16) ctx.fillRect(x - 18 + wob, y, 36, 5);
    ctx.fillStyle = '#5a2b10'; ctx.fillRect(x - 19 + wob, -2, 2, bottom - 18); ctx.fillRect(x + 17 + wob, -2, 2, bottom - 18);
    // Paw pad with toes and claws.
    const pw = p.w; const px = x - pw / 2 + wob;
    ctx.fillStyle = '#f2a54a'; ctx.fillRect(px, bottom - 22, pw, 20);
    ctx.fillStyle = '#5a2b10'; ctx.strokeStyle = '#5a2b10'; ctx.lineWidth = 2; ctx.strokeRect(px, bottom - 22, pw, 20);
    for (let i = 0; i < 4; i++) {
      const tx = px + 4 + i * (pw - 8) / 4;
      ctx.fillStyle = '#ff9db0'; ctx.fillRect(tx + 2, bottom - 4, (pw - 8) / 4 - 4, 4);
      if (s.danger) { ctx.fillStyle = '#ffffff'; ctx.fillRect(tx + 5, bottom, 2, 4); }
    }
  }

  checkpoints(sx, sy, vis, race, seat) {
    const ctx = this.ctx;
    CHECKPOINTS.forEach((cp, i) => {
      if (i === 0 || !vis(cp.x - 10, cp.x + 20)) return;
      const x = sx(cp.x); const y = sy(cp.y);
      const got = seat >= 0 && race.balls[seat]?.cp >= i;
      ctx.fillStyle = '#6a7390'; ctx.fillRect(x, y - 34, 2, 34);
      const wave = Math.round(Math.sin(this.time * 6 + i) * 1.5);
      ctx.fillStyle = got ? COATS[seat].rim : '#a59fb6';
      const fy = got ? y - 34 : y - 16;
      ctx.beginPath(); ctx.moveTo(x + 2, fy); ctx.lineTo(x + 16, fy + 5 + wave); ctx.lineTo(x + 2, fy + 10); ctx.closePath(); ctx.fill();
    });
  }

  signs(sx, sy, vis) {
    const ctx = this.ctx;
    for (const s of SIGNS) {
      if (!vis(s.x - 80, s.x + 80)) continue;
      const bx = sx(s.x); const by = sy(s.y);
      ctx.fillStyle = '#5a3a20'; ctx.fillRect(bx - 1, by - 46, 3, 46);
      const w = Math.max(textWidth(s.title, 1), ...s.lines.map((l) => textWidth(l, 1))) + 10;
      const hgt = 15 + s.lines.length * 7;
      ctx.fillStyle = '#ffd23f'; ctx.fillRect(bx - w / 2, by - 46 - hgt, w, hgt);
      ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.strokeRect(bx - w / 2, by - 46 - hgt, w, hgt);
      drawTextCentered(ctx, s.title, bx, by - 42 - hgt, 1, '#d0493a', null);
      s.lines.forEach((l, i) => drawTextCentered(ctx, l, bx, by - 33 - hgt + i * 7, 1, INK, null));
    }
  }

  door(sx, sy, h) {
    const ctx = this.ctx;
    const x = sx(DOOR_X); const y = sy(DOOR_Y);
    if (x < -200 || x > this.vw + 300) return;
    const g = ctx.createLinearGradient(x, 0, x + 220, 0);
    g.addColorStop(0, 'rgba(255,255,220,0.95)'); g.addColorStop(1, 'rgba(160,230,255,0.95)');
    ctx.fillStyle = g; ctx.fillRect(x, y - 400, 1400, 400);
    ctx.fillStyle = '#6a7390'; ctx.fillRect(x - 6, y - 240, 8, 240); ctx.fillRect(x - 6, y - 244, 150, 8);
    ctx.strokeStyle = '#6a7390'; ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(x + 4 + i * 6, y - 236 + i * 3); ctx.lineTo(x + 4 + i * 6, y - 20 - i * 3); ctx.stroke(); }
    for (let i = 0; i < 12; i++) { ctx.fillStyle = i % 2 ? INK : '#ffffff'; ctx.fillRect(x - 2, y - 6 - i * 6, 4, 6); }
    drawText(ctx, 'EXIT', x + 30, y - 120, 2, '#3ee0a1', INK);
  }

  ghost(g, sx, sy) {
    const ctx = this.ctx;
    const x = sx(g[0]); const y = sy(g[1]);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.arc(x, y, BALL_R, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    drawTextCentered(ctx, 'BEST', x, y - BALL_R - 8, 1, 'rgba(255,255,255,0.7)', null);
  }

  ball(b, seat, sx, sy, race, opts) {
    const ctx = this.ctx;
    const coat = COATS[seat];
    const speed = Math.hypot(b.vx, b.vy);
    const sp = Math.min(1, speed / TOP_SPEED);
    const trail = this.trails[seat];
    for (let i = 0; i < trail.length; i++) {
      const u = i / trail.length;
      const [r, g, bl] = coat.trail;
      ctx.fillStyle = `rgba(${r},${g},${bl},${(u * 0.5 * sp).toFixed(3)})`;
      const s = Math.max(1, Math.round(BALL_R * 1.4 * u * sp));
      ctx.fillRect(sx(trail[i][0]) - s / 2, sy(trail[i][1]) - s / 2, s, s);
    }
    if (b.invuln > 0 && !b.dead && Math.floor(this.time * 16) % 2 === 0) return; // blink while safe
    const x = sx(b.x); const y = sy(b.y);
    ctx.fillStyle = coat.ball;
    ctx.beginPath(); ctx.arc(x, y, BALL_R, 0, Math.PI * 2); ctx.fill();

    const keys = opts.keys?.[seat] ?? b.keys;
    let pose;
    if (b.fin) pose = race.players === 1 || race.winner === seat ? 'cheer' : 'sad';
    else if (b.dead > 0) pose = 'sad';
    else if (b.stun > 0) pose = 'dizzy';
    else if (!b.ground) pose = 'air';
    else if (keys & KEY.DOWN) pose = 'tuck';
    else pose = Math.floor(b.spin * 1.5) % 2 ? 'run1' : 'run0';
    const bob = pose.startsWith('run') && Math.abs(b.vx) > 20 ? (Math.floor(b.spin * 1.5) % 2) : 0;
    ctx.drawImage(hamsterSprite(pose, coat), x - 6, y - 6 + bob);

    ctx.strokeStyle = coat.rim; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, BALL_R, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    for (let k = 0; k < 3; k++) {
      const a = -b.spin + k * (Math.PI * 2 / 3);
      ctx.fillRect(Math.round(x + Math.cos(a) * (BALL_R - 2)) - 1, Math.round(y + Math.sin(a) * (BALL_R - 2)) - 1, 2, 2);
    }
    ctx.fillStyle = `rgba(255,255,255,${(0.5 + 0.5 * sp).toFixed(2)})`;
    ctx.fillRect(x - 5, y - 6, 3, 2); ctx.fillRect(x - 6, y - 4, 2, 2);
    if (b.stun > 0) {
      for (let k = 0; k < 3; k++) {
        const a = this.time * 8 + k * 2.1;
        ctx.fillStyle = '#ffd23f'; ctx.fillRect(Math.round(x + Math.cos(a) * 10) - 1, Math.round(y - 14 + Math.sin(a) * 3), 2, 2);
      }
    }
    if (race.players === 2) drawTextCentered(ctx, coat.name, x, y - BALL_R - 9, 1, coat.rim);
  }

  stepFx(dt) {
    for (const p of this.particles) { p.vy -= 500 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const p of this.popups) { p.y += 30 * dt; p.life -= dt * 0.9; }
    this.popups = this.popups.filter((p) => p.life > 0);
  }

  drawParticles(sx, sy) {
    for (const p of this.particles) { this.ctx.fillStyle = p.c; this.ctx.fillRect(sx(p.x), sy(p.y), p.sz, p.sz); }
  }

  drawPopups(sx, sy) {
    for (const p of this.popups) {
      if (p.life < 0.3 && Math.floor(this.time * 20) % 2) continue;
      drawTextCentered(this.ctx, p.text, sx(p.x), sy(p.y), 2, p.color, INK);
    }
  }

  // ----- HUD -----

  hud(view, race, opts, cam, z) {
    const ctx = this.ctx;
    const h = view.h;
    const seat = view.seat;
    const b = race.balls[seat];
    const coat = COATS[seat];
    const versus = race.players === 2;
    const rival = versus ? race.balls[1 - seat] : null;

    ctx.fillStyle = 'rgba(27,20,38,0.78)'; ctx.fillRect(4, 4, 112, 31);
    if (versus) {
      const ahead = b.fin && rival.fin ? b.ft <= rival.ft : b.fin ? true : rival.fin ? false : b.x >= rival.x;
      drawText(ctx, ahead ? '1ST' : '2ND', 8, 8, 2, ahead ? '#ffd23f' : '#c9c3d6');
      drawText(ctx, view.label, 40, 9, 1, coat.rim);
    } else {
      drawText(ctx, view.label, 8, 8, 1, '#ffd23f');
    }
    const m = Math.min(TOTAL_M, Math.max(0, Math.round(b.x / PX_PER_M)));
    drawText(ctx, `${m}M / ${TOTAL_M}M`, versus ? 40 : 8, 17, 1, '#fff');
    drawText(ctx, `FALLS ${b.falls}  BONKS ${b.bonks}`, 8, 26, 1, '#c9c3d6');

    const t = Math.max(0, b.fin ? b.ft : race.clock);
    const rows = opts.best != null && !versus ? 2 : 1;
    ctx.fillStyle = 'rgba(27,20,38,0.78)'; ctx.fillRect(W - 84, 4, 80, 8 + rows * 9);
    drawText(ctx, fmt(t), W - 80, 8, 1, '#fff');
    if (rows === 2) drawText(ctx, `BEST ${fmt(opts.best)}`, W - 80, 17, 1, '#3ee0a1');

    if (versus && !b.fin) {
      const rx = (rival.x - cam.x) * z;
      if (rx < 0 || rx > W) {
        const right = rx > W;
        const gap = Math.round(Math.abs(rival.x - b.x) / PX_PER_M);
        const ry = Math.max(40, Math.min(h - 20, h / 2 - (rival.y - cam.y) * z));
        const ax = right ? W - 12 : 12;
        ctx.fillStyle = COATS[1 - seat].rim;
        for (let i = 0; i < 5; i++) ctx.fillRect(right ? ax - i : ax + i - 4, ry - 4 + i, 4, Math.max(1, 9 - i * 2));
        drawText(ctx, `${gap}M`, right ? ax - 26 : ax + 6, ry - 2, 1, COATS[1 - seat].rim);
      }
    }

    if (b.dead > 0) drawTextCentered(ctx, 'INTO THE UNKNOWN...', W / 2, h / 2 + 30, 1, '#c58bff', INK);

    if (race.phase === 'countdown') {
      const n = Math.ceil(-race.clock);
      const frac = -race.clock - Math.floor(-race.clock);
      const s = 6 + Math.round(frac * 3);
      drawTextCentered(ctx, String(Math.max(1, n)), W / 2, h / 2 - s * 2.5, s, '#ffd23f', INK);
      const hint = !versus ? 'A/D OR ARROWS ROLL   W/UP JUMP   S/DOWN SLAM' : seat === 0 ? 'A/D ROLL  W JUMP  S SLAM' : 'ARROWS ROLL  UP JUMP  DOWN SLAM';
      drawTextCentered(ctx, hint, W / 2, h / 2 + 28, 1, INK, null);
    } else if (race.clock < 0.8 && race.phase === 'racing') {
      drawTextCentered(ctx, 'GO!', W / 2, h / 2 - 20, 8, '#3ee0a1', INK);
    }

    if (b.fin) {
      const won = !versus || race.winner === seat;
      ctx.fillStyle = 'rgba(27,20,38,0.7)'; ctx.fillRect(0, h / 2 - 22, W, 40);
      const title = !versus ? 'OUT THE DOOR!' : won ? 'SQUEAKTACULAR! YOU WIN' : 'OUT THE DOOR - 2ND';
      drawTextCentered(ctx, title, W / 2, h / 2 - 16, 2, won ? '#ffd23f' : '#c9c3d6');
      drawTextCentered(ctx, `${b.ft.toFixed(2)}S`, W / 2, h / 2 + 2, 2, '#fff');
    } else if (versus && race.winner != null) {
      drawTextCentered(ctx, `${COATS[race.winner].name} IS OUT! FINISH IT`, W / 2, 34, 1, '#ff8f3f');
    }
  }

  // The divider (or a strip at the bottom in solo) doubles as a course map.
  minimap(race, y) {
    const ctx = this.ctx;
    ctx.fillStyle = INK; ctx.fillRect(0, y, W, GAP);
    ctx.fillStyle = '#3a2f4d'; ctx.fillRect(20, y + 2, W - 40, 2);
    const at = (x) => 20 + Math.round((W - 40) * Math.min(1, Math.max(0, x / DOOR_X)));
    for (let i = 0; i < GROUND.length - 1; i++) {
      const a = GROUND[i].pts.at(-1)[0]; const b = GROUND[i + 1].pts[0][0];
      if (b > a) { ctx.fillStyle = '#0d0815'; ctx.fillRect(at(a), y + 1, Math.max(2, at(b) - at(a)), 4); }
    }
    CHECKPOINTS.forEach((cp, i) => { if (i) { ctx.fillStyle = '#a59fb6'; ctx.fillRect(at(cp.x), y + 1, 1, 4); } });
    ctx.fillStyle = '#3ee0a1'; ctx.fillRect(W - 21, y, 2, GAP);
    race.balls.forEach((b, i) => { ctx.fillStyle = COATS[i].rim; ctx.fillRect(at(b.x) - 2, y + 1, 4, 4); });
  }

  trailTick(race) {
    race.balls.forEach((b, i) => {
      const tr = this.trails[i];
      const last = tr.at(-1);
      if (b.dead > 0 || (last && Math.hypot(last[0] - b.x, last[1] - b.y) > 120)) tr.length = 0;
      tr.push([b.x, b.y]);
      const max = 4 + Math.round(14 * Math.min(1, Math.hypot(b.vx, b.vy) / TOP_SPEED));
      while (tr.length > max) tr.shift();
    });
  }
}
