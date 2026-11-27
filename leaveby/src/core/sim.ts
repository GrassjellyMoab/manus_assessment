import { type Conditions, type Ms, type MrtLine, type Rain, type Severity, type Trip, MIN } from './types'

export const HOLIDAYS_2026: Record<string, string> = {
  '2026-01-01': "New Year's Day",
  '2026-02-17': 'Chinese New Year',
  '2026-02-18': 'Chinese New Year',
  '2026-03-21': 'Hari Raya Puasa',
  '2026-03-23': 'Hari Raya Puasa (observed)',
  '2026-04-03': 'Good Friday',
  '2026-05-01': 'Labour Day',
  '2026-05-27': 'Hari Raya Haji',
  '2026-05-31': 'Vesak Day',
  '2026-06-01': 'Vesak Day (observed)',
  '2026-08-09': 'National Day',
  '2026-08-10': 'National Day (observed)',
  '2026-11-08': 'Deepavali',
  '2026-11-09': 'Deepavali (observed)',
  '2026-12-25': 'Christmas Day',
}

export const ymd = (ms: Ms) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const holidayOn = (ms: Ms): string | null => HOLIDAYS_2026[ymd(ms)] ?? null

function atTime(dayMs: Ms, hm: string): Ms {
  const [h, m] = hm.split(':').map(Number)
  const d = new Date(dayMs)
  d.setHours(h, m, 0, 0)
  return d.getTime()
}

/** The next arrival moment for a trip, still relevant at `now` (up to 10 min after arrival). */
export function nextOccurrence(trip: Trip, now: Ms): Ms | null {
  for (let i = 0; i < 9; i++) {
    const day = new Date(now)
    day.setDate(day.getDate() + i)
    const matches = trip.repeat.kind === 'once' ? trip.repeat.date === ymd(day.getTime()) : trip.repeat.days.includes(day.getDay())
    if (!matches) continue
    const at = atTime(day.getTime(), trip.arriveBy)
    if (at >= now - 10 * MIN) return at
  }
  return null
}

export interface SimState {
  rain: Rain
  mrt: { line: MrtLine; severity: Severity } | null
  busDelayMin: number
  skippedGrid: Ms[]
  destClosed: boolean
  holiday: string | null
}

export const calmSim: SimState = { rain: 'none', mrt: null, busDelayMin: 0, skippedGrid: [], destClosed: false, holiday: null }

const headwayFor = (service: string) => 6 + ([...service].reduce((s, c) => s + c.charCodeAt(0), 0) % 5)

/** Unperturbed timetable: a stable grid so "skip this bus" can name the exact bus. */
export function busGrid(service: string, from: Ms, horizonMin = 150): Ms[] {
  const h = headwayFor(service) * MIN
  const out: Ms[] = []
  const first = Math.ceil((from - 5 * MIN) / h) * h
  for (let t = first; t <= from + horizonMin * MIN; t += h) out.push(t)
  return out
}

export function simConditions(sim: SimState, trip: Trip, now: Ms): Conditions {
  const busArrivals: Record<string, Ms[]> = {}
  for (const l of trip.legs) {
    if (l.kind !== 'bus') continue
    busArrivals[l.service] = busGrid(l.service, now)
      .filter((t) => !sim.skippedGrid.includes(t))
      .map((t) => t + sim.busDelayMin * MIN)
  }
  const real = holidayOn(now)
  return {
    now,
    busArrivals,
    mrtAlerts: sim.mrt ? [{ line: sim.mrt.line, severity: sim.mrt.severity, text: sim.mrt.severity === 'major' ? `${sim.mrt.line} train service disrupted` : `${sim.mrt.line} slow, expect delays` }] : [],
    rain: sim.rain,
    holiday: sim.holiday ?? real,
    destOpen: !sim.destClosed,
    sources: { buses: 'sim', mrt: 'sim', weather: 'sim' },
  }
}

export class Clock {
  private realAnchor = Date.now()
  private simAnchor = Date.now()
  speed = 1
  now(): Ms {
    return this.simAnchor + (Date.now() - this.realAnchor) * this.speed
  }
  setSpeed(speed: number) {
    this.simAnchor = this.now()
    this.realAnchor = Date.now()
    this.speed = speed
  }
  jumpTo(ms: Ms) {
    this.simAnchor = ms
    this.realAnchor = Date.now()
  }
  reset() {
    this.speed = 1
    this.jumpTo(Date.now())
  }
}
