import { estimate, type LlmConfig } from './advisor'
import type { Action, HistoryEntry, LogEntry, Mode, Snapshot, TripRun } from './ipc'
import { idle, isSoftVisible, reduce } from './phase'
import { calmSim, busGrid, Clock, nextOccurrence, simConditions, type SimState } from './sim'
import { recomputeEveryMs, stabilise } from './stability'
import { seed as seedAll } from './seed'
import { type Adjustment, type Conditions, type Estimate, type Ms, type SavedRoute, type Source, type Trip, MIN } from './types'

export interface Persisted {
  trips: Trip[]
  routes?: SavedRoute[]
  history: HistoryEntry[]
  mode: Mode
}
export interface Store {
  load(): Persisted | null
  save(p: Persisted): void
}
export interface LiveProvider {
  conditions(trip: Trip, now: Ms): Promise<Conditions>
  sources(): { buses: Source; mrt: Source; weather: Source }
}

export interface Deps {
  clock: Clock
  store: Store
  live: LiveProvider
  llm: LlmConfig | null
  onChange: (s: Snapshot) => void
}

const PLAN_WINDOW_MIN = 180
const RUN_TAIL_MIN = 15

const hhmm = (ms: Ms) => new Date(ms).toLocaleTimeString('en-SG', { hour: '2-digit', minute: '2-digit', hour12: false })
const sameAdj = (a: Adjustment, b: Adjustment) => a.trigger === b.trigger && a.reason === b.reason

export function describeChange(prev: Estimate | null, next: Estimate): { text: string; trigger: string } {
  if (!prev) return { text: `Planned: leave by ${hhmm(next.finalLeaveAt)}`, trigger: 'plan' }
  const parts: string[] = []
  let trigger = 'bus'
  for (const a of next.adjustments) {
    if (a.trigger === 'buffer') continue
    if (!prev.adjustments.some((p) => sameAdj(p, a))) {
      parts.push(`+${a.min} min: ${a.reason}`)
      trigger = a.trigger
    }
  }
  for (const p of prev.adjustments) {
    if (p.trigger === 'buffer') continue
    if (!next.adjustments.some((a) => sameAdj(p, a))) parts.push(`-${p.min} min: cleared, ${p.reason}`)
  }
  const bd = Math.round((next.baseline.leaveAt - prev.baseline.leaveAt) / MIN)
  if (bd !== 0 && next.baseline.bus) {
    parts.push(`${bd < 0 ? '' : '+'}${-bd} min: Bus ${next.baseline.bus.service} timing changed`)
    trigger = 'bus'
  }
  return { text: parts.join(', ') || 'Conditions re-checked', trigger }
}

export class Runtime {
  private runs = new Map<string, TripRun>()
  private dirty = new Set<string>()
  private computing = new Set<string>()
  private nextAt = new Map<string, Ms>()
  private trips: Trip[]
  private history: HistoryEntry[]
  private mode: Mode
  sim: SimState = { ...calmSim }
  private routes: SavedRoute[] = []
  private focusTripId: string | null = null
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(private d: Deps, seed: () => Persisted) {
    const p = d.store.load() ?? seed()
    this.trips = p.trips
    this.routes = p.routes ?? []
    if (p.routes === undefined) {
      // First launch after saved routes shipped: bring in the bundled routes and any bundled trips not yet present.
      const s = seedAll()
      this.routes = s.routes ?? []
      for (const t of s.trips) if (!this.trips.some((x) => x.id === t.id)) this.trips.push(t)
    }
    this.history = p.history
    this.mode = p.mode
  }

  start() {
    void this.tick()
    this.timer = setInterval(() => void this.tick(), 500)
  }
  stop() {
    if (this.timer) clearInterval(this.timer)
  }

  private persist() {
    this.d.store.save({ trips: this.trips, routes: this.routes, history: this.history, mode: this.mode })
  }

  private log(run: TripRun, e: Omit<LogEntry, 'at'>) {
    run.log.push({ at: this.d.clock.now(), ...e })
    if (run.log.length > 60) run.log.shift()
  }

