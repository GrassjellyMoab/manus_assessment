import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Bus, CloudRain, Footprints, Pencil, TrainFront, Hourglass, Sparkles, ShieldAlert, CalendarX, CalendarClock } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { act } from '@/lib/snapshot'
import { cn } from '@/lib/utils'
import { hhmm, LINE_COLOR, repeatLabel, until } from '@/lib/fmt'
import type { Snapshot, TripRun } from '@core/ipc'
import { effectiveMin, type Leg, type Segment, type Trip } from '@core/types'

const PHASE_LABEL: Record<string, string> = { idle: 'Watching', soft: 'Start packing', hard: 'Leave now', dismissed: 'Dismissed', missed: 'Missed', left: 'On your way', skipped: 'Skipped' }

export function TripDetail({ s, trip, onEdit }: { s: Snapshot; trip: Trip; onEdit: () => void }) {
  const run = s.runs[trip.id]
  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-8 px-8 pb-12 pt-7">
      <Hero s={s} trip={trip} run={run} onEdit={onEdit} />
      {run?.estimate && (
        <>
          <RouteStrip trip={trip} run={run} />
          <div className="grid grid-cols-[1.15fr_1fr] gap-8">
            <Timeline run={run} s={s} />
            <WhyLog run={run} />
          </div>
        </>
      )}
      <Legs trip={trip} run={run} />
    </div>
  )
}

function Hero({ s, trip, run, onEdit }: { s: Snapshot; trip: Trip; run?: TripRun; onEdit: () => void }) {
  const est = run?.estimate
  const leave = run?.announcedLeaveAt ?? null
  const left = leave ? until(leave, s.now) : null
  const phase = run?.phase.kind ?? 'idle'
  const hot = phase === 'hard' || phase === 'missed'
  const usual = !est && run ? run.arriveByAt - trip.legs.reduce((a, l) => a + effectiveMin(l), 0) * 60000 : null
  const tt = useTimetable(s, trip, run)
  return (
    <section className="relative overflow-hidden rounded-lg border border-border bg-[oklch(0.115_0.006_70)]">
      <div className="panel-dots pointer-events-none absolute inset-0" />
      <div className="relative flex items-start justify-between p-6 pb-2">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-bold tracking-tight">{trip.name}</h2>
            <Button size="icon" variant="ghost" className="size-7 text-muted-foreground" onClick={onEdit} aria-label="Edit trip">
              <Pencil className="size-3.5" />
            </Button>
          </div>
          <p className="font-mono text-[11px] text-muted-foreground">
            {trip.destination} · arrive by {trip.arriveBy} · {repeatLabel(trip.repeat)}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <Badge variant={hot ? 'destructive' : phase === 'soft' ? 'default' : 'outline'}>{PHASE_LABEL[phase]}</Badge>
          {est && (
            <Badge variant="outline" className="gap-1">
              <Sparkles /> {est.source === 'ai' ? 'AI adjusted' : 'Rules'}
            </Badge>
          )}
        </div>
      </div>

      <div className="relative flex items-end justify-between gap-6 px-6 pb-6 pt-3">
        <div>
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Leave by</div>
          {leave ? <div className={cn('led text-[clamp(84px,13vw,132px)] leading-[0.95]', hot && 'led-danger')}>{hhmm(leave)}</div> : <div className="font-mono text-[clamp(64px,10vw,104px)] font-light leading-[1] tracking-tighter text-muted-foreground/30">—:——</div>}
        </div>
        <div className="pb-3 text-right">
          {left ? (
            <>
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{left.past ? 'Overdue' : 'In'}</div>
              <div className={cn('led text-5xl leading-none', hot && 'led-danger')}>{left.text}</div>
            </>
          ) : usual ? (
            <>
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Usually leave by</div>
              <div className="led led-dim text-5xl leading-none">{hhmm(usual)}</div>
            </>
          ) : (
            <div className="max-w-[180px] text-sm text-muted-foreground">Nothing coming up.</div>
          )}
        </div>
      </div>

      <div className="relative flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-dashed border-border px-6 py-2 font-mono text-[11px] text-muted-foreground">
        <span className={cn('size-1.5 rounded-full', est ? 'bg-primary' : 'bg-muted-foreground/50')} />
        <span>
          {est
            ? s.mode === 'sim'
              ? 'Simulated conditions on your leg times.'
              : 'Live: bus arrivals, MRT alerts and weather, on your leg times.'
            : 'Usual times. Live data starts 3 hours before you need to arrive.'}
        </span>
        {tt.eligible && (
          <Button size="sm" variant="outline" className="ml-auto h-6 gap-1 px-2 text-[11px]" disabled={tt.busy} onClick={tt.run}>
            <CalendarClock className="size-3" /> {tt.busy ? 'Checking…' : 'Check timetable for this day'}
          </Button>
        )}
        {tt.msg && <span className="w-full text-foreground/80">{tt.msg}</span>}
      </div>
      {est && (
        <div className="relative border-t border-dashed border-border px-6 py-3">
          <p className="text-[14px] leading-snug">{est.summary}</p>
          {est.warnings.map((w) => (
            <p key={w} className="mt-1.5 flex items-center gap-1.5 text-[13px] text-destructive">
              <AlertTriangle className="size-3.5 shrink-0" /> {w}
            </p>
          ))}
          {est.degraded && (
            <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
              <ShieldAlert className="size-3.5 shrink-0" /> {est.degraded}
            </p>
          )}
        </div>
      )}
    </section>
  )
}

