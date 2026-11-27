import { describe, expect, it } from 'vitest'
import { Runtime, type Persisted } from './runtime'
import { Clock, simConditions } from './sim'
import { seed } from './seed'
import { alertOf, defaultAlert, effectiveMin, MIN, type SavedRoute } from './types'

const live = { conditions: async (t: any, n: number) => simConditions({ rain: 'none', mrt: null, busDelayMin: 0, skippedGrid: [], destClosed: false, holiday: null }, t, n), sources: () => ({ buses: 'sim' as const, mrt: 'sim' as const, weather: 'sim' as const }) }
function make(stored: Persisted | null) {
  let saved: Persisted | null = null
  const clock = new Clock()
  const rt = new Runtime({ clock, store: { load: () => stored, save: (p) => (saved = p) }, live, llm: null, onChange: () => {} }, seed)
  return { rt, clock, saved: () => saved }
}

describe('saved routes', () => {
  it('brings bundled routes and the karaoke trip to a store saved before routes existed', () => {
    const old: Persisted = { trips: seed().trips.filter((t) => t.id !== 'karaoke'), history: [], mode: 'sim' }
    const { rt } = make(old)
    const s = rt.snapshot()
    expect(s.routes.map((r) => r.id)).toContain('route-punggol-lrt')
    expect(s.trips.some((t) => t.id === 'karaoke')).toBe(true)
  })
  it('does not resurrect a deleted route on the next launch', () => {
    const { rt, saved } = make({ ...seed(), routes: [] })
    expect(rt.snapshot().routes).toHaveLength(0)
    rt.act({ t: 'trip-save', trip: rt.snapshot().trips[0] })
    expect(saved()!.routes).toEqual([])
  })
  it('saves, updates and deletes a route and keeps the user override on its legs', () => {
    const { rt, saved } = make(null)
    const base = rt.snapshot().routes[0]
    const edited: SavedRoute = { ...base, name: 'Mine', legs: base.legs.map((l, i) => (i === 0 ? { ...l, overrideMin: 5 } : l)) }
    rt.act({ t: 'route-save', route: edited })
    const got = rt.snapshot().routes.find((r: any) => r.id === base.id)!
    expect(got.name).toBe('Mine')
    expect(effectiveMin(got.legs[0])).toBe(5)
    expect(saved()!.routes!.find((r: any) => r.id === base.id)!.legs[0].overrideMin).toBe(5)
    rt.act({ t: 'route-delete', id: base.id })
    expect(rt.snapshot().routes.some((r) => r.id === base.id)).toBe(false)
  })
})

describe('alert profile', () => {
  it('fills defaults for trips saved without one', () => {
    const t = seed().trips.find((x) => x.id === 'office')!
    expect(alertOf(t)).toEqual(defaultAlert)
  })
  it('keeps what the user picked', () => {
    const t = seed().trips.find((x) => x.id === 'karaoke')!
    expect(alertOf(t)).toMatchObject({ sound: 'arcade', floaters: 'hard' })
  })
})

describe('karaoke trip from a real Google route', () => {
  it('plans a leave-by with no bus leg, and a user override moves it', async () => {
    const { rt, clock } = make(null)
    const trip = rt.snapshot().trips.find((t: any) => t.id === 'karaoke')!
    expect(trip.legs.some((l) => l.kind === 'bus')).toBe(false)
    // Pretend it is 2 hours before arrival so planning is active.
    const [h, m] = trip.arriveBy.split(':').map(Number)
    const arrive = new Date(2026, 10, 28, h, m).getTime()
    clock.jumpTo(arrive - 120 * MIN)
    await rt.tick()
    await new Promise((r) => setTimeout(r, 10))
    await rt.tick()
    const e1 = rt.snapshot().runs['karaoke'].estimate!
    expect(e1).not.toBeNull()
    const door = trip.legs.reduce((a, l) => a + effectiveMin(l), 0)
    expect((arrive - e1.baseline.leaveAt) / MIN).toBeGreaterThanOrEqual(door)
    // User knows the last walk takes 20 min, not 9.
    const slow = { ...trip, legs: trip.legs.map((l, i) => (i === trip.legs.length - 1 ? { ...l, overrideMin: 20 } : l)) }
    rt.act({ t: 'trip-save', trip: slow })
    await rt.tick()
    await new Promise((r) => setTimeout(r, 10))
    await rt.tick()
    const e2 = rt.snapshot().runs['karaoke'].estimate!
    expect(e1.baseline.leaveAt - e2.baseline.leaveAt).toBe(11 * MIN)
  })
  it('route edits flow to trips that use the route', () => {
    const { rt } = make(null)
    const trip = rt.snapshot().trips.find((t: any) => t.routeId)!
    const route = rt.snapshot().routes.find((r: any) => r.id === trip.routeId)!
    rt.act({ t: 'route-save', route: { ...route, legs: route.legs.map((l, i) => (i === 0 ? { ...l, overrideMin: 4 } : l)) } })
    expect(rt.snapshot().trips.find((t: any) => t.id === trip.id)!.legs[0].overrideMin).toBe(4)
  })
})