  snapshot(): Snapshot {
    const now = this.d.clock.now()
    const runs: Record<string, TripRun> = {}
    for (const [k, v] of this.runs) runs[k] = v
    const live = this.mode === 'live'
    const done = this.history.filter((h) => h.outcome !== 'skipped')
    const active = [...this.runs.values()]
    const soft = active.find((r) => isSoftVisible(r.phase, now))
    const hard = active.find((r) => r.phase.kind === 'hard' || r.phase.kind === 'missed')
    return {
      now,
      speed: this.d.clock.speed,
      mode: this.mode,
      trips: this.trips,
      routes: this.routes,
      runs,
      sim: this.sim,
      history: this.history.slice(-50).reverse(),
      stats: {
        total: done.length,
        rescued: done.filter((h) => h.outcome === 'on-time' && h.lateWithoutAdjustments).length,
        late: done.filter((h) => h.outcome === 'late').length,
      },
      sources: live ? this.d.live.sources() : { buses: 'sim', mrt: 'sim', weather: 'sim' },
      ai: { configured: !!this.d.llm, model: this.d.llm?.model ?? null },
      focusTripId: this.focusTripId ?? this.defaultFocus(now),
      softTripId: soft?.tripId ?? null,
      hardTripId: hard?.tripId ?? null,
    }
  }

  private defaultFocus(now: Ms): string | null {
    const cands = [...this.runs.values()].filter((r) => r.announcedLeaveAt != null && r.phase.kind !== 'left' && r.phase.kind !== 'skipped')
    cands.sort((a, b) => a.announcedLeaveAt! - b.announcedLeaveAt!)
    void now
    return cands[0]?.tripId ?? this.trips[0]?.id ?? null
  }

  private emit() {
    this.d.onChange(this.snapshot())
  }

  async tick() {
    const now = this.d.clock.now()
    for (const trip of this.trips) {
      const occ = nextOccurrence(trip, now)
      let run = this.runs.get(trip.id)
      if (run && now > run.arriveByAt + RUN_TAIL_MIN * MIN) {
        this.finalise(run, trip)
        this.runs.delete(trip.id)
        run = undefined
      }
      if (!run) {
        if (occ == null) continue
        run = { tripId: trip.id, arriveByAt: occ, estimate: null, announcedLeaveAt: null, phase: idle, log: [], missed: null, leftAt: null }
        this.runs.set(trip.id, run)
      }
      const inWindow = run.arriveByAt - now <= PLAN_WINDOW_MIN * MIN
      const due = (this.nextAt.get(trip.id) ?? 0) <= now
      const frozen = ['hard', 'dismissed', 'missed', 'left', 'skipped'].includes(run.phase.kind) || (run.announcedLeaveAt != null && now >= run.announcedLeaveAt)
      if (inWindow && !frozen && (run.estimate == null || due || this.dirty.has(trip.id)) && !this.computing.has(trip.id)) {
        void this.recompute(trip, run)
      }
      if (run.announcedLeaveAt != null) {
        const before = run.phase
        const next = reduce(run.phase, {
          type: 'tick',
          now,
          leaveAt: run.announcedLeaveAt,
          packMin: trip.packMin,
          boardAt: run.estimate?.plan.bus?.boardAt ?? null,
        })
        if (next.kind !== before.kind) {
          run.phase = next
          this.log(run, { kind: 'phase', text: `Phase: ${before.kind} to ${next.kind}` })
          if (next.kind === 'missed') await this.handleMissed(trip, run)
        } else run.phase = next
      }
    }
    this.emit()
  }

  private async conditionsFor(trip: Trip, now: Ms): Promise<Conditions> {
    if (this.mode === 'sim') return simConditions(this.sim, trip, now)
    return this.d.live.conditions(trip, now)
  }

