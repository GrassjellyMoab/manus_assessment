import { CalendarOff, CloudRain, FastForward, Plus, RotateCcw, SkipForward, TimerReset, TrainFront } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { act } from '@/lib/snapshot'
import { LINE_COLOR } from '@/lib/fmt'
import type { Snapshot } from '@core/ipc'
import { calmSim } from '@core/sim'
import type { MrtLine, Trip } from '@core/types'

const LINES: MrtLine[] = ['EWL', 'NSL', 'NEL', 'CCL', 'DTL', 'TEL']

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <Label>{title}</Label>
      {children}
    </div>
  )
}

export function SimPanel({ s, trip }: { s: Snapshot; trip?: Trip }) {
  const disabled = s.mode !== 'sim'
  const sim = s.sim
  const mrtValue = sim.mrt?.line ?? 'none'
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="drag flex h-14 shrink-0 items-end px-5 pb-2">
        <span className="no-drag font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">Simulator</span>
      </div>
      <div className="dotted-rule" />
      <div className={`flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5 ${disabled ? 'pointer-events-none opacity-40' : ''}`}>
        <Button variant="default" onClick={() => act({ t: 'demo-trip' })}>
          <Plus /> New demo trip
        </Button>

        <Group title="Clock speed">
          <ToggleGroup type="single" value={String(s.speed)} onValueChange={(v) => v && act({ t: 'speed', speed: Number(v) })}>
            {[1, 30, 120, 600].map((x) => (
              <ToggleGroupItem key={x} value={String(x)}>
                {x}×
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" variant="outline" disabled={!trip} onClick={() => trip && act({ t: 'jump', tripId: trip.id, minutesBeforeLeave: trip.packMin + 2 })}>
              <FastForward /> To soft
            </Button>
            <Button size="sm" variant="outline" disabled={!trip} onClick={() => trip && act({ t: 'jump', tripId: trip.id, minutesBeforeLeave: 1 })}>
              <SkipForward /> To hard
            </Button>
          </div>
        </Group>

        <Group title="MRT disruption">
          <div className="flex flex-wrap gap-1.5">
            <button
              onClick={() => act({ t: 'sim', patch: { mrt: null } })}
              className={`h-8 rounded-sm border px-2.5 font-mono text-[11px] font-semibold uppercase tracking-wider outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.97] ${mrtValue === 'none' ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:bg-accent'}`}
            >
              None
            </button>
            {LINES.map((l) => (
              <button
                key={l}
                onClick={() => act({ t: 'sim', patch: { mrt: { line: l, severity: sim.mrt?.severity ?? 'major' } } })}
                style={mrtValue === l ? { background: LINE_COLOR[l], borderColor: LINE_COLOR[l], color: 'white' } : { borderColor: `color-mix(in oklab, ${LINE_COLOR[l]} 55%, transparent)` }}
                className="flex h-8 items-center gap-1 rounded-sm border px-2 font-mono text-[11px] font-semibold tracking-wider outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.97]"
              >
                <TrainFront className="size-3" />
                {l}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-muted-foreground">Severe (no service)</span>
            <Switch checked={sim.mrt?.severity !== 'minor'} disabled={!sim.mrt} onCheckedChange={(c) => sim.mrt && act({ t: 'sim', patch: { mrt: { line: sim.mrt.line, severity: c ? 'major' : 'minor' } } })} />
          </div>
        </Group>

        <Group title="Weather">
          <ToggleGroup type="single" value={sim.rain} onValueChange={(v) => v && act({ t: 'sim', patch: { rain: v as 'none' | 'light' | 'heavy' } })}>
            <ToggleGroupItem value="none">Dry</ToggleGroupItem>
            <ToggleGroupItem value="light">
              <CloudRain className="size-3" /> Light
            </ToggleGroupItem>
            <ToggleGroupItem value="heavy">
              <CloudRain className="size-3" /> Heavy
            </ToggleGroupItem>
          </ToggleGroup>
        </Group>

        <Group title="Bus">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-muted-foreground">All buses +7 min late</span>
            <Switch checked={sim.busDelayMin > 0} onCheckedChange={(c) => act({ t: 'sim', patch: { busDelayMin: c ? 7 : 0 } })} />
          </div>
          <Button size="sm" variant="outline" disabled={!trip} onClick={() => trip && act({ t: 'sim-skip-next-bus', tripId: trip.id })}>
            <SkipForward /> Skip your bus
          </Button>
        </Group>

        <Group title="Calendar & destination">
          <div className="flex items-center justify-between text-[13px]">
            <span className="text-muted-foreground">Destination closed</span>
            <Switch checked={sim.destClosed} onCheckedChange={(c) => act({ t: 'sim', patch: { destClosed: c } })} />
          </div>
          <div className="flex items-center justify-between text-[13px]">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <CalendarOff className="size-3.5" /> Public holiday
            </span>
            <Switch checked={sim.holiday != null} onCheckedChange={(c) => act({ t: 'sim', patch: { holiday: c ? 'Hari Raya Haji' : null } })} />
          </div>
        </Group>

        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => act({ t: 'sim', patch: { ...calmSim } })}>
          <RotateCcw /> Clear all conditions
        </Button>
      </div>
      {disabled && (
        <div className="flex items-center gap-2 border-t border-border p-4 text-[12px] text-muted-foreground">
          <TimerReset className="size-4 shrink-0" /> Live mode is on. Switch to Simulation to stage conditions.
        </div>
      )}
    </div>
  )
}
