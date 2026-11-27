import { useEffect, useState } from 'react'
import type { Leg } from '@core/types'
import type { Action, PlanRequest, PlannedRoute, RouteRequest, RouteResult, Snapshot } from '@core/ipc'

declare global {
  interface Window {
    lb: {
      snapshot: () => Promise<Snapshot>
      onSnapshot: (cb: (s: Snapshot) => void) => () => void
      act: (a: Action) => Promise<void>
      route: (r: RouteRequest) => Promise<RouteResult | { error: string }>
      plan: (r: PlanRequest) => Promise<PlannedRoute[] | { error: string }>
      pickAudio: () => Promise<{ name: string; path: string } | { error: string } | null>
      readAudio: (p: string) => Promise<string | null>
      previewFloaters: () => Promise<void>
      mapsSource: () => Promise<'google' | 'osm'>
    }
  }
}

export const act = (a: Action) => window.lb.act(a)

export function useSnapshot(): Snapshot | null {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  useEffect(() => {
    void window.lb.snapshot().then(setSnap)
    return window.lb.onSnapshot(setSnap)
  }, [])
  return snap
}

/** Look up a map time for a leg. Returns the leg fields to merge, or an error message. */
export async function fetchLegRoute(leg: Leg): Promise<{ patch: Partial<Leg>; url: string } | { error: string }> {
  if (!leg.route) return { error: 'Add a from and to place first' }
  const r = await window.lb.route({ kind: leg.kind, from: leg.route.from, to: leg.route.to })
  if ('error' in r) return r
  return { patch: { autoMin: r.min, map: { min: r.min, source: r.source, at: Date.now(), summary: r.summary } } as Partial<Leg>, url: r.url }
}
