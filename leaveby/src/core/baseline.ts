import { type Baseline, type Conditions, type Leg, type Ms, type Segment, type Trip, MIN, effectiveMin } from './types'

export const CATCH_BUFFER_MIN = 2
export const FALLBACK_WAIT_MIN = 6

const legLabel = (l: Leg) =>
  l.kind === 'walk' ? l.label : l.kind === 'bus' ? `Bus ${l.service}` : `${l.line} ${l.from} to ${l.to}`

function buildSegments(legs: Leg[], start: Ms, waitMin: number, busIdx: number): { segments: Segment[]; end: Ms } {
  const segments: Segment[] = []
  let t = start
  legs.forEach((l, i) => {
    if (i === busIdx && waitMin > 0) {
      segments.push({ legId: null, label: `Wait at ${l.kind === 'bus' ? l.stopName : ''}`.trim(), kind: 'wait', startAt: t, endAt: t + waitMin * MIN, source: 'live' })
      t += waitMin * MIN
    }
    const dur = effectiveMin(l) * MIN
    segments.push({ legId: l.id, label: legLabel(l), kind: l.kind, startAt: t, endAt: t + dur, source: l.overrideMin != null ? 'override' : 'auto' })
    t += dur
  })
  return { segments, end: t }
}

/**
 * Latest leave time that still arrives by `arriveBy`, using the live bus that can be caught.
 * If no feed bus fits, takes the earliest catchable bus and reports lateByMin.
 * `now` bounds the answer: you cannot leave in the past.
 */
export function computeBaseline(trip: Trip, cond: Conditions, arriveBy: Ms, now: Ms = cond.now): Baseline {
  const busIdx = trip.legs.findIndex((l) => l.kind === 'bus')
  const total = trip.legs.reduce((s, l) => s + effectiveMin(l), 0)

  if (busIdx < 0) {
    const leaveAt = arriveBy - total * MIN
    const start = Math.max(leaveAt, now)
    const { segments, end } = buildSegments(trip.legs, start, 0, -1)
    return { leaveAt: start, arriveAt: end, segments, bus: null, lateByMin: Math.max(0, Math.round((end - arriveBy) / MIN)), busDataMissing: false }
  }

  const bus = trip.legs[busIdx]
  if (bus.kind !== 'bus') throw new Error('unreachable')
  const beforeMin = trip.legs.slice(0, busIdx).reduce((s, l) => s + effectiveMin(l), 0)
  const rideAndAfterMin = total - beforeMin
  const arrivals = cond.busArrivals?.[bus.service]?.slice().sort((a, b) => a - b) ?? null

  if (!arrivals || arrivals.length === 0) {
    const leaveAt = arriveBy - (total + FALLBACK_WAIT_MIN) * MIN
    const start = Math.max(leaveAt, now)
    const { segments, end } = buildSegments(trip.legs, start, FALLBACK_WAIT_MIN, busIdx)
    segments.forEach((s) => { if (s.kind === 'wait') s.source = 'estimate' })
    return { leaveAt: start, arriveAt: end, segments, bus: null, lateByMin: Math.max(0, Math.round((end - arriveBy) / MIN)), busDataMissing: true }
  }

  const reachable = (b: Ms) => b - (beforeMin + CATCH_BUFFER_MIN) * MIN >= now
  const fits = arrivals.filter((b) => b + rideAndAfterMin * MIN <= arriveBy && reachable(b))
  const idx = fits.length ? arrivals.indexOf(fits[fits.length - 1]) : arrivals.findIndex(reachable)
  const chosenIdx = idx >= 0 ? idx : arrivals.length - 1
  const boardAt = arrivals[chosenIdx]
  const leaveAt = Math.max(boardAt - (beforeMin + CATCH_BUFFER_MIN) * MIN, now)
  const { segments } = buildSegments(trip.legs, leaveAt, CATCH_BUFFER_MIN, busIdx)
  const waitSeg = segments.find((s) => s.kind === 'wait')
  if (waitSeg) {
    waitSeg.endAt = boardAt
    waitSeg.startAt = boardAt - CATCH_BUFFER_MIN * MIN
  }
  const next = arrivals[chosenIdx + 1]
  return {
    leaveAt,
    arriveAt: boardAt + rideAndAfterMin * MIN,
    segments,
    bus: { service: bus.service, boardAt, headwayAfterMin: next ? Math.round((next - boardAt) / MIN) : null },
    lateByMin: Math.max(0, Math.round((boardAt + rideAndAfterMin * MIN - arriveBy) / MIN)),
    busDataMissing: false,
  }
}
