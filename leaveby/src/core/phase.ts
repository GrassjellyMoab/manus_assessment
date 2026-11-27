import { type Ms, MIN } from './types'

export type Phase =
  | { kind: 'idle' }
  | { kind: 'soft'; snoozedUntil: Ms | null; acked: boolean }
  | { kind: 'hard' }
  | { kind: 'dismissed'; at: Ms }
  | { kind: 'missed' }
  | { kind: 'left'; at: Ms }
  | { kind: 'skipped' }

export type PhaseEvent =
  | { type: 'tick'; now: Ms; leaveAt: Ms; packMin: number; boardAt: Ms | null }
  | { type: 'snooze'; now: Ms }
  | { type: 'ack' }
  | { type: 'leaving'; now: Ms }
  | { type: 'skip' }
  | { type: 'dismiss'; now: Ms }
  | { type: 'missed-acked'; now: Ms }

export const SNOOZE_MIN = 2

export const idle: Phase = { kind: 'idle' }

/** Pure reducer. Terminal phases (left, skipped) ignore everything. */
export function reduce(p: Phase, e: PhaseEvent): Phase {
  if (p.kind === 'left' || p.kind === 'skipped') return p
  switch (e.type) {
    case 'leaving':
      return { kind: 'left', at: e.now }
    case 'skip':
      return { kind: 'skipped' }
    case 'snooze':
      return p.kind === 'soft' ? { kind: 'soft', snoozedUntil: e.now + SNOOZE_MIN * MIN, acked: false } : p
    case 'ack':
      return p.kind === 'soft' ? { ...p, acked: true } : p
    case 'dismiss':
      return p.kind === 'hard' ? { kind: 'dismissed', at: e.now } : p
    case 'missed-acked':
      return p.kind === 'missed' ? { kind: 'hard' } : p
    case 'tick': {
      const hardAt = e.leaveAt
      const softAt = e.leaveAt - e.packMin * MIN
      if (p.kind === 'idle') {
        if (e.now >= hardAt) return { kind: 'hard' }
        if (e.now >= softAt) return { kind: 'soft', snoozedUntil: null, acked: false }
        return p
      }
      if (p.kind === 'soft') return e.now >= hardAt ? { kind: 'hard' } : p
      if (p.kind === 'dismissed') {
        const gone = e.boardAt ?? e.leaveAt + 3 * MIN
        return e.now >= gone ? { kind: 'missed' } : p
      }
      return p
    }
  }
}

export const isSoftVisible = (p: Phase, now: Ms) =>
  p.kind === 'soft' && !p.acked && (p.snoozedUntil == null || now >= p.snoozedUntil)
