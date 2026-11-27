import type { Estimate, Ms, SavedRoute, Source, Trip } from './types'
import type { Phase } from './phase'
import type { SimState } from './sim'

export type Mode = 'sim' | 'live'

export interface LogEntry {
  at: Ms
  kind: 'plan' | 'change' | 'held' | 'phase' | 'info'
  text: string
  deltaMin?: number
  trigger?: string
}

export interface TripRun {
  tripId: string
  arriveByAt: Ms
  estimate: Estimate | null
  announcedLeaveAt: Ms | null
  phase: Phase
  log: LogEntry[]
  missed: { nextBus: string | null; arriveAt: Ms; lateByMin: number } | null
  leftAt: Ms | null
}

export interface HistoryEntry {
  id: string
  tripId: string
  name: string
  arriveByAt: Ms
  outcome: 'on-time' | 'late' | 'skipped'
  adjustmentMin: number
  lateWithoutAdjustments: boolean
}

export interface Snapshot {
  now: Ms
  speed: number
  mode: Mode
  trips: Trip[]
  routes: SavedRoute[]
  runs: Record<string, TripRun>
  sim: SimState
  history: HistoryEntry[]
  stats: { total: number; rescued: number; late: number }
  sources: { buses: Source; mrt: Source; weather: Source }
  ai: { configured: boolean; model: string | null }
  focusTripId: string | null
  softTripId: string | null
  hardTripId: string | null
}

export type PhaseAction = 'snooze' | 'ack' | 'leaving' | 'skip' | 'dismiss' | 'missed-acked'

export type Action =
  | { t: 'phase'; tripId: string; e: PhaseAction }
  | { t: 'trip-save'; trip: Trip }
  | { t: 'trip-delete'; id: string }
  | { t: 'route-save'; route: SavedRoute }
  | { t: 'route-delete'; id: string }
  | { t: 'sim'; patch: Partial<SimState> }
  | { t: 'sim-skip-next-bus'; tripId: string }
  | { t: 'speed'; speed: number }
  | { t: 'jump'; tripId: string; minutesBeforeLeave: number }
  | { t: 'mode'; mode: Mode }
  | { t: 'focus'; tripId: string }
  | { t: 'demo-trip' }
  | { t: 'open-main' }

export interface RouteRequest {
  kind: 'walk' | 'bus' | 'mrt'
  from: string
  to: string
}
export interface RouteResult {
  min: number
  source: 'google' | 'osm'
  summary: string
  url: string
}

export interface PlanRequest {
  from: string
  to: string
  /** ISO time you want to arrive by. Optional; Google then picks timetable-aware options. */
  arriveAt?: string
}
export interface PlannedRoute {
  id: string
  summary: string
  totalMin: number
  legs: import('./types').Leg[]
}
