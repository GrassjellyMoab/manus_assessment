import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { PlanRequest, PlannedRoute, RouteRequest, RouteResult } from '../core/ipc'
import type { BusLeg, Leg, MrtLeg, MrtLine, WalkLeg } from '../core/types'

const UA = 'LeaveBy-prototype/0.1 (local desktop app)'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Average platform wait added to a rail leg, because Google's step time is ride time only. */
const RAIL_WAIT_MIN = 3

export const mapsUrl = (r: RouteRequest) =>
  `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(r.from)}&destination=${encodeURIComponent(r.to)}&travelmode=${r.kind === 'walk' ? 'walking' : 'transit'}`

async function getJson(url: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.json())?.error?.message ?? ''
    } catch {}
    throw new Error(`Map service ${res.status}${detail ? `: ${detail}` : ''}`)
  }
  return res.json()
}

const secs = (d: string | undefined) => (d ? parseInt(d, 10) : 0)
const mins = (s: number) => Math.max(1, Math.round(s / 60))

async function computeRoutes(body: object, googleKey: string, mask: string): Promise<any[]> {
  const j = await getJson('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': googleKey, 'X-Goog-FieldMask': mask },
    body: JSON.stringify({ regionCode: 'SG', languageCode: 'en', ...body }),
  })
  if (!j.routes?.length) throw new Error('Google found no route between those places')
  return j.routes
}

// ---- Single leg lookup (used by the "Get map time" button) ----
async function googleLeg(r: RouteRequest, key: string): Promise<RouteResult> {
  const routes = await computeRoutes(
    { origin: { address: r.from }, destination: { address: r.to }, travelMode: r.kind === 'walk' ? 'WALK' : 'TRANSIT' },
    key,
    'routes.duration,routes.distanceMeters',
  )
  const km = ((routes[0].distanceMeters ?? 0) / 1000).toFixed(2)
  const min = mins(secs(routes[0].duration))
  return { min, source: 'google', summary: `${km} km, ${min} min`, url: mapsUrl(r) }
}

