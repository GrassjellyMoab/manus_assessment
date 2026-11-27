// Every sound is synthesised: no asset files, nothing to license.
export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('sc-muted') === '1';
    this.rumbles = [];
  }

  unlock() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('sc-muted', this.muted ? '1' : '0');
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  tone({ type = 'square', f0, f1 = f0, dur = 0.12, vol = 0.2, delay = 0 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  hiss({ dur = 0.2, vol = 0.2, freq = 800, q = 1, delay = 0 }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.master);
    s.start(t); s.stop(t + dur + 0.02);
  }

  squeak(pitch = 1) {
    this.tone({ type: 'sine', f0: 1300 * pitch, f1: 2100 * pitch, dur: 0.09, vol: 0.18 });
    this.tone({ type: 'sine', f0: 2100 * pitch, f1: 1500 * pitch, dur: 0.07, vol: 0.12, delay: 0.08 });
  }

  beep(go) { this.tone({ type: 'square', f0: go ? 880 : 440, dur: go ? 0.35 : 0.15, vol: 0.15 }); }

  creak() {
    this.tone({ type: 'sawtooth', f0: 90, f1: 60, dur: 0.45, vol: 0.18 });
    this.tone({ type: 'sawtooth', f0: 140, f1: 180, dur: 0.25, vol: 0.08, delay: 0.1 });
  }

  thud(big) { this.tone({ type: 'triangle', f0: big ? 140 : 200, f1: 50, dur: 0.18, vol: big ? 0.3 : 0.18 }); }

  squelch() { this.hiss({ dur: 0.35, vol: 0.35, freq: 420, q: 2 }); this.tone({ type: 'sine', f0: 300, f1: 120, dur: 0.25, vol: 0.12 }); }

  whoosh() { this.hiss({ dur: 0.3, vol: 0.18, freq: 1800, q: 0.7 }); }

  slip() { this.tone({ type: 'sine', f0: 900, f1: 300, dur: 0.5, vol: 0.15 }); }

  jump(pitch = 1) { this.tone({ type: 'square', f0: 330 * pitch, f1: 660 * pitch, dur: 0.1, vol: 0.08 }); }

  slam() { this.tone({ type: 'square', f0: 700, f1: 180, dur: 0.12, vol: 0.08 }); }

  bonk() {
    this.tone({ type: 'triangle', f0: 220, f1: 90, dur: 0.16, vol: 0.3 });
    this.squeak(0.75);
  }

  stomp() {
    this.hiss({ dur: 0.08, vol: 0.3, freq: 2500, q: 1 });
    this.tone({ type: 'square', f0: 520, f1: 1040, dur: 0.12, vol: 0.1, delay: 0.03 });
  }

  spring() {
    this.tone({ type: 'sine', f0: 200, f1: 900, dur: 0.35, vol: 0.2 });
    this.tone({ type: 'sine', f0: 260, f1: 1100, dur: 0.3, vol: 0.08, delay: 0.05 });
  }

  checkpoint() { [784, 1175].forEach((f, i) => this.tone({ type: 'square', f0: f, dur: 0.1, vol: 0.08, delay: i * 0.08 })); }

  // Slide-whistle down into the unknown.
  fall() { this.tone({ type: 'sine', f0: 1400, f1: 120, dur: 0.8, vol: 0.18 }); }

  respawn() { this.tone({ type: 'sine', f0: 400, f1: 1200, dur: 0.2, vol: 0.1 }); }

  fanfare(win) {
    const notes = win ? [523, 659, 784, 1047] : [392, 349, 330];
    notes.forEach((f, i) => this.tone({ type: 'square', f0: f, dur: 0.16, vol: 0.12, delay: i * 0.12 }));
  }

  // Continuous roll noise per local seat, pitched by speed.
  rumble(seat, speed, rolling) {
    if (!this.ctx) return;
    let r = this.rumbles[seat];
    if (!r) {
      const s = this.ctx.createBufferSource();
      s.buffer = this.noise; s.loop = true;
      const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 200;
      const g = this.ctx.createGain(); g.gain.value = 0;
      s.connect(f).connect(g).connect(this.master);
      s.start();
      r = this.rumbles[seat] = { f, g };
    }
    const v = Math.min(1, Math.abs(speed) / 400);
    const now = this.ctx.currentTime;
    r.g.gain.setTargetAtTime(rolling ? 0.04 + v * 0.12 : 0, now, 0.05);
    r.f.frequency.setTargetAtTime(150 + v * 900, now, 0.05);
  }

  silence() { this.rumbles.forEach((r, i) => r && this.rumble(i, 0, false)); }
}
