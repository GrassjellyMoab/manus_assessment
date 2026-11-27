import { describe, expect, it } from 'vitest'
import { Runtime, type Persisted } from './runtime'
import { Clock, simConditions } from './sim'
import { seed } from './seed'
import { MIN } from './types'

function make() {
  const clock = new Clock()
  let saved: Persisted | null = null
  const rt = new Runtime(
    {
      clock,
      store: { load: () => null, save: (p) => (saved = p) },
      live: { conditions: async (t, n) => simConditions({ rain: 'none', mrt: null, busDelayMin: 0, skippedGrid: [], destClosed: false, holiday: null }, t, n), sources: () => ({ buses: 'sim', mrt: 'sim', weather: 'sim' }) },
      llm: null,
      onChange: () => {},
    },
    seed,
  )
  return { rt, clock, saved: () => saved }
}

const settle = async (rt: Runtime) => {
  await rt.tick()
  await new Promise((r) => setTimeout(r, 5))
  await rt.tick()
}

describe('runtime story', () => {
  it('plays soft -> hard -> dismissed -> missed with an honest recompute', async () => {
    const { rt, clock } = make()
    rt.act({ t: 'demo-trip' })
    await settle(rt)
    let run = rt.snapshot().runs['demo']
    expect(run.estimate).not.toBeNull()
    expect(run.phase.kind).toBe('idle')
    const leaveAt = run.announcedLeaveAt!

    clock.jumpTo(leaveAt - 9 * MIN)
    await settle(rt)
    expect(rt.snapshot().softTripId).toBe('demo')

    clock.jumpTo(leaveAt + 1000)
    await settle(rt)
    expect(rt.snapshot().hardTripId).toBe('demo')

    rt.act({ t: 'phase', tripId: 'demo', e: 'dismiss' })
    clock.jumpTo(leaveAt + 12 * MIN)
    await settle(rt)
    await settle(rt)
    run = rt.snapshot().runs['demo']
    expect(run.phase.kind).toBe('missed')
    expect(run.missed?.arriveAt).toBeGreaterThan(run.arriveByAt - 1)
    expect(run.log.some((l) => /Missed it/.test(l.text))).toBe(true)
  })

  it('a sim MRT disruption announces an earlier leave-by with a reason', async () => {
    const { rt } = make()
    rt.act({ t: 'demo-trip' })
    await settle(rt)
    const before = rt.snapshot().runs['demo'].announcedLeaveAt!
    rt.act({ t: 'sim', patch: { mrt: { line: 'EWL', severity: 'major' } } })
    await settle(rt)
    const run = rt.snapshot().runs['demo']
    expect(run.announcedLeaveAt!).toBeLessThan(before)
    expect(run.log.some((l) => l.kind === 'change' && /EWL/.test(l.text))).toBe(true)
  })

  it('near departure a clearing disruption cannot push the time later', async () => {
    const { rt, clock } = make()
    rt.act({ t: 'demo-trip' })
    rt.act({ t: 'sim', patch: { mrt: { line: 'EWL', severity: 'major' } } })
    await settle(rt)
    const run0 = rt.snapshot().runs['demo']
    clock.jumpTo(run0.announcedLeaveAt! - 8 * MIN)
    await settle(rt)
    const locked = rt.snapshot().runs['demo'].announcedLeaveAt!
    rt.act({ t: 'sim', patch: { mrt: null } })
    await settle(rt)
    expect(rt.snapshot().runs['demo'].announcedLeaveAt).toBe(locked)
  })

  it('records history with the late-without-adjustments stat', async () => {
    const { rt, clock, saved } = make()
    rt.act({ t: 'demo-trip' })
    rt.act({ t: 'sim', patch: { rain: 'heavy' } })
    await settle(rt)
    const run = rt.snapshot().runs['demo']
    clock.jumpTo(run.announcedLeaveAt! + 1000)
    await settle(rt)
    rt.act({ t: 'phase', tripId: 'demo', e: 'leaving' })
    clock.jumpTo(run.arriveByAt + 20 * MIN)
    await settle(rt)
    const snap = rt.snapshot()
    expect(snap.history[0]?.outcome).toBe('on-time')
    expect(snap.stats.rescued).toBe(1)
    expect(saved()?.history.length).toBe(1)
  })
})
