import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { act } from '@/lib/snapshot'
import { LINE_COLOR } from '@/lib/fmt'
import { cn } from '@/lib/utils'
import type { Snapshot } from '@core/ipc'
import { effectiveMin, type Leg, type SavedRoute, type Trip } from '@core/types'

const legName = (l: Leg) => (l.kind === 'walk' ? l.label : l.kind === 'bus' ? `Bus ${l.service} from ${l.stopName}` : `${l.line}: ${l.from} to ${l.to}`)
const d = (n: number) => String(n).padStart(2, '0')

export function RoutesView({ s, onUse, onNew }: { s: Snapshot; onUse: (t: Trip) => void; onNew: () => void }) {
  const [open, setOpen] = useState<string | null>(s.routes[0]?.id ?? null)
  const patchLeg = (r: SavedRoute, id: string, overrideMin: number | undefined) =>
    act({ t: 'route-save', route: { ...r, legs: r.legs.map((l) => (l.id === id ? ({ ...l, overrideMin } as Leg) : l)), updatedAt: Date.now() } })
  const use = (r: SavedRoute) => {
    const n = new Date()
    onUse({
      id: `trip-${Date.now().toString(36)}`,
      name: '',
      destination: r.to.split(',')[0],
      arriveBy: '09:00',
      repeat: { kind: 'once', date: `${n.getFullYear()}-${d(n.getMonth() + 1)}-${d(n.getDate())}` },
      packMin: 10,
      weatherAreas: ['Clementi'],
      routeId: r.id,
      legs: JSON.parse(JSON.stringify(r.legs)),
    })
  }
  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-5 px-8 pb-12 pt-7">
      <div className="flex items-end justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">My routes</h2>
          <p className="mt-1 max-w-[520px] text-[13px] text-muted-foreground">
            Your leg times live here. Fix a time once, and every trip that uses the route keeps it. Pick a route, set the arrival time, done.
          </p>
        </div>
        <Button onClick={onNew}>
          <Plus /> New route
        </Button>
      </div>
      {s.routes.length === 0 && <p className="rounded-md border border-dashed border-border p-5 text-[13px] text-muted-foreground">No saved routes yet. Make one with New route.</p>}
      {s.routes.map((r) => {
        const total = r.legs.reduce((a, l) => a + effectiveMin(l), 0)
        const edited = r.legs.filter((l) => l.overrideMin != null).length
        const on = open === r.id
        return (
          <section key={r.id} className={cn('rounded-lg border bg-card/40', on ? 'border-primary/60' : 'border-border')}>
            <button type="button" className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left" onClick={() => setOpen(on ? null : r.id)}>
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold">{r.name}</div>
                <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                  {r.from.split(',')[0]} to {r.to.split(',')[0]}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="led text-[22px] leading-none">{total}'</div>
                <div className="font-mono text-[10px] text-muted-foreground">{edited ? `${edited} edited by you` : 'Google times'}</div>
              </div>
            </button>
            {on && (
              <div className="flex flex-col gap-2 border-t border-dashed border-border p-4">
                <Input
                  className="h-8 max-w-xs"
                  defaultValue={r.name}
                  aria-label="Route name"
                  onBlur={(e) => e.target.value.trim() && e.target.value !== r.name && act({ t: 'route-save', route: { ...r, name: e.target.value.trim(), updatedAt: Date.now() } })}
                />
                {r.legs.map((l) => (
                  <div key={l.id} className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
                    <span className="w-9 font-mono text-[10px] font-bold uppercase" style={{ color: l.kind === 'mrt' ? LINE_COLOR[l.line] : 'var(--primary)' }}>
                      {l.kind === 'mrt' ? l.line : l.kind}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px]">{legName(l)}</span>
                    <span className="font-mono text-[10px] text-muted-foreground">google {l.autoMin}'</span>
                    <Input
                      key={`${l.id}-${l.overrideMin ?? ''}`}
                      className={cn('h-8 w-16 text-right', l.overrideMin != null && 'border-primary text-primary')}
                      inputMode="numeric"
                      placeholder="mine"
                      defaultValue={l.overrideMin ?? ''}
                      aria-label={`My minutes for ${legName(l)}`}
                      onBlur={(e) => {
                        const v = e.target.value.trim()
                        const n = Math.max(0, Math.min(180, Math.round(Number(v))))
                        patchLeg(r, l.id, v === '' || !Number.isFinite(Number(v)) ? undefined : n)
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                    />
                  </div>
                ))}
                <div className="mt-1 flex items-center gap-2">
                  <Button onClick={() => use(r)}>Plan a trip with this route</Button>
                  <Button variant="ghost" className="ml-auto text-destructive hover:text-destructive" onClick={() => act({ t: 'route-delete', id: r.id })}>
                    <Trash2 /> Delete
                  </Button>
                </div>
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
