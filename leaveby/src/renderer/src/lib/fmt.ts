import type { MrtLine } from '@core/types'

export const hhmm = (ms: number) => new Date(ms).toLocaleTimeString('en-SG', { hour: '2-digit', minute: '2-digit', hour12: false })

export function until(ms: number, now: number): { text: string; mins: number; past: boolean } {
  const mins = Math.round((ms - now) / 60_000)
  const past = ms - now <= 0
  const a = Math.abs(mins)
  const text = a >= 60 ? `${Math.floor(a / 60)}h ${String(a % 60).padStart(2, '0')}m` : `${a} min`
  return { text, mins, past }
}

export const LINE_COLOR: Record<MrtLine, string> = {
  EWL: 'var(--line-ewl)',
  NSL: 'var(--line-nsl)',
  NEL: 'var(--line-nel)',
  CCL: 'var(--line-ccl)',
  DTL: 'var(--line-dtl)',
  TEL: 'var(--line-tel)',
  LRT: '#8a9a8e',
}

export const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function repeatLabel(r: { kind: 'days'; days: number[] } | { kind: 'once'; date: string }): string {
  if (r.kind === 'once') return `Once, ${r.date}`
  const d = [...r.days].sort()
  if (d.join() === '1,2,3,4,5') return 'Weekdays'
  if (d.length === 7) return 'Every day'
  if (d.join() === '0,6') return 'Weekends'
  return d.map((x) => DAY_NAMES[x]).join(' ')
}
