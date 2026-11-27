import { useEffect, useState } from 'react'
import { Bookmark, Check, Loader2, MapPinned, Pause, Play, Plus, Trash2, Upload, Waypoints } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { LegRoute } from '@/components/leg-route'
import { act, useSnapshot } from '@/lib/snapshot'
import { DAYS, LINE_COLOR } from '@/lib/fmt'
import { SOUNDS, startAlarm, type Playing } from '@/lib/alarm'
import { cn } from '@/lib/utils'
import type { PlannedRoute } from '@core/ipc'
import { alertOf, defaultAlert, effectiveMin, type AlertProfile, type FloaterMode, type Leg, type MrtLine, type SavedRoute, type SoundId, type Trip } from '@core/types'

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const blank = (): Trip => ({
  id: `trip-${Date.now().toString(36)}`,
  name: '',
  destination: '',
  arriveBy: '09:00',
  repeat: { kind: 'days', days: [1, 2, 3, 4, 5] },
  packMin: 10,
  weatherAreas: ['Clementi'],
  legs: [],
})
const num = (v: string, d: number) => (Number.isFinite(Number(v)) && v.trim() !== '' ? Math.max(0, Math.min(180, Math.round(Number(v)))) : d)
const MRT_LINES: MrtLine[] = ['EWL', 'NSL', 'NEL', 'CCL', 'DTL', 'TEL', 'LRT']
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
const newId = () => `l${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`

/** Next time the trip needs you there, as ISO. Helps Google pick timetable-aware options. */
function nextArriveIso(t: Trip): string {
  const [h, m] = t.arriveBy.split(':').map(Number)
  const at = new Date()
  if (t.repeat.kind === 'once') {
    const [y, mo, d] = t.repeat.date.split('-').map(Number)
    at.setFullYear(y, mo - 1, d)
  }
  at.setHours(h || 0, m || 0, 0, 0)
  if (at.getTime() < Date.now()) at.setDate(at.getDate() + 1)
  return at.toISOString()
}

