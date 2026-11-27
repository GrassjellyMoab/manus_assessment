export type Ms = number
export const MIN = 60_000

export type MrtLine = 'EWL' | 'NSL' | 'NEL' | 'CCL' | 'DTL' | 'TEL' | 'LRT'

interface LegBase {
  id: string
  autoMin: number
  overrideMin?: number
  route?: { from: string; to: string }
  map?: { min: number; source: 'google' | 'osm'; at: Ms; summary: string }
}
export type WalkLeg = LegBase & { kind: 'walk'; label: string }
export type BusLeg = LegBase & { kind: 'bus'; stopName: string; stopCode: string; service: string }
export type MrtLeg = LegBase & { kind: 'mrt'; line: MrtLine; from: string; to: string }
export type Leg = WalkLeg | BusLeg | MrtLeg

export type Repeat =
  | { kind: 'days'; days: number[] }
  | { kind: 'once'; date: string }

export type SoundId = 'fire' | 'siren' | 'bell' | 'chime' | 'arcade' | 'custom' | 'none'
export type FloaterMode = 'off' | 'hard' | 'soft-hard'
export interface AlertProfile {
  sound: SoundId
  customName?: string
  customPath?: string
  volume: number
  softSound: boolean
  floaters: FloaterMode
}
export const defaultAlert: AlertProfile = { sound: 'chime', volume: 0.7, softSound: true, floaters: 'off' }
export const alertOf = (t: Trip): AlertProfile => ({ ...defaultAlert, ...(t.alert ?? {}) })
export interface SavedRoute {
  id: string
  name: string
  from: string
  to: string
  legs: Leg[]
  updatedAt: Ms
}
export interface Trip {
  id: string
  name: string
  destination: string
  hours?: { open: string; close: string }
  arriveBy: string
  repeat: Repeat
  legs: Leg[]
  packMin: number
  weatherAreas: string[]
  routeId?: string
  alert?: AlertProfile
}

export type Rain = 'none' | 'light' | 'heavy'
export type Severity = 'minor' | 'major'

export interface Conditions {
  now: Ms
  busArrivals: Record<string, Ms[]> | null
  mrtAlerts: { line: MrtLine; severity: Severity; text: string }[]
  rain: Rain
  holiday: string | null
  destOpen: boolean
  sources: { buses: Source; mrt: Source; weather: Source }
}
export type Source = 'live' | 'sim' | 'unavailable'

export type Trigger = 'rain' | 'mrt' | 'bus' | 'holiday' | 'buffer' | 'destination' | 'ai'

export interface Adjustment {
  min: number
  reason: string
  trigger: Trigger
}

export interface Segment {
  legId: string | null
  label: string
  kind: 'walk' | 'bus' | 'mrt' | 'wait'
  startAt: Ms
  endAt: Ms
  source: 'auto' | 'override' | 'live' | 'estimate'
}

export interface Baseline {
  leaveAt: Ms
  arriveAt: Ms
  segments: Segment[]
  bus: { service: string; boardAt: Ms; headwayAfterMin: number | null } | null
  lateByMin: number
  busDataMissing: boolean
}

export interface AdvisorOutput {
  adjustments: Adjustment[]
  warnings: string[]
  summary: string
}

export interface Estimate {
  tripId: string
  computedAt: Ms
  arriveByAt: Ms
  baseline: Baseline
  plan: Baseline
  adjustments: Adjustment[]
  warnings: string[]
  summary: string
  finalLeaveAt: Ms
  source: 'ai' | 'rules'
  degraded: string | null
}

export const effectiveMin = (l: Leg) => l.overrideMin ?? l.autoMin
