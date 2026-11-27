import type { AlertProfile, SoundId } from '@core/types'

export const SOUNDS: { id: Exclude<SoundId, 'custom' | 'none'>; label: string; hint: string }[] = [
  { id: 'fire', label: 'Fire alarm', hint: 'Three sharp beeps, repeat' },
  { id: 'siren', label: 'Siren', hint: 'Rising and falling wail' },
  { id: 'bell', label: 'School bell', hint: 'Rapid ringing' },
  { id: 'arcade', label: 'Arcade march', hint: 'Descending 8-bit steps' },
  { id: 'chime', label: 'Gentle chime', hint: 'Soft four-note rise' },
]

type Cycle = (ctx: AudioContext, out: AudioNode, t0: number) => number

const tone = (ctx: AudioContext, out: AudioNode, type: OscillatorType, f: number | [number, number], t: number, dur: number, peak: number, attack = 0.005) => {
  const o = ctx.createOscillator()
  const g = ctx.createGain()
  o.type = type
  if (Array.isArray(f)) {
    o.frequency.setValueAtTime(f[0], t)
    o.frequency.linearRampToValueAtTime(f[1], t + dur)
  } else o.frequency.setValueAtTime(f, t)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(peak, t + attack)
  g.gain.setValueAtTime(peak, t + Math.max(attack, dur - 0.02))
  g.gain.linearRampToValueAtTime(0.0001, t + dur)
  o.connect(g).connect(out)
  o.start(t)
  o.stop(t + dur + 0.02)
}

/** Each cycle schedules its notes and returns its length in seconds. */
const CYCLES: Record<Exclude<SoundId, 'custom' | 'none'>, Cycle> = {
  fire: (ctx, out, t0) => {
    for (let i = 0; i < 3; i++) tone(ctx, out, 'square', 2900, t0 + i * 0.9, 0.5, 0.5)
    return 4
  },
  siren: (ctx, out, t0) => {
    for (let i = 0; i < 3; i++) {
      tone(ctx, out, 'sawtooth', [620, 1250], t0 + i * 1.6, 0.8, 0.35, 0.05)
      tone(ctx, out, 'sawtooth', [1250, 620], t0 + i * 1.6 + 0.8, 0.8, 0.35, 0.05)
    }
    return 4.8
  },
  bell: (ctx, out, t0) => {
    for (let i = 0; i < 28; i++) {
      tone(ctx, out, 'triangle', 1900, t0 + i * 0.075, 0.05, 0.5, 0.002)
      tone(ctx, out, 'sine', 2650, t0 + i * 0.075, 0.05, 0.25, 0.002)
    }
    return 3.4
  },
  arcade: (ctx, out, t0) => {
    const steps = [196, 175, 156, 131]
    for (let r = 0; r < 4; r++) steps.forEach((f, i) => tone(ctx, out, 'square', f, t0 + (r * 4 + i) * 0.22, 0.16, 0.4, 0.004))
    return 3.8
  },
  chime: (ctx, out, t0) => {
    ;[523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      tone(ctx, out, 'sine', f, t0 + i * 0.28, 0.9, 0.35, 0.01)
    })
    return 3.2
  },
}

export interface Playing {
  stop: () => void
}

/** Start an alarm. `loop` repeats until stop(); otherwise one pass (about 4 s). */
export async function startAlarm(p: AlertProfile, loop: boolean): Promise<Playing> {
  const noop = { stop() {} }
  if (p.sound === 'none') return noop
  if (p.sound === 'custom') {
    if (!p.customPath) return noop
    const url = await window.lb.readAudio(p.customPath)
    if (!url) return noop
    const a = new Audio(url)
    a.loop = loop
    a.volume = Math.max(0, Math.min(1, p.volume))
    void a.play().catch(() => {})
    return { stop: () => a.pause() }
  }
  const ctx = new AudioContext()
  void ctx.resume()
  const master = ctx.createGain()
  master.gain.value = Math.max(0, Math.min(1, p.volume)) * 0.5
  master.connect(ctx.destination)
  const cycle = CYCLES[p.sound]
  let timer: ReturnType<typeof setTimeout> | null = null
  const run = () => {
    const len = cycle(ctx, master, ctx.currentTime + 0.05)
    if (loop) timer = setTimeout(run, len * 1000)
  }
  run()
  return {
    stop: () => {
      if (timer) clearTimeout(timer)
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.03)
      setTimeout(() => void ctx.close().catch(() => {}), 200)
    },
  }
}