export function TripEditor({ open, trip, onClose, startOnNewRoute }: { open: boolean; trip: Trip | null; onClose: () => void; startOnNewRoute?: boolean }) {
  const snap = useSnapshot()
  const saved = snap?.routes ?? []
  const [t, setT] = useState<Trip>(blank)
  const [once, setOnce] = useState(false)
  const [tab, setTab] = useState('basics')
  const [src, setSrc] = useState<'saved' | 'new'>('saved')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [planning, setPlanning] = useState(false)
  const [options, setOptions] = useState<PlannedRoute[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [routeName, setRouteName] = useState('')
  const [mapOpen, setMapOpen] = useState<Record<string, boolean>>({})
  useEffect(() => {
    if (!open) return
    const next = trip ?? blank()
    setT(next)
    setOnce(next.repeat.kind === 'once')
    setTab(startOnNewRoute ? 'route' : 'basics')
    setOptions(null)
    setErr(null)
    const r = saved.find((x) => x.id === next.routeId)
    setSrc(startOnNewRoute || (next.legs.length === 0 && saved.length === 0) ? 'new' : 'saved')
    setFrom(r?.from ?? '')
    setTo(r?.to ?? next.destination)
    setRouteName(r?.name ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, trip, startOnNewRoute])
  const setLeg = (id: string, patch: Partial<Leg>) => setT((x) => ({ ...x, legs: x.legs.map((l) => (l.id === id ? ({ ...l, ...patch } as Leg) : l)) }))
  const addLeg = (kind: Leg['kind']) =>
    setT((x) => {
      const id = newId()
      const leg: Leg = kind === 'walk' ? { id, kind, label: 'Walk', autoMin: 5 } : kind === 'bus' ? { id, kind, stopName: 'Bus stop', stopCode: '', service: '', autoMin: 12 } : { id, kind, line: 'EWL', from: '', to: '', autoMin: 20 }
      return { ...x, legs: [...x.legs, leg] }
    })
  const useSaved = (r: SavedRoute) => {
    setT((x) => ({ ...x, routeId: r.id, legs: clone(r.legs), destination: x.destination || r.to.split(',')[0] }))
    setFrom(r.from)
    setTo(r.to)
    setRouteName(r.name)
  }
  const plan = async () => {
    setPlanning(true)
    setErr(null)
    setOptions(null)
    const r = await window.lb.plan({ from, to, arriveAt: nextArriveIso(t) })
    setPlanning(false)
    if ('error' in r) setErr(r.error)
    else setOptions(r)
  }
  const saveRoute = () => {
    const id = t.routeId && saved.some((r) => r.id === t.routeId) ? t.routeId : `route-${Date.now().toString(36)}`
    act({ t: 'route-save', route: { id, name: routeName.trim() || `${from} to ${to}`, from, to, legs: clone(t.legs), updatedAt: Date.now() } })
    setT((x) => ({ ...x, routeId: id }))
    setSrc('saved')
  }
  const al = alertOf(t)
  const setAlert = (patch: Partial<AlertProfile>) => setT((x) => ({ ...x, alert: { ...alertOf(x), ...patch } }))
  const [playing, setPlaying] = useState<Playing | null>(null)
  useEffect(() => () => playing?.stop(), [playing])
  useEffect(() => {
    if (!open) setPlaying(null)
  }, [open])
  const toggleTest = async () => {
    if (playing) return setPlaying(null)
    const h = await startAlarm(al, false)
    setPlaying(h)
    setTimeout(() => setPlaying((p) => (p === h ? null : p)), 4200)
  }
  const pickAudio = async () => {
    const r = await window.lb.pickAudio()
    if (!r) return
    if ('error' in r) return setErr(r.error)
    setAlert({ sound: 'custom', customName: r.name, customPath: r.path })
  }
  const valid = t.name.trim() && /^\d{2}:\d{2}$/.test(t.arriveBy) && t.legs.length > 0
  const total = t.legs.reduce((a, l) => a + effectiveMin(l), 0)
  const exists = !!trip && !!snap?.trips.some((x) => x.id === trip.id)
  const why = !t.name.trim() ? 'Give the trip a name on Basics' : !/^\d{2}:\d{2}$/.test(t.arriveBy) ? 'Set an arrive-by time' : t.legs.length === 0 ? 'Add a route on Route' : ''
  const save = () => {
    const rt = saved.find((r) => r.id === t.routeId)
    if (rt) {
      const same = rt.legs.length === t.legs.length && rt.legs.every((l, i) => l.id === t.legs[i].id)
      const legs = same ? rt.legs.map((l, i) => ({ ...l, overrideMin: t.legs[i].overrideMin }) as Leg) : clone(t.legs)
      act({ t: 'route-save', route: { ...rt, legs, updatedAt: Date.now() } })
    }
    const repeat = once ? { kind: 'once' as const, date: t.repeat.kind === 'once' ? t.repeat.date : today() } : t.repeat.kind === 'days' ? t.repeat : { kind: 'days' as const, days: [1, 2, 3, 4, 5] }
    act({ t: 'trip-save', trip: { ...t, name: t.name.trim(), repeat } })
    act({ t: 'focus', tripId: t.id })
    onClose()
  }
  const soundOptions: { id: SoundId; label: string; hint: string }[] = [...SOUNDS, { id: 'custom', label: 'My own audio', hint: al.customName ?? 'Pick a file' }, { id: 'none', label: 'Silent', hint: 'Visual only' }]
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[780px]">
        <DialogHeader>
          <DialogTitle>{exists ? 'Edit trip' : 'New trip'}</DialogTitle>
          <DialogDescription>Set when you must arrive. Pick a saved route or make a new one. LeaveBy works out when to go.</DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-4 border-b border-border">
            <TabsTrigger value="basics">Basics</TabsTrigger>
            <TabsTrigger value="route">Route</TabsTrigger>
            <TabsTrigger value="alerts">Alerts</TabsTrigger>
          </TabsList>

          <TabsContent value="basics" className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="n">Name</Label>
                <Input id="n" value={t.name} placeholder="Office" onChange={(e) => setT({ ...t, name: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="d">Destination</Label>
                <Input id="d" value={t.destination} placeholder="Raffles Place" onChange={(e) => setT({ ...t, destination: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="a">Arrive by</Label>
                <Input id="a" type="time" value={t.arriveBy} onChange={(e) => setT({ ...t, arriveBy: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="p">Packing time (min)</Label>
                <Input id="p" inputMode="numeric" value={t.packMin} onChange={(e) => setT({ ...t, packMin: num(e.target.value, 0) })} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="o">Opens (optional)</Label>
                <Input id="o" type="time" value={t.hours?.open ?? ''} onChange={(e) => setT({ ...t, hours: e.target.value ? { open: e.target.value, close: t.hours?.close ?? '22:00' } : undefined })} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="c">Closes (optional)</Label>
                <Input id="c" type="time" value={t.hours?.close ?? ''} onChange={(e) => setT({ ...t, hours: e.target.value ? { open: t.hours?.open ?? '00:00', close: e.target.value } : undefined })} />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Label>Repeats</Label>
              <div className="flex flex-wrap items-center gap-3">
                <ToggleGroup type="single" value={once ? 'once' : 'days'} onValueChange={(v) => v && setOnce(v === 'once')}>
                  <ToggleGroupItem value="days">Days</ToggleGroupItem>
                  <ToggleGroupItem value="once">One-off</ToggleGroupItem>
                </ToggleGroup>
                {once ? (
                  <Input
                    type="date"
                    className="w-44"
                    aria-label="Date"
                    value={t.repeat.kind === 'once' ? t.repeat.date : today()}
                    onChange={(e) => setT({ ...t, repeat: { kind: 'once', date: e.target.value } })}
                  />
                ) : (
                  <ToggleGroup type="multiple" value={(t.repeat.kind === 'days' ? t.repeat.days : []).map(String)} onValueChange={(v) => setT({ ...t, repeat: { kind: 'days', days: v.map(Number) } })}>
                    {DAYS.map((d, i) => (
                      <ToggleGroupItem key={i} value={String(i)} aria-label={`Day ${i}`} className="min-w-8 px-0">
                        {d}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="route" className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <ToggleGroup type="single" value={src} onValueChange={(v) => v && setSrc(v as 'saved' | 'new')}>
                <ToggleGroupItem value="saved">
                  <Bookmark className="size-3.5" /> Saved routes ({saved.length})
                </ToggleGroupItem>
                <ToggleGroupItem value="new">
                  <Waypoints className="size-3.5" /> New route
                </ToggleGroupItem>
              </ToggleGroup>
              <span className="font-mono text-[11px] text-muted-foreground">Door to door {total} min</span>
            </div>

            {src === 'saved' ? (
              saved.length === 0 ? (
                <p className="rounded-md border border-dashed border-border p-4 text-[13px] text-muted-foreground">No saved routes yet. Make one under New route, tweak the times, then save it to reuse next time.</p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {saved.map((r) => {
                    const on = t.routeId === r.id
                    return (
                      <div key={r.id} className={cn('flex items-center gap-3 rounded-md border px-3 py-2', on ? 'border-primary bg-primary/5' : 'border-border')}>
                        <button type="button" className="flex min-w-0 flex-1 flex-col items-start text-left" onClick={() => useSaved(r)}>
                          <span className="flex items-center gap-2 text-[13px] font-medium">
                            {on && <Check className="size-3.5 text-primary" />}
                            {r.name}
                          </span>
                          <span className="w-full truncate text-[11px] text-muted-foreground">
                            {r.from} to {r.to} · {r.legs.reduce((a, l) => a + effectiveMin(l), 0)} min · {r.legs.filter((l) => l.overrideMin != null).length} edited
                          </span>
                        </button>
                        <Button size="icon" variant="ghost" className="size-8 text-muted-foreground" aria-label={`Delete route ${r.name}`} onClick={() => act({ t: 'route-delete', id: r.id })}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )
            ) : (
              <div className="flex flex-col gap-3">
                <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="rf">From</Label>
                    <Input id="rf" value={from} placeholder="681A Punggol Drive" onChange={(e) => setFrom(e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="rt">To</Label>
                    <Input id="rt" value={to} placeholder="The Centrepoint, Orchard Road" onChange={(e) => setTo(e.target.value)} />
                  </div>
                  <Button disabled={planning || !from.trim() || !to.trim()} onClick={plan}>
                    {planning ? <Loader2 className="animate-spin" /> : <MapPinned />}
                    Get route from Google
                  </Button>
                </div>
                {err && <p className="text-[12px] text-destructive">{err}</p>}
                {options && (
                  <div className="flex flex-col gap-1.5">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Google suggests</span>
                    {options.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => {
                          setT((x) => ({ ...x, routeId: undefined, legs: clone(o.legs) }))
                          setRouteName(`${from} to ${to}`)
                        }}
                        className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-left hover:border-primary"
                      >
                        <span className="text-[13px] font-medium">{o.summary}</span>
                        <span className="font-mono text-[12px] text-muted-foreground">{o.totalMin} min · {o.legs.length} legs · use this</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between">
                <Label>Legs, in order. Your time always wins.</Label>
                <span className="text-[11px] text-muted-foreground">Auto is the map time. Mine overrides it.</span>
              </div>
              {t.legs.length === 0 && <p className="rounded-md border border-dashed border-border p-3 text-[12.5px] text-muted-foreground">No legs yet. Pick a saved route, get one from Google, or add legs by hand.</p>}
              {t.legs.map((l) => (
                <div key={l.id} className="flex flex-col gap-2 rounded-md border border-border p-2">
                  <div className="flex items-center gap-2">
                    <span className="w-9 font-mono text-[10px] font-bold uppercase" style={{ color: l.kind === 'mrt' ? LINE_COLOR[l.line] : 'var(--primary)' }}>
                      {l.kind === 'mrt' ? l.line : l.kind}
                    </span>
                    {l.kind === 'walk' && <Input className="h-8 flex-1" value={l.label} onChange={(e) => setLeg(l.id, { label: e.target.value })} aria-label="Walk label" />}
                    {l.kind === 'bus' && (
                      <>
                        <Input className="h-8 flex-1" placeholder="Stop name" value={l.stopName} onChange={(e) => setLeg(l.id, { stopName: e.target.value })} aria-label="Stop name" />
                        <Input className="h-8 w-20" placeholder="Code" value={l.stopCode} onChange={(e) => setLeg(l.id, { stopCode: e.target.value })} aria-label="Stop code" />
                        <Input className="h-8 w-16" placeholder="96" value={l.service} onChange={(e) => setLeg(l.id, { service: e.target.value })} aria-label="Bus service" />
                      </>
                    )}
                    {l.kind === 'mrt' && (
                      <>
                        <select
                          aria-label="Line"
                          value={l.line}
                          onChange={(e) => setLeg(l.id, { line: e.target.value as MrtLine })}
                          className="h-8 rounded-md border border-input bg-transparent px-2 font-mono text-xs outline-none focus-visible:border-ring"
                        >
                          {MRT_LINES.map((x) => (
                            <option key={x} value={x} className="bg-popover">
                              {x}
                            </option>
                          ))}
                        </select>
                        <Input className="h-8 flex-1" placeholder="From" value={l.from} onChange={(e) => setLeg(l.id, { from: e.target.value })} aria-label="From station" />
                        <Input className="h-8 flex-1" placeholder="To" value={l.to} onChange={(e) => setLeg(l.id, { to: e.target.value })} aria-label="To station" />
                      </>
                    )}
                    <div className="flex flex-col items-end">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">{l.map ? l.map.source : 'auto'}</span>
                      <Input className="h-8 w-14 text-right" inputMode="numeric" value={l.autoMin} onChange={(e) => setLeg(l.id, { autoMin: num(e.target.value, l.autoMin) })} aria-label="Auto minutes" />
                    </div>
                    <div className="flex flex-col items-end">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-primary">mine</span>
                      <Input
                        className={cn('h-8 w-14 text-right', l.overrideMin != null && 'border-primary text-primary')}
                        inputMode="numeric"
                        placeholder="—"
                        value={l.overrideMin ?? ''}
                        onChange={(e) => setLeg(l.id, { overrideMin: e.target.value.trim() === '' ? undefined : num(e.target.value, l.autoMin) })}
                        aria-label="My minutes"
                      />
                    </div>
                    <Button size="icon" variant="ghost" className="size-8 text-muted-foreground" aria-label="Map lookup for this leg" onClick={() => setMapOpen((m) => ({ ...m, [l.id]: !m[l.id] }))}>
                      <MapPinned className="size-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="size-8 text-muted-foreground" aria-label="Remove leg" onClick={() => setT({ ...t, legs: t.legs.filter((x) => x.id !== l.id) })}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                  {mapOpen[l.id] && <LegRoute leg={l} onChange={(patch) => setLeg(l.id, patch)} />}
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2">
                {(['walk', 'bus', 'mrt'] as const).map((k) => (
                  <Button key={k} size="sm" variant="outline" onClick={() => addLeg(k)}>
                    <Plus /> {k}
                  </Button>
                ))}
                <span className="mx-1 h-5 w-px bg-border" />
                <Input className="h-8 w-48" placeholder="Name this route" value={routeName} onChange={(e) => setRouteName(e.target.value)} aria-label="Route name" />
                <Button size="sm" variant="outline" disabled={t.legs.length === 0} onClick={saveRoute}>
                  <Bookmark /> {t.routeId && saved.some((r) => r.id === t.routeId) ? 'Update saved route' : 'Save route'}
                </Button>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="alerts" className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <Label>Alarm sound</Label>
              <div className="grid grid-cols-3 gap-2">
                {soundOptions.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => (o.id === 'custom' && !al.customPath ? void pickAudio() : setAlert({ sound: o.id }))}
                    className={cn('flex flex-col items-start rounded-md border px-3 py-2 text-left transition-colors', al.sound === o.id ? 'border-primary bg-primary/10' : 'border-border hover:border-muted-foreground')}
                  >
                    <span className="text-[13px] font-medium">{o.label}</span>
                    <span className="w-full truncate text-[11px] text-muted-foreground">{o.hint}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" variant="outline" onClick={toggleTest} disabled={al.sound === 'none'}>
                  {playing ? <Pause /> : <Play />} {playing ? 'Stop' : 'Test sound'}
                </Button>
                <Button size="sm" variant="outline" onClick={pickAudio}>
                  <Upload /> {al.customPath ? 'Change my audio' : 'Use my own audio'}
                </Button>
                <label className="ml-auto flex items-center gap-2 text-[12px] text-muted-foreground">
                  Volume
                  <input type="range" min={0.1} max={1} step={0.05} value={al.volume} onChange={(e) => setAlert({ volume: Number(e.target.value) })} className="w-32 accent-[var(--primary)]" aria-label="Volume" />
                </label>
              </div>
              {err && <p className="text-[12px] text-destructive">{err}</p>}
            </div>
            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2.5">
              <div>
                <div className="text-[13px] font-medium">Play the sound on the soft card too</div>
                <div className="text-[11px] text-muted-foreground">Off means the sound only plays at the hard stage. The hard overlay repeats it until you act.</div>
              </div>
              <Switch checked={al.softSound} onCheckedChange={(v) => setAlert({ softSound: v })} aria-label="Sound on soft card" />
            </div>
            <div className="flex flex-col gap-2">
              <Label>Make it impossible to miss</Label>
              <div className="flex flex-wrap items-center gap-3">
                <ToggleGroup type="single" value={al.floaters} onValueChange={(v) => v && setAlert({ floaters: v as FloaterMode })}>
                  <ToggleGroupItem value="off">Off</ToggleGroupItem>
                  <ToggleGroupItem value="hard">Hard stage</ToggleGroupItem>
                  <ToggleGroupItem value="soft-hard">Soft and hard</ToggleGroupItem>
                </ToggleGroup>
                <Button size="sm" variant="outline" onClick={() => void window.lb.previewFloaters()}>
                  <Play /> Preview for 6 s
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">Sprites bounce across every window, over fullscreen apps. They never block clicks, and they stop the moment you press I'm leaving or Skip.</p>
            </div>
            <Button variant="ghost" size="sm" className="self-start text-muted-foreground" onClick={() => setT((x) => ({ ...x, alert: { ...defaultAlert } }))}>
              Reset alerts to default
            </Button>
          </TabsContent>
        </Tabs>
        <DialogFooter className="items-center">
          {exists && trip && (
            <Button
              variant="ghost"
              className="mr-auto text-destructive hover:text-destructive"
              onClick={() => {
                act({ t: 'trip-delete', id: trip.id })
                onClose()
              }}
            >
              Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {why && <span className="mr-1 text-[12px] text-muted-foreground">{why}</span>}
          <Button disabled={!valid} onClick={save}>
            Save trip
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
