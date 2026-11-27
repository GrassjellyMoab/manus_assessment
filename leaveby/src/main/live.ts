import { holidayOn } from '../core/sim'
import type { LiveProvider } from '../core/runtime'
import { type Conditions, type MrtLine, type Rain, type Source, type Trip, type Ms, MIN } from '../core/types'

interface Cache<T> {
  at: number
  value: T
}

const TTL_WEATHER = 5 * 60_000
const TTL_LTA = 30_000

const LINES: Record<string, MrtLine> = { EWL: 'EWL', NSL: 'NSL', NEL: 'NEL', CCL: 'CCL', DTL: 'DTL', TEL: 'TEL' }

const rainOf = (forecast: string): Rain => {
  const f = forecast.toLowerCase()
  if (/heavy|thundery/.test(f)) return 'heavy'
  if (/rain|showers/.test(f)) return 'light'
  return 'none'
}

export function createLiveProvider(opts: { ltaKey: string | null }): LiveProvider {
  const status: { buses: Source; mrt: Source; weather: Source } = {
    buses: opts.ltaKey ? 'unavailable' : 'unavailable',
    mrt: 'unavailable',
    weather: 'unavailable',
  }
  let weather: Cache<Record<string, string>> | null = null
  let alerts: Cache<Conditions['mrtAlerts']> | null = null
  const buses = new Map<string, Cache<Ms[]>>()

  async function getWeather(): Promise<Record<string, string> | null> {
    if (weather && Date.now() - weather.at < TTL_WEATHER) return weather.value
    try {
      const res = await fetch('https://api-open.data.gov.sg/v2/real-time/api/two-hr-forecast', { signal: AbortSignal.timeout(6000) })
      const j = (await res.json()) as { data?: { items?: { forecasts?: { area: string; forecast: string }[] }[] } }
      const out: Record<string, string> = {}
      for (const f of j.data?.items?.[0]?.forecasts ?? []) out[f.area.toLowerCase()] = f.forecast
      weather = { at: Date.now(), value: out }
      status.weather = 'live'
      return out
    } catch {
      status.weather = 'unavailable'
      return weather?.value ?? null
    }
  }

  async function lta<T>(path: string): Promise<T | null> {
    if (!opts.ltaKey) return null
    try {
      const res = await fetch(`https://datamall2.mytransport.sg/ltaodataservice/${path}`, {
        headers: { AccountKey: opts.ltaKey, accept: 'application/json' },
        signal: AbortSignal.timeout(6000),
      })
      if (!res.ok) return null
      return (await res.json()) as T
    } catch {
      return null
    }
  }

  async function getAlerts(): Promise<Conditions['mrtAlerts'] | null> {
    if (alerts && Date.now() - alerts.at < TTL_LTA) return alerts.value
    const j = await lta<{ value?: { Status?: number; AffectedSegments?: { Line: string }[]; Message?: { Content: string }[] } }>('TrainServiceAlerts')
    if (!j) {
      status.mrt = 'unavailable'
      return null
    }
    const v = j.value
    const list: Conditions['mrtAlerts'] = []
    if (v && v.Status === 2) {
      for (const seg of v.AffectedSegments ?? []) {
        const line = LINES[seg.Line]
        if (line) list.push({ line, severity: 'major', text: v.Message?.[0]?.Content?.slice(0, 80) ?? `${line} disruption` })
      }
    }
    alerts = { at: Date.now(), value: list }
    status.mrt = 'live'
    return list
  }

  async function getBus(stopCode: string, service: string, now: Ms): Promise<Ms[] | null> {
    const key = `${stopCode}:${service}`
    const c = buses.get(key)
    if (c && Date.now() - c.at < TTL_LTA) return c.value
    const j = await lta<{ Services?: { NextBus?: { EstimatedArrival?: string }; NextBus2?: { EstimatedArrival?: string }; NextBus3?: { EstimatedArrival?: string } }[] }>(`v3/BusArrival?BusStopCode=${stopCode}&ServiceNo=${service}`)
    const s = j?.Services?.[0]
    if (!s) {
      status.buses = 'unavailable'
      return null
    }
    const times = [s.NextBus, s.NextBus2, s.NextBus3]
      .map((b) => (b?.EstimatedArrival ? Date.parse(b.EstimatedArrival) : NaN))
      .filter((t) => Number.isFinite(t) && t >= now - MIN)
    buses.set(key, { at: Date.now(), value: times })
    status.buses = 'live'
    return times
  }

  return {
    sources: () => ({ ...status }),
    async conditions(trip: Trip, now: Ms): Promise<Conditions> {
      const [w, mrt] = await Promise.all([getWeather(), getAlerts()])
      let rain: Rain = 'none'
      if (w) {
        for (const area of trip.weatherAreas) {
          const f = w[area.toLowerCase()]
          if (f) {
            const r = rainOf(f)
            if (r === 'heavy' || (r === 'light' && rain === 'none')) rain = r
          }
        }
      }
      let busArrivals: Record<string, Ms[]> | null = null
      for (const l of trip.legs) {
        if (l.kind !== 'bus') continue
        const t = await getBus(l.stopCode, l.service, now)
        if (t) (busArrivals ??= {})[l.service] = t
      }
      return {
        now,
        busArrivals,
        mrtAlerts: mrt ?? [],
        rain,
        holiday: holidayOn(now),
        destOpen: true,
        sources: { ...status },
      }
    },
  }
}
