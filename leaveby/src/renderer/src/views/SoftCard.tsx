import { useEffect } from 'react'
import { BellRing, CloudRain, TrainFront } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { act, useSnapshot } from '@/lib/snapshot'
import { hhmm, until } from '@/lib/fmt'
import { AlarmPlayer } from '@/components/alarm-player'
import { alertOf } from '@core/types'

export function SoftCard() {
  const s = useSnapshot()
  useEffect(() => {
    document.body.style.background = 'transparent'
  }, [])
  if (!s?.softTripId) return null
  const trip = s.trips.find((t) => t.id === s.softTripId)
  const run = s.runs[s.softTripId]
  if (!trip || !run?.announcedLeaveAt) return null
  const left = until(run.announcedLeaveAt, s.now)
  const est = run.estimate
  const why = est?.warnings[0] ?? est?.summary
  const driver = est?.adjustments.find((a) => a.trigger !== 'buffer')?.trigger
  const Icon = driver === 'rain' ? CloudRain : driver === 'mrt' ? TrainFront : BellRing

  return (
    <div className="anim-rise m-0 h-screen w-screen p-0">
      {alertOf(trip).softSound && <AlarmPlayer profile={alertOf(trip)} loop={false} />}
      <div className="relative flex h-full flex-col overflow-hidden rounded-lg border border-primary/40 bg-card shadow-[0_18px_50px_-12px_rgba(0,0,0,0.8)]">
        <div className="panel-dots absolute inset-0 opacity-60" />
        <div className="relative flex items-start gap-3 p-4 pb-3">
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-sm bg-primary/15 text-primary">
            <Icon className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Start packing · {trip.name}</span>
              <span className="font-mono text-[10px] text-muted-foreground">{left.past ? 'now' : `${left.text}`}</span>
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-sm text-muted-foreground">Leave by</span>
              <span className="led text-4xl leading-none">{hhmm(run.announcedLeaveAt)}</span>
            </div>
            <p className="mt-1.5 line-clamp-2 text-[13px] leading-snug text-foreground/85">{why}</p>
          </div>
        </div>
        <div className="relative mt-auto flex gap-2 px-4 pb-4">
          <Button size="sm" variant="outline" className="flex-1" onClick={() => act({ t: 'phase', tripId: trip.id, e: 'snooze' })}>
            Snooze 2 min
          </Button>
          <Button size="sm" className="flex-1" onClick={() => act({ t: 'phase', tripId: trip.id, e: 'ack' })}>
            Got it
          </Button>
        </div>
      </div>
    </div>
  )
}
