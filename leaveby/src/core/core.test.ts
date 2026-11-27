import { describe, expect, it } from 'vitest'
import { computeBaseline } from './baseline'
import { estimate, parseAdvisorOutput } from './advisor'
import { stabilise } from './stability'
import { idle, isSoftVisible, reduce, type Phase } from './phase'
import { type Conditions, type Trip, MIN } from './types'

const T0 = new Date('2026-12-01T07:00:00+08:00').getTime()
const at = (min: number) => T0 + min * MIN

const trip: Trip = {
  id: 't1',
  name: 'Office',
  destination: 'Raffles Place',
  arriveBy: '09:00',
  repeat: { kind: 'days', days: [1, 2, 3, 4, 5] },
  packMin: 10,
  weatherAreas: ['Clementi'],
  legs: [
    { id: 'a', kind: 'walk', label: 'Walk to stop', autoMin: 6 },
    { id: 'b', kind: 'bus', stopName: 'Clementi Stn', stopCode: '17009', service: '96', autoMin: 12 },
    { id: 'c', kind: 'mrt', line: 'EWL', from: 'Clementi', to: 'Raffles Place', autoMin: 24 },
    { id: 'd', kind: 'walk', label: 'Walk to office', autoMin: 5 },
  ],
}

const calm = (over: Partial<Conditions> = {}): Conditions => ({
  now: T0,
  busArrivals: { '96': [0, 8, 16, 24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112, 120, 128].map((m) => at(m + 3)) },
  mrtAlerts: [],
  rain: 'none',
  holiday: null,
  destOpen: true,
  sources: { buses: 'sim', mrt: 'sim', weather: 'sim' },
  ...over,
})

const arriveBy = at(120)

describe('baseline', () => {
  it('leaves for the latest bus that still arrives on time', () => {
    const b = computeBaseline(trip, calm(), arriveBy)
    expect(b.arriveAt).toBeLessThanOrEqual(arriveBy)
    expect(arriveBy - b.arriveAt).toBeLessThan(8 * MIN)
    expect(b.lateByMin).toBe(0)
    expect(b.bus?.service).toBe('96')
  })

  it('an override always wins over the auto estimate', () => {
    const slow = { ...trip, legs: trip.legs.map((l) => (l.id === 'a' ? { ...l, overrideMin: 14 } : l)) }
    const base = computeBaseline(trip, calm(), arriveBy)
    const over = computeBaseline(slow, calm(), arriveBy)
    expect(over.segments.find((s) => s.legId === 'a')?.source).toBe('override')
    expect(over.leaveAt).toBeLessThan(base.leaveAt)
  })

  it('skipping the catchable bus moves leave-by to the previous bus', () => {
    const b0 = computeBaseline(trip, calm(), arriveBy)
    const without = calm({ busArrivals: { '96': calm().busArrivals!['96'].filter((t) => t !== b0.bus!.boardAt) } })
    const b1 = computeBaseline(trip, without, arriveBy)
    expect(b0.leaveAt - b1.leaveAt).toBe(8 * MIN)
  })

  it('recomputes from the next catchable bus after a miss and reports honest lateness', () => {
    const now = at(60)
    const b = computeBaseline(trip, calm({ now }), at(70), now)
    expect(b.leaveAt).toBeGreaterThanOrEqual(now)
    expect(b.lateByMin).toBeGreaterThan(0)
  })

  it('falls back to an estimated wait when there is no bus data', () => {
    const b = computeBaseline(trip, calm({ busArrivals: null }), arriveBy)
    expect(b.busDataMissing).toBe(true)
    expect(b.segments.find((s) => s.kind === 'wait')?.source).toBe('estimate')
  })
})