const segIcon = (s: Segment) => (s.kind === 'walk' ? Footprints : s.kind === 'bus' ? Bus : s.kind === 'wait' ? Hourglass : TrainFront)

function RouteStrip({ trip, run }: { trip: Trip; run: TripRun }) {
  const est = run.estimate!
  const segs = est.plan.segments
  const total = segs.reduce((a, x) => a + (x.endAt - x.startAt), 0) || 1
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Route</span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {Math.round(total / 60_000)} min door to door · arrive {hhmm(est.plan.arriveAt)}
        </span>
      </div>
      <div className="flex h-16 gap-0.5">
        {segs.map((sg, i) => {
          const leg = trip.legs.find((l) => l.id === sg.legId)
          const color = leg?.kind === 'mrt' ? LINE_COLOR[leg.line] : undefined
          const Icon = segIcon(sg)
          const min = Math.round((sg.endAt - sg.startAt) / 60_000)
          return (
            <div
              key={i}
              style={{ flexGrow: Math.max(sg.endAt - sg.startAt, total * 0.07), flexBasis: 0, background: color ? `color-mix(in oklab, ${color} 30%, var(--card))` : undefined, borderColor: color }}
              className={cn(
                'relative flex min-w-0 flex-col justify-between overflow-hidden rounded-sm border px-2 py-1.5',
                sg.kind === 'walk' && 'border-dashed border-border bg-card',
                sg.kind === 'bus' && 'border-primary/60 bg-primary/10',
                sg.kind === 'wait' && 'border-dotted border-primary/50 bg-transparent',
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <Icon className="size-3.5 shrink-0 text-foreground/80" />
                {sg.source === 'override' && <span className="font-mono text-[8px] font-bold uppercase text-primary">yours</span>}
                {sg.source === 'estimate' && <span className="font-mono text-[8px] uppercase text-muted-foreground">est</span>}
              </div>
              <div className="truncate font-mono text-[10px] leading-tight text-foreground/90">
                <span className="font-bold">{min}'</span> {sg.label.replace(/^Wait at /, 'wait ')}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

function Timeline({ run, s }: { run: TripRun; s: Snapshot }) {
  const est = run.estimate!
  const adj = est.adjustments
  const trigIcon = (t: string) => (t === 'rain' ? CloudRain : t === 'mrt' ? TrainFront : t === 'bus' ? Bus : t === 'holiday' ? CalendarX : Sparkles)
  const total = adj.reduce((a, x) => a + x.min, 0)
  return (
    <section>
      <div className="mb-3 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Timeline</div>
      <ol className="relative flex flex-col gap-0 border-l border-dashed border-border pl-5">
        <TimelineRow dotClass="bg-muted-foreground" title="Baseline" sub={est.baseline.bus ? `Bus ${est.baseline.bus.service} at ${hhmm(est.baseline.bus.boardAt)}` : 'Sum of legs'} right={hhmm(est.baseline.leaveAt)} />
        {adj.map((a, i) => {
          const Icon = trigIcon(a.trigger)
          return <TimelineRow key={i} dotClass="bg-primary" icon={<Icon className="size-3.5 text-primary" />} title={`${a.min > 0 ? '−' : '+'}${Math.abs(a.min)} min`} sub={a.reason} muted={a.trigger === 'buffer'} />
        })}
        <TimelineRow dotClass="bg-primary ring-4 ring-primary/20" title="Final leave-by" sub={run.announcedLeaveAt !== est.finalLeaveAt ? 'Held: only moves earlier now' : est.plan.bus ? `Catches Bus ${est.plan.bus.service} at ${hhmm(est.plan.bus.boardAt)}${total > 0 ? `, ${total} min of buffer` : ''}` : total > 0 ? `${total} min earlier than baseline` : 'Same as baseline'} right={hhmm(run.announcedLeaveAt ?? est.finalLeaveAt)} strong />
      </ol>
      <span className="hidden">{s.now}</span>
    </section>
  )
}

function TimelineRow({ dotClass, title, sub, right, strong, muted, icon }: { dotClass: string; title: string; sub: string; right?: string; strong?: boolean; muted?: boolean; icon?: React.ReactNode }) {
  return (
    <li className={cn('relative flex items-start justify-between gap-3 py-2', muted && 'opacity-60')}>
      <span className={cn('absolute -left-[25px] top-3.5 size-2 rounded-full', dotClass)} />
      <div className="min-w-0">
        <div className={cn('flex items-center gap-1.5 text-[13px]', strong ? 'font-bold' : 'font-semibold')}>
          {icon}
          {title}
        </div>
        <div className="text-[12px] leading-snug text-muted-foreground">{sub}</div>
      </div>
      {right && <span className={cn('led shrink-0 text-xl leading-none', !strong && 'led-dim')}>{right}</span>}
    </li>
  )
}

function WhyLog({ run }: { run: TripRun }) {
  const entries = run.log.filter((l) => l.kind !== 'info').slice().reverse().slice(0, 12)
  return (
    <section>
      <div className="mb-3 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Why did it change?</div>
      {entries.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">Nothing yet. Every change to the time shows up here with its reason.</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {entries.map((l, i) => (
            <li key={i} className="grid grid-cols-[42px_1fr] gap-2 text-[12.5px] leading-snug">
              <span className="font-mono text-[10.5px] text-muted-foreground">{hhmm(l.at)}</span>
              <span className={cn(l.kind === 'phase' && 'text-muted-foreground', l.kind === 'held' && 'text-muted-foreground italic', l.kind === 'change' && 'text-foreground')}>{l.text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Legs({ trip, run }: { trip: Trip; run?: TripRun }) {
  const [draft, setDraft] = useState<Record<string, string>>({})
  const save = (leg: Leg, v: string) => {
    const n = v.trim() === '' ? undefined : Math.max(0, Math.min(180, Math.round(Number(v))))
    if (v.trim() !== '' && !Number.isFinite(n)) return
    act({ t: 'trip-save', trip: { ...trip, legs: trip.legs.map((l) => (l.id === leg.id ? { ...l, overrideMin: n } : l)) } })
  }
  void run
  return (
    <section>
      <div className="mb-1 flex items-baseline justify-between">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Legs & overrides</span>
        <span className="text-[11px] text-muted-foreground">Your number always wins.</span>
      </div>
      <div className="divide-y divide-dashed divide-border rounded-md border border-border">
        {trip.legs.map((l) => {
          const name = l.kind === 'walk' ? l.label : l.kind === 'bus' ? `Bus ${l.service} from ${l.stopName}` : `${l.line}: ${l.from} to ${l.to}`
          const Icon = l.kind === 'walk' ? Footprints : l.kind === 'bus' ? Bus : TrainFront
          return (
            <div key={l.id} className="flex items-center gap-3 px-3 py-2">
              <Icon className="size-4 shrink-0 text-muted-foreground" style={l.kind === 'mrt' ? { color: LINE_COLOR[l.line] } : undefined} />
              <span className="min-w-0 flex-1 truncate text-[13px]">{name}</span>
              <span className="w-24 text-right font-mono text-[11px] text-muted-foreground" title={l.map ? `${l.map.source === 'google' ? 'Google Maps' : 'OpenStreetMap'}: ${l.map.summary}` : undefined}>
                {l.map ? (l.map.source === 'google' ? 'google' : 'map') : 'auto'} {l.autoMin}'
              </span>
              <div className="flex items-center gap-1.5">
                <Label htmlFor={`ov-${l.id}`} className="sr-only">
                  Override minutes for {name}
                </Label>
                <Input
                  id={`ov-${l.id}`}
                  inputMode="numeric"
                  placeholder="—"
                  className={cn('h-8 w-16 text-right', l.overrideMin != null && 'border-primary text-primary')}
                  value={draft[l.id] ?? (l.overrideMin != null ? String(l.overrideMin) : '')}
                  onChange={(e) => setDraft((d) => ({ ...d, [l.id]: e.target.value }))}
                  onBlur={(e) => {
                    save(l, e.target.value)
                    setDraft((d) => {
                      const { [l.id]: _drop, ...rest } = d
                      return rest
                    })
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
                <span className="font-mono text-[11px] text-muted-foreground">min</span>
              </div>
              <span className="w-10 text-right font-mono text-[11px] font-bold text-foreground">{effectiveMin(l)}'</span>
            </div>
          )
        })}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">Packing time {trip.packMin} min: the soft card appears {trip.packMin} min before leave-by.</p>
    </section>
  )
}

const sig = (l: Leg) => (l.kind === 'mrt' ? `mrt${l.line}` : l.kind)
/** For a trip arriving within 48 h, ask Google for timetable times for that day and refresh the auto minutes. Your own times still win. */
function useTimetable(s: Snapshot, trip: Trip, run?: TripRun) {
  const route = s.routes.find((r) => r.id === trip.routeId)
  const at = run?.arriveByAt ?? null
  const eligible = !!route && at != null && at - s.now < 48 * 3600e3 && at > s.now
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const key = `${trip.id}:${at}`
  const done = useRef<string>('')
  const go = async () => {
    if (!route || at == null) return
    setBusy(true)
    setMsg(null)
    const r = await window.lb.plan({ from: route.from, to: route.to, arriveAt: new Date(at).toISOString() })
    setBusy(false)
    if ('error' in r) return setMsg(`Timetable check failed: ${r.error}`)
    const want = trip.legs.map(sig).join('|')
    const hit = r.find((o) => o.legs.map(sig).join('|') === want)
    if (!hit) return setMsg('Google uses a different route at that time. Your saved route is unchanged.')
    const legs = trip.legs.map((l, i) => ({ ...l, autoMin: hit.legs[i].autoMin }) as Leg)
    const changed = legs.filter((l, i) => l.autoMin !== trip.legs[i].autoMin).length
    if (changed) act({ t: 'trip-save', trip: { ...trip, legs } })
    setMsg(changed ? `Timetable for that day updated ${changed} leg${changed > 1 ? 's' : ''}. Your own times were kept.` : 'Timetable for that day matches your times.')
  }
  useEffect(() => {
    if (eligible && s.mode === 'live' && done.current !== key) {
      done.current = key
      void go()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible, key, s.mode])
  return { eligible, busy, msg, run: go }
}
