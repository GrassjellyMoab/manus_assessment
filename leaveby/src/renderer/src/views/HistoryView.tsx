import { Badge } from '@/components/ui/badge'
import { hhmm } from '@/lib/fmt'
import type { Snapshot } from '@core/ipc'

export function HistoryView({ s }: { s: Snapshot }) {
  const { total, rescued, late } = s.stats
  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-8 px-8 pb-12 pt-8">
      <section className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-border bg-border">
        <Stat label="Trips run" value={total} />
        <Stat label="Late without LeaveBy" value={rescued} hint="Leaving at the plain baseline would have missed the time" accent />
        <Stat label="Actually late" value={late} />
      </section>

      <section>
        <div className="mb-3 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Log</div>
        {s.history.length === 0 ? (
          <div className="rounded-md border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            Nothing yet. Finish a trip in the simulator (speed up the clock, press I'm leaving) and it lands here.
          </div>
        ) : (
          <div className="divide-y divide-dashed divide-border rounded-md border border-border">
            {s.history.map((h) => (
              <div key={h.id} className="flex items-center gap-4 px-4 py-3">
                <span className="led w-[64px] text-2xl leading-none">{hhmm(h.arriveByAt)}</span>
                <div className="flex-1 text-[14px] font-medium">{h.name}</div>
                {h.lateWithoutAdjustments && h.outcome === 'on-time' && <Badge variant="default">Adjustments saved it · {h.adjustmentMin} min</Badge>}
                <Badge variant={h.outcome === 'late' ? 'destructive' : h.outcome === 'skipped' ? 'outline' : 'secondary'}>{h.outcome}</Badge>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function Stat({ label, value, hint, accent }: { label: string; value: number; hint?: string; accent?: boolean }) {
  return (
    <div className="bg-card p-5">
      <div className={`led text-6xl leading-none ${accent ? '' : 'led-dim'}`}>{value}</div>
      <div className="mt-3 text-[13px] font-semibold">{label}</div>
      {hint && <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{hint}</div>}
    </div>
  )
}