async function geocode(q: string): Promise<{ lat: number; lon: number }> {
  const j = await getJson(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=sg&q=${encodeURIComponent(q)}`)
  if (!j[0]) throw new Error(`Couldn't find "${q}" in Singapore`)
  return { lat: Number(j[0].lat), lon: Number(j[0].lon) }
}

async function osmLeg(r: RouteRequest): Promise<RouteResult> {
  if (r.kind !== 'walk') throw new Error('Bus and MRT times need a Google Maps key (GOOGLE_MAPS_API_KEY). Walk legs work without one.')
  const a = await geocode(r.from)
  await sleep(1100)
  const b = await geocode(r.to)
  const j = await getJson(`https://routing.openstreetmap.de/routed-foot/route/v1/foot/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`)
  const route = j.routes?.[0]
  if (!route) throw new Error('No walking route found')
  return { min: mins(route.duration), source: 'osm', summary: `${(route.distance / 1000).toFixed(2)} km on foot`, url: mapsUrl(r) }
}

export async function lookupRoute(r: RouteRequest, googleKey: string | null): Promise<RouteResult | { error: string }> {
  try {
    if (!r.from.trim() || !r.to.trim()) throw new Error('Enter both a from and a to place')
    return googleKey ? await googleLeg(r, googleKey) : await osmLeg(r)
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Map lookup failed' }
  }
}

// ---- LTA bus stop codes, so Google's bus stops can be matched to live arrivals ----
interface BusStop {
  c: string
  n: string
  la: number
  lo: number
}
let stopsMemo: BusStop[] | null = null
async function loadBusStops(ltaKey: string, cacheFile: string): Promise<BusStop[]> {
  if (stopsMemo) return stopsMemo
  if (existsSync(cacheFile) && Date.now() - statSync(cacheFile).mtimeMs < 14 * 24 * 3600_000) {
    stopsMemo = JSON.parse(readFileSync(cacheFile, 'utf8'))
    return stopsMemo!
  }
  const all: BusStop[] = []
  for (let skip = 0; skip < 10_000; skip += 500) {
    const j = await getJson(`https://datamall2.mytransport.sg/ltaodataservice/BusStops?$skip=${skip}`, { headers: { AccountKey: ltaKey } })
    if (!j.value?.length) break
    for (const s of j.value) all.push({ c: s.BusStopCode, n: s.Description, la: s.Latitude, lo: s.Longitude })
  }
  mkdirSync(dirname(cacheFile), { recursive: true })
  writeFileSync(cacheFile, JSON.stringify(all))
  stopsMemo = all
  return all
}
const meters = (la1: number, lo1: number, la2: number, lo2: number) => Math.hypot((la1 - la2) * 111_000, (lo1 - lo2) * 111_000 * Math.cos((la1 * Math.PI) / 180))
async function matchStop(name: string, la: number, lo: number, ltaKey: string | null, cacheFile: string): Promise<string> {
  if (!ltaKey) return ''
  try {
    const stops = await loadBusStops(ltaKey, cacheFile)
    let best: BusStop | null = null
    let bestD = 120
    for (const s of stops) {
      const d = meters(la, lo, s.la, s.lo)
      const nameBonus = s.n.toLowerCase().includes(name.toLowerCase().slice(0, 6)) ? 40 : 0
      if (d - nameBonus < bestD) {
        best = s
        bestD = d - nameBonus
      }
    }
    return best?.c ?? ''
  } catch {
    return ''
  }
}

// ---- Full route planning (Google transit directions to legs) ----
function lineOf(name: string, short: string, vehicle: string): MrtLine {
  const n = name.toLowerCase()
  const s = short.toUpperCase()
  if (vehicle === 'TRAM' || /lrt/.test(n)) return 'LRT'
  if (/north.?east/.test(n) || s === 'NE') return 'NEL'
  if (/east.?west|changi airport/.test(n) || s === 'EW' || s === 'CG') return 'EWL'
  if (/north.?south/.test(n) || s === 'NS') return 'NSL'
  if (/circle/.test(n) || s === 'CC') return 'CCL'
  if (/downtown/.test(n) || s === 'DT') return 'DTL'
  if (/thomson|east coast/.test(n) || s === 'TE') return 'TEL'
  return 'LRT'
}
const stationName = (n: string) => n.replace(/\s*(MRT|LRT)?\s*(Station|Stn)?\s*$/i, '').trim() || n

export async function planRoutes(req: PlanRequest, googleKey: string | null, ltaKey: string | null, cacheFile: string): Promise<PlannedRoute[] | { error: string }> {
  try {
    if (!googleKey) throw new Error('Planning a full route needs GOOGLE_MAPS_API_KEY in your .env')
    if (!req.from.trim() || !req.to.trim()) throw new Error('Enter both a from and a to place')
    const routes = await computeRoutes(
      {
        origin: { address: req.from },
        destination: { address: req.to },
        travelMode: 'TRANSIT',
        computeAlternativeRoutes: true,
        ...(req.arriveAt && Date.parse(req.arriveAt) > Date.now() ? { arrivalTime: req.arriveAt } : {}),
      },
      googleKey,
      'routes.duration,routes.legs.steps',
    )
    const out = new Map<string, PlannedRoute>()
    let n = 0
    for (const r of routes) {
      const legs: Leg[] = []
      let walkS = 0
      const id = () => `g${Date.now().toString(36)}${n++}`
      const flushWalk = (label: string) => {
        if (walkS >= 30) legs.push({ id: id(), kind: 'walk', label, autoMin: mins(walkS), map: { min: mins(walkS), source: 'google', at: Date.now(), summary: 'Google walking steps' } } as WalkLeg)
        walkS = 0
      }
      for (const st of r.legs[0].steps as any[]) {
        const t = st.transitDetails
        if (!t) {
          walkS += secs(st.staticDuration)
          continue
        }
        const dep = t.stopDetails.departureStop
        const arr = t.stopDetails.arrivalStop
        const vehicle: string = t.transitLine?.vehicle?.type ?? ''
        const ride = secs(st.staticDuration)
        if (vehicle === 'BUS' || vehicle === 'INTERCITY_BUS' || vehicle === 'TROLLEYBUS') {
          flushWalk(`Walk to ${dep.name}`)
          const ll = dep.location?.latLng
          const code = ll ? await matchStop(dep.name, ll.latitude, ll.longitude, ltaKey, cacheFile) : ''
          legs.push({ id: id(), kind: 'bus', stopName: dep.name, stopCode: code, service: t.transitLine?.nameShort ?? t.transitLine?.name ?? '', autoMin: mins(ride), map: { min: mins(ride), source: 'google', at: Date.now(), summary: `${t.stopCount ?? '?'} stops` } } as BusLeg)
        } else {
          const line = lineOf(t.transitLine?.name ?? '', t.transitLine?.nameShort ?? '', vehicle)
          flushWalk(`Walk to ${stationName(dep.name)} ${line === 'LRT' ? 'LRT' : 'MRT'}`)
          const min = mins(ride) + RAIL_WAIT_MIN
          legs.push({ id: id(), kind: 'mrt', line, from: stationName(dep.name), to: stationName(arr.name), autoMin: min, map: { min, source: 'google', at: Date.now(), summary: `${mins(ride)} min ride + ${RAIL_WAIT_MIN} min wait` } } as MrtLeg)
        }
      }
      flushWalk('Walk to destination')
      const key = legs.map((l) => (l.kind === 'bus' ? `b${l.service}${l.stopName}` : l.kind === 'mrt' ? `m${l.line}${l.from}${l.to}` : 'w')).join('|')
      if (out.has(key)) continue
      const total = legs.reduce((a, l) => a + l.autoMin, 0)
      const summary = legs.filter((l) => l.kind !== 'walk').map((l) => (l.kind === 'bus' ? `Bus ${l.service}` : l.line)).join(' then ') || 'Walk'
      out.set(key, { id: `p${out.size}`, summary, totalMin: total, legs })
    }
    return [...out.values()].sort((a, b) => a.totalMin - b.totalMin)
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Route planning failed' }
  }
}
