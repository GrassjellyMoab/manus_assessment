import { type Ms, MIN } from './types'

export const LOCK_WINDOW_MIN = 15
export const MIN_ANNOUNCE_MIN = 2

export type Held = 'later-blocked' | 'too-small' | null

/**
 * Decide which leave-by time the user sees.
 * Near departure the time may only move earlier. Tiny moves are not announced.
 */
export function stabilise(prev: Ms | null, next: Ms, now: Ms): { leaveAt: Ms; changed: boolean; held: Held } {
  if (prev == null) return { leaveAt: next, changed: true, held: null }
  if (Math.abs(next - prev) < MIN_ANNOUNCE_MIN * MIN) return { leaveAt: prev, changed: false, held: next === prev ? null : 'too-small' }
  if (prev - now <= LOCK_WINDOW_MIN * MIN && next > prev) return { leaveAt: prev, changed: false, held: 'later-blocked' }
  return { leaveAt: next, changed: true, held: null }
}

/** Seconds between recomputes: sparse when far, dense when close. */
export function recomputeEveryMs(leaveAt: Ms, now: Ms): number {
  const left = (leaveAt - now) / MIN
  if (left > 60) return 15 * MIN
  if (left > 30) return 10 * MIN
  if (left > 10) return 3 * MIN
  return 1 * MIN
}
