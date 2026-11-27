import { useEffect, useRef } from 'react'
import { useSnapshot } from '@/lib/snapshot'

const files = import.meta.glob('../assets/sprites/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const SPRITES = Object.entries(files)
  .filter(([k]) => !k.includes('snorlax'))
  .map(([, v]) => v)
const SNORLAX = Object.entries(files).find(([k]) => k.includes('snorlax'))?.[1]

interface F {
  el: HTMLImageElement
  x: number
  y: number
  vx: number
  vy: number
  r: number
  vr: number
  w: number
  h: number
  ph: number
}

/** Transparent, click-through layer of bouncing sprites. More arrive the longer it stays up. */
export function Floaters() {
  const s = useSnapshot()
  const root = useRef<HTMLDivElement>(null)
  const hard = !!s?.hardTripId
  const cap = hard || !s?.softTripId ? 38 : 9
  const speed = hard || !s?.softTripId ? 1 : 0.55
  useEffect(() => {
    const host = root.current
    if (!host) return
    const items: F[] = []
    const W = () => window.innerWidth
    const H = () => window.innerHeight
    const spawn = () => {
      const snor = SNORLAX && Math.random() < 0.12
      const img = new Image()
      img.src = snor ? SNORLAX! : SPRITES[Math.floor(Math.random() * SPRITES.length)]
      const size = snor ? 150 + Math.random() * 90 : 46 + Math.random() * 90
      img.style.cssText = `position:absolute;left:0;top:0;width:${size}px;image-rendering:pixelated;will-change:transform;filter:drop-shadow(0 6px 14px rgba(0,0,0,.45));pointer-events:none`
      host.appendChild(img)
      const a = Math.random() * Math.PI * 2
      const v = (snor ? 90 : 120 + Math.random() * 220) * speed
      const f: F = { el: img, x: Math.random() * (W() - size), y: Math.random() * (H() - size), vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: Math.random() * 360, vr: (Math.random() - 0.5) * 160 * speed, w: size, h: size, ph: Math.random() * 6 }
      img.onload = () => (f.h = img.height || size)
      items.push(f)
    }
    for (let i = 0; i < 5; i++) spawn()
    const spawner = setInterval(() => items.length < cap && spawn(), 450)
    let last = performance.now()
    let raf = 0
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      for (const f of items) {
        f.ph += dt * 2.2
        f.x += f.vx * dt
        f.y += f.vy * dt + Math.sin(f.ph) * 0.9
        f.r += f.vr * dt
        if (f.x < 0) ((f.x = 0), (f.vx = Math.abs(f.vx)))
        if (f.x > W() - f.w) ((f.x = W() - f.w), (f.vx = -Math.abs(f.vx)))
        if (f.y < 0) ((f.y = 0), (f.vy = Math.abs(f.vy)))
        if (f.y > H() - f.h) ((f.y = H() - f.h), (f.vy = -Math.abs(f.vy)))
        f.el.style.transform = `translate3d(${f.x}px,${f.y}px,0) rotate(${f.r}deg)`
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      clearInterval(spawner)
      cancelAnimationFrame(raf)
      host.replaceChildren()
    }
  }, [cap, speed])
  return <div ref={root} className="pointer-events-none fixed inset-0 overflow-hidden" />
}