describe('estimate', () => {
  it('without an LLM it says so and still returns a time', async () => {
    const e = await estimate({ trip, cond: calm(), arriveBy, now: T0 }, null)
    expect(e.source).toBe('rules')
    expect(e.degraded).toMatch(/AI offline/)
    expect(e.finalLeaveAt).toBeLessThanOrEqual(e.baseline.leaveAt)
    expect(e.plan.arriveAt).toBeLessThan(e.baseline.arriveAt + 1)
  })

  it('an MRT disruption on a used line moves leave-by earlier with a reason; other lines do not', async () => {
    const calmE = await estimate({ trip, cond: calm(), arriveBy, now: T0 }, null)
    const hit = await estimate({ trip, cond: calm({ mrtAlerts: [{ line: 'EWL', severity: 'major', text: 'no service Clementi' }] }), arriveBy, now: T0 }, null)
    const miss = await estimate({ trip, cond: calm({ mrtAlerts: [{ line: 'NEL', severity: 'major', text: 'x' }] }), arriveBy, now: T0 }, null)
    expect(hit.finalLeaveAt).toBeLessThan(calmE.finalLeaveAt)
    expect(hit.adjustments.some((a) => a.trigger === 'mrt' && /EWL/.test(a.reason))).toBe(true)
    expect(miss.finalLeaveAt).toBe(calmE.finalLeaveAt)
  })

  it('warns when the destination closes before you would arrive', async () => {
    const closing = { ...trip, hours: { open: '08:00', close: '09:10' } }
    const e = await estimate({ trip: closing, cond: calm(), arriveBy, now: T0 }, null)
    expect(e.warnings.join(' ')).toMatch(/closes 09:10, you'd arrive 0[89]:/)
    const closed = await estimate({ trip, cond: calm({ destOpen: false }), arriveBy, now: T0 }, null)
    expect(closed.warnings.join(' ')).toMatch(/closed/)
  })

  it('a failing LLM degrades to rules and says why', async () => {
    const e = await estimate(
      { trip, cond: calm(), arriveBy, now: T0 },
      { apiKey: 'k', baseUrl: 'http://x', model: 'm', fetchImpl: (async () => new Response('nope', { status: 500 })) as typeof fetch },
    )
    expect(e.source).toBe('rules')
    expect(e.degraded).toMatch(/AI unavailable/)
  })

  it('a valid LLM response is used and clamped', async () => {
    const body = { choices: [{ message: { content: JSON.stringify({ adjustments: [{ min: 99, reason: 'NSL delay at Jurong East', trigger: 'mrt' }], warnings: [], summary: 'Leave early' }) } }] }
    const e = await estimate(
      { trip, cond: calm(), arriveBy, now: T0 },
      { apiKey: 'k', baseUrl: 'http://x', model: 'm', fetchImpl: (async () => new Response(JSON.stringify(body))) as typeof fetch },
    )
    expect(e.source).toBe('ai')
    expect(e.adjustments[0].min).toBe(25)
    expect(e.plan.arriveAt).toBeLessThanOrEqual(e.arriveByAt - 25 * MIN)
    expect(e.plan.bus!.boardAt - e.finalLeaveAt).toBeLessThan(15 * MIN)
  })

  it('rejects malformed advisor output', () => {
    expect(parseAdvisorOutput({ adjustments: 'x', summary: 's' })).toBeNull()
    expect(parseAdvisorOutput({ adjustments: [{ min: 'a', reason: 'r' }], summary: 's' })).toBeNull()
  })
})

describe('stability', () => {
  it('near departure the time can only move earlier', () => {
    const prev = at(100)
    expect(stabilise(prev, prev + 5 * MIN, prev - 10 * MIN).leaveAt).toBe(prev)
    expect(stabilise(prev, prev - 5 * MIN, prev - 10 * MIN).leaveAt).toBe(prev - 5 * MIN)
  })
  it('far from departure it may move later', () => {
    const prev = at(100)
    expect(stabilise(prev, prev + 5 * MIN, prev - 60 * MIN).leaveAt).toBe(prev + 5 * MIN)
  })
  it('changes under two minutes are not announced', () => {
    const r = stabilise(at(100), at(100) + 90_000, at(10))
    expect(r.changed).toBe(false)
    expect(r.leaveAt).toBe(at(100))
  })
})

describe('phase machine', () => {
  const tick = (p: Phase, now: number, leaveAt = at(100), boardAt: number | null = at(102)) =>
    reduce(p, { type: 'tick', now, leaveAt, packMin: 10, boardAt })

  it('goes idle -> soft -> hard on time', () => {
    let p = tick(idle, at(80))
    expect(p.kind).toBe('idle')
    p = tick(p, at(90))
    expect(p.kind).toBe('soft')
    p = tick(p, at(100))
    expect(p.kind).toBe('hard')
  })

  it('snooze hides the card for two minutes then it returns', () => {
    let p = tick(idle, at(90))
    p = reduce(p, { type: 'snooze', now: at(90) })
    expect(isSoftVisible(p, at(91))).toBe(false)
    expect(isSoftVisible(p, at(92))).toBe(true)
  })

  it('dismissing the overlay and missing the bus yields missed', () => {
    let p: Phase = { kind: 'hard' }
    p = reduce(p, { type: 'dismiss', now: at(100) })
    expect(tick(p, at(101)).kind).toBe('dismissed')
    expect(tick(p, at(103)).kind).toBe('missed')
  })

  it('leaving and skipping are terminal', () => {
    expect(reduce(reduce({ kind: 'hard' }, { type: 'leaving', now: at(100) }), { type: 'skip' }).kind).toBe('left')
    expect(tick(reduce(idle, { type: 'skip' }), at(200)).kind).toBe('skipped')
  })
})