  private async recompute(trip: Trip, run: TripRun) {
    this.computing.add(trip.id)
    this.dirty.delete(trip.id)
    try {
      const now = this.d.clock.now()
      const cond = await this.conditionsFor(trip, now)
      const prev = run.estimate
      const est = await estimate({ trip, cond, arriveBy: run.arriveByAt, now }, this.d.llm)
      const stab = stabilise(run.announcedLeaveAt, est.finalLeaveAt, now)
      run.estimate = est
      if (stab.held === 'later-blocked') {
        this.log(run, { kind: 'held', text: `Held at ${hhmm(run.announcedLeaveAt!)}: within 15 min of departure the time only moves earlier` })
      }
      if (run.announcedLeaveAt == null) {
        run.announcedLeaveAt = stab.leaveAt
        this.log(run, { kind: 'plan', text: describeChange(null, est).text, deltaMin: 0, trigger: 'plan' })
        for (const a of est.adjustments) if (a.trigger !== 'buffer') this.log(run, { kind: 'change', text: `+${a.min} min: ${a.reason}`, deltaMin: a.min, trigger: a.trigger })
      } else if (stab.changed) {
        const delta = Math.round((run.announcedLeaveAt - stab.leaveAt) / MIN)
        const why = describeChange(prev, est)
        this.log(run, { kind: 'change', text: `Leave-by ${hhmm(run.announcedLeaveAt)} to ${hhmm(stab.leaveAt)}. ${why.text}`, deltaMin: delta, trigger: why.trigger })
        run.announcedLeaveAt = stab.leaveAt
      }
      this.nextAt.set(trip.id, now + recomputeEveryMs(run.announcedLeaveAt, now))
    } finally {
      this.computing.delete(trip.id)
    }
  }

  private async handleMissed(trip: Trip, run: TripRun) {
    const now = this.d.clock.now()
    const cond = await this.conditionsFor(trip, now)
    const est = await estimate({ trip, cond, arriveBy: run.arriveByAt, now }, this.d.llm)
    const nextBus = est.plan.bus
    run.estimate = est
    run.announcedLeaveAt = Math.max(now, est.plan.leaveAt)
    run.missed = { nextBus: nextBus ? `Bus ${nextBus.service} in ${Math.max(0, Math.round((nextBus.boardAt - now) / MIN))} min` : null, arriveAt: est.plan.arriveAt, lateByMin: est.plan.lateByMin }
    this.log(run, { kind: 'change', text: `Missed it. ${run.missed.nextBus ?? 'Next option'}, you'll arrive ${hhmm(est.plan.arriveAt)}`, trigger: 'bus' })
  }

  private finalise(run: TripRun, trip: Trip) {
    const est = run.estimate
    const adjMin = est ? Math.max(0, Math.round((est.baseline.leaveAt - est.finalLeaveAt) / MIN)) : 0
    let outcome: HistoryEntry['outcome']
    if (run.phase.kind === 'skipped') outcome = 'skipped'
    else if (run.leftAt != null && est) {
      const caughtPlannedBus = run.missed != null || run.leftAt <= est.plan.leaveAt + 30_000
      const arrival = caughtPlannedBus ? est.plan.arriveAt : est.plan.arriveAt + (run.leftAt - est.plan.leaveAt)
      outcome = arrival <= run.arriveByAt + 30_000 ? 'on-time' : 'late'
    } else outcome = 'late'
    const id = `${trip.id}-${run.arriveByAt}`
    if (this.history.some((h) => h.id === id)) return
    this.history.push({
      id,
      tripId: trip.id,
      name: trip.name,
      arriveByAt: run.arriveByAt,
      outcome,
      adjustmentMin: adjMin,
      lateWithoutAdjustments: adjMin >= 2,
    })
    this.persist()
  }

