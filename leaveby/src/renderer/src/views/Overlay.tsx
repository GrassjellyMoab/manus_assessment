import { useEffect } from 'react'
import { Footprints } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/hold-button'
import { act, useSnapshot } from '@/lib/snapshot'
import { hhmm, until } from '@/lib/fmt'
import { AlarmPlayer } from '@/components/alarm-player'
import { alertOf } from '@core/types'

export function Overlay() {
  const s = useSnapshot()
  useEffect(() => {
    document.body.style.background = 'transparent'
  }, [])
  if (!s?.hardTripId) return null
  const trip = s.trips.find((t) => t.id === s.hardTripId)
  const run = s.runs[s.hardTripId]
  if (!trip || !run) return null
  const missed = run.phase.kind === 'missed'
  const bus = run.estimate?.plan.bus
  const busIn = bus ? until(bus.boardAt, s.now) : null
  const arriveAt = run.estimate?.plan.arriveAt
  const reason = run.estimate?.adjustments.find((a) => a.trigger !== 'buffer')?.reason

  return (
    <div className="anim-fade relative flex h-screen w-screen flex-col items-center justify-center overflow-hidden bg-[oklch(0.12_0.02_40/0.97)] text-foreground">
      <AlarmPlayer profile={alertOf(trip)} loop={!missed} />
      <div className="panel-dots absolute inset-0 opacity-80" />
      <div className="absolute inset-x-0 top-0 h-1.5 bg-destructive" />
      <div className="absolute inset-x-0 bottom-0 h-1.5 bg-destructive" />

      <div className="relative flex w-[min(880px,90vw)] flex-col items-center gap-7 text-center">
        <span className="font-mono text-xs font-semibold uppercase tracking-[0.3em] text-destructive">{missed ? 'You missed the window' : trip.name}</span>

        <h1 className={`led led-danger text-[clamp(72px,16vw,200px)] leading-[0.9] ${missed ? '' : 'anim-blink'}`} style={{ animationIterationCount: 3 }}>
          {missed ? 'MISSED' : 'LEAVE NOW'}
        </h1>

        <div className="flex flex-col items-center gap-2">
          {missed && run.missed ? (
            <>
              <p className="text-3xl font-medium tracking-tight">{run.missed.nextBus ?? 'Next option'}.</p>
              <p className="text-xl text-muted-foreground">
                You'll arrive <span className="led text-2xl">{hhmm(run.missed.arriveAt)}</span>
                {run.missed.lateByMin > 0 ? <span className="text-destructive"> · {run.missed.lateByMin} min late</span> : <span className="text-primary"> · still on time</span>}
              </p>
            </>
          ) : (
            <>
              <p className="text-3xl font-medium tracking-tight">
                {bus ? `Bus ${bus.service} ${busIn && !busIn.past ? `in ${busIn.text}` : 'is at your stop'}` : 'Time to go'}
              </p>
              {arriveAt && (
                <p className="text-xl text-muted-foreground">
                  Arrive <span className="led text-2xl">{hhmm(arriveAt)}</span> for {hhmm(run.arriveByAt)}
                </p>
              )}
              {reason && <p className="mt-1 max-w-xl text-base text-muted-foreground/90">{reason}</p>}
            </>
          )}
        </div>

        <div className="mt-4 flex items-center gap-4">
          <Button
            size="lg"
            className="h-16 px-10 text-xl"
            onClick={() => act({ t: 'phase', tripId: trip.id, e: missed ? 'missed-acked' : 'leaving' })}
            autoFocus
          >
            <Footprints />
            {missed ? 'OK, next bus' : "I'm leaving"}
          </Button>
          {missed ? (
            <Button size="lg" variant="outline" className="h-16" onClick={() => act({ t: 'phase', tripId: trip.id, e: 'leaving' })}>
              I'm leaving
            </Button>
          ) : null}
          <HoldButton className="h-16 text-lg" onConfirm={() => act({ t: 'phase', tripId: trip.id, e: 'skip' })}>
            Hold to skip this trip
          </HoldButton>
        </div>

        {!missed && (
          <HoldButton holdMs={1800} className="border-transparent px-3 py-1.5 text-xs text-muted-foreground" onConfirm={() => act({ t: 'phase', tripId: trip.id, e: 'dismiss' })}>
            Hold to dismiss without leaving
          </HoldButton>
        )}
      </div>
    </div>
  )
}
