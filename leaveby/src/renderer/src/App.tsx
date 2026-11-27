import { useState } from 'react'
import { Bookmark, History as HistoryIcon, Plus, Radio, Sparkles } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { act, useSnapshot } from '@/lib/snapshot'
import { cn } from '@/lib/utils'
import { hhmm, repeatLabel, until } from '@/lib/fmt'
import { TripDetail } from '@/views/TripDetail'
import { SimPanel } from '@/views/SimPanel'
import { HistoryView } from '@/views/HistoryView'
import { TripEditor } from '@/views/TripEditor'
import { RoutesView } from '@/views/RoutesView'
import type { Snapshot } from '@core/ipc'
import type { Trip } from '@core/types'

const dot = (s: string) => (s === 'live' ? 'bg-primary' : s === 'sim' ? 'bg-[var(--line-nel)]' : 'bg-destructive')

export function App() {
  const s = useSnapshot()
  const [editing, setEditing] = useState<Trip | 'new' | 'new-route' | null>(null)
  if (!s) return <div className="h-full" />
  const focus = s.trips.find((t) => t.id === s.focusTripId) ?? s.trips[0]

  return (
    <div className={`grid h-full ${s.mode === 'sim' ? 'grid-cols-[300px_minmax(0,1fr)_296px]' : 'grid-cols-[300px_minmax(0,1fr)]'}`}>
      <aside className="flex min-h-0 flex-col border-r border-border bg-card/40">
        <div className="drag flex h-14 shrink-0 items-end px-5 pb-2 pl-[88px]" />
        <div className="px-5 pb-4">
          <div className="flex items-baseline gap-2">
            <span className="text-[26px] font-extrabold leading-none tracking-tight">Leave</span>
            <span className="led text-[28px] leading-none">By</span>
          </div>
          <p className="mt-1.5 text-[12px] text-muted-foreground">You set when to arrive. It tells you when to go.</p>
        </div>
        <div className="dotted-rule mx-5" />
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Departures</span>
          <Button size="sm" variant="ghost" className="-mr-2 h-7 px-2" onClick={() => setEditing('new')}>
            <Plus /> New
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {s.trips.map((t) => (
            <TripRow key={t.id} trip={t} s={s} active={t.id === focus?.id} onEdit={() => setEditing(t)} />
          ))}
        </div>
        <div className="dotted-rule mx-5" />
        <div className="flex flex-col gap-3 p-5">
          <ToggleGroup type="single" value={s.mode} onValueChange={(v) => v && act({ t: 'mode', mode: v as 'sim' | 'live' })} className="w-full">
            <ToggleGroupItem value="sim" className="flex-1">
              Simulation
            </ToggleGroupItem>
            <ToggleGroupItem value="live" className="flex-1">
              <Radio className="size-3" /> Live
            </ToggleGroupItem>
          </ToggleGroup>
          <div className="grid grid-cols-3 gap-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            {(['buses', 'mrt', 'weather'] as const).map((k) => (
              <span key={k} className="flex items-center gap-1.5">
                <span className={cn('size-1.5 rounded-full', dot(s.sources[k]))} />
                {k}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            <Sparkles className="size-3" />
            {s.ai.configured ? `AI · ${s.ai.model}` : 'AI offline · fixed buffers'}
          </div>
        </div>
      </aside>

      <main className="flex min-h-0 flex-col">
        <Tabs defaultValue="trip" className="flex min-h-0 flex-1 flex-col">
          <div className="drag flex h-14 shrink-0 items-end justify-between border-b border-border px-8">
            <TabsList className="no-drag">
              <TabsTrigger value="trip">Trip</TabsTrigger>
              <TabsTrigger value="routes">
                <Bookmark className="size-3" /> My routes
              </TabsTrigger>
              <TabsTrigger value="history">
                <HistoryIcon className="size-3" /> History
              </TabsTrigger>
            </TabsList>
            <span className="no-drag mb-2 font-mono text-[11px] text-muted-foreground">
              {new Date(s.now).toLocaleDateString('en-SG', { weekday: 'short', day: '2-digit', month: 'short' })} · {hhmm(s.now)}
              {s.speed !== 1 && <span className="ml-2 text-primary">{s.speed}×</span>}
            </span>
          </div>
          <TabsContent value="trip" className="min-h-0 flex-1 overflow-y-auto">
            {focus ? <TripDetail s={s} trip={focus} onEdit={() => setEditing(focus)} /> : <div className="p-10 text-muted-foreground">No trips yet.</div>}
          </TabsContent>
          <TabsContent value="routes" className="min-h-0 flex-1 overflow-y-auto">
            <RoutesView s={s} onUse={(t) => setEditing(t)} onNew={() => setEditing('new-route')} />
          </TabsContent>
          <TabsContent value="history" className="min-h-0 flex-1 overflow-y-auto">
            <HistoryView s={s} />
          </TabsContent>
        </Tabs>
      </main>

      {s.mode === 'sim' && (
        <aside className="flex min-h-0 flex-col border-l border-border bg-card/40">
          <SimPanel s={s} trip={focus} />
        </aside>
      )}

      <TripEditor open={editing != null} trip={typeof editing === 'object' ? editing : null} startOnNewRoute={editing === 'new-route'} onClose={() => setEditing(null)} />
    </div>
  )
}

function TripRow({ trip, s, active, onEdit }: { trip: Trip; s: Snapshot; active: boolean; onEdit: () => void }) {
  const run = s.runs[trip.id]
  const leave = run?.announcedLeaveAt
  const left = leave ? until(leave, s.now) : null
  const status = run?.phase.kind
  return (
    <button
      onClick={() => act({ t: 'focus', tripId: trip.id })}
      onDoubleClick={onEdit}
      className={cn(
        'group relative flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50',
        active && 'bg-accent',
      )}
    >
      {active && <span className="absolute inset-y-2 left-0 w-0.5 bg-primary" />}
      <div className="w-[86px] shrink-0">
        {leave ? <span className={cn('led text-[22px] leading-none', status === 'left' || status === 'skipped' ? 'led-dim' : '')}>{hhmm(leave)}</span> : <span className="font-mono text-[20px] leading-none text-muted-foreground/40">—:——</span>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-semibold leading-tight">{trip.name}</div>
        <div className="truncate font-mono text-[10px] text-muted-foreground">
          by {trip.arriveBy} · {repeatLabel(trip.repeat)}
        </div>
      </div>
      <div className="shrink-0 text-right">
        {status === 'hard' || status === 'missed' ? (
          <Badge variant="destructive">Go</Badge>
        ) : status === 'soft' ? (
          <Badge variant="default">Pack</Badge>
        ) : status === 'left' ? (
          <Badge variant="secondary">Left</Badge>
        ) : status === 'skipped' ? (
          <Badge>Skipped</Badge>
        ) : left && !left.past ? (
          <span className="font-mono text-[11px] text-muted-foreground">{left.text}</span>
        ) : null}
      </div>
    </button>
  )
}