  act(a: Action) {
    const now = this.d.clock.now()
    switch (a.t) {
      case 'phase': {
        const run = this.runs.get(a.tripId)
        if (!run) break
        const before = run.phase.kind
        const map = { snooze: { type: 'snooze', now }, ack: { type: 'ack' }, leaving: { type: 'leaving', now }, skip: { type: 'skip' }, dismiss: { type: 'dismiss', now }, 'missed-acked': { type: 'missed-acked', now } } as const
        run.phase = reduce(run.phase, map[a.e])
        if (a.e === 'leaving') run.leftAt = now
        if (run.phase.kind !== before) this.log(run, { kind: 'phase', text: `You: ${a.e}` })
        break
      }
      case 'trip-save': {
        const i = this.trips.findIndex((t) => t.id === a.trip.id)
        if (i >= 0) this.trips[i] = a.trip
        else this.trips.push(a.trip)
        this.runs.delete(a.trip.id)
        this.nextAt.delete(a.trip.id)
        this.persist()
        break
      }
      case 'route-save': {
        const i = this.routes.findIndex((r) => r.id === a.route.id)
        if (i >= 0) this.routes[i] = a.route
        else this.routes.push(a.route)
        for (const t of this.trips) {
          if (t.routeId !== a.route.id) continue
          if (t.legs.length === a.route.legs.length && t.legs.every((l, k) => l.id === a.route.legs[k].id)) {
            t.legs = t.legs.map((l, k) => ({ ...l, overrideMin: a.route.legs[k].overrideMin }) as typeof l)
            this.runs.delete(t.id)
            this.nextAt.delete(t.id)
          }
        }
        this.persist()
        break
      }
      case 'route-delete':
        this.routes = this.routes.filter((r) => r.id !== a.id)
        this.persist()
        break
      case 'trip-delete':
        this.trips = this.trips.filter((t) => t.id !== a.id)
        this.runs.delete(a.id)
        this.persist()
        break
      case 'sim':
        this.sim = { ...this.sim, ...a.patch }
        this.markAllDirty()
        break
      case 'sim-skip-next-bus': {
        const trip = this.trips.find((t) => t.id === a.tripId)
        const bus = trip?.legs.find((l) => l.kind === 'bus')
        const boardAt = this.runs.get(a.tripId)?.estimate?.baseline.bus?.boardAt
        if (bus && bus.kind === 'bus') {
          const target = boardAt ?? now
          const grid = busGrid(bus.service, now).filter((t) => t + this.sim.busDelayMin * MIN >= target - 1000)
          if (grid[0] != null) this.sim = { ...this.sim, skippedGrid: [...this.sim.skippedGrid, grid[0]] }
          this.markAllDirty()
        }
        break
      }
      case 'speed':
        this.d.clock.setSpeed(a.speed)
        break
      case 'jump': {
        const run = this.runs.get(a.tripId)
        const trip = this.trips.find((t) => t.id === a.tripId)
        if (run?.announcedLeaveAt != null && trip) {
          this.d.clock.jumpTo(run.announcedLeaveAt - a.minutesBeforeLeave * MIN)
          run.phase = idle
          run.leftAt = null
          run.missed = null
          this.dirty.add(a.tripId)
        }
        break
      }
      case 'mode':
        this.mode = a.mode
        if (a.mode === 'live') this.d.clock.reset()
        this.markAllDirty()
        this.persist()
        break
      case 'focus':
        this.focusTripId = a.tripId
        break
      case 'demo-trip': {
        const base = this.trips.find((t) => t.id !== 'demo' && t.legs.some((l) => l.kind === 'bus')) ?? this.trips[0]
        if (!base) break
        const routeMin = base.legs.reduce((s, l) => s + (l.overrideMin ?? l.autoMin), 0)
        const arrive = Math.ceil((now + (routeMin + 12 + 25) * MIN) / (5 * MIN)) * 5 * MIN
        const d = new Date(arrive)
        const demo: Trip = {
          ...base,
          id: 'demo',
          name: 'Demo: Office',
          arriveBy: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
          repeat: { kind: 'once', date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` },
          legs: base.legs.map((l) => ({ ...l, id: `demo-${l.id}` })),
        }
        this.sim = { ...calmSim }
        this.act({ t: 'trip-save', trip: demo })
        this.focusTripId = 'demo'
        break
      }
      case 'open-main':
        break
    }
    this.emit()
  }

  private markAllDirty() {
    for (const t of this.trips) this.dirty.add(t.id)
  }
}
