import { useEffect, useState } from 'react'
import { ExternalLink, Loader2, MapPin } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { fetchLegRoute } from '@/lib/snapshot'
import type { Leg } from '@core/types'

const gmaps = (leg: Leg) =>
  leg.route ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(leg.route.from)}&destination=${encodeURIComponent(leg.route.to)}&travelmode=${leg.kind === 'walk' ? 'walking' : 'transit'}` : null

/** Place inputs plus a "Get map time" action for one leg. The fetched time becomes the leg's auto estimate. */
export function LegRoute({ leg, onChange }: { leg: Leg; onChange: (patch: Partial<Leg>) => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [src, setSrc] = useState<'google' | 'osm' | null>(null)
  useEffect(() => void window.lb.mapsSource().then(setSrc), [])
  const route = leg.route ?? { from: '', to: '' }
  const url = gmaps(leg)
  const go = async () => {
    setBusy(true)
    setErr(null)
    const r = await fetchLegRoute(leg)
    setBusy(false)
    if ('error' in r) setErr(r.error)
    else onChange(r.patch)
  }
  const cannot = leg.kind !== 'walk' && src === 'osm'
  return (
    <div className="flex flex-col gap-1.5 border-t border-dashed border-border pt-2">
      <div className="flex items-center gap-2">
        <MapPin className="size-3.5 shrink-0 text-muted-foreground" />
        <Input className="h-8 flex-1" placeholder="From (address, postal code or place)" value={route.from} onChange={(e) => onChange({ route: { ...route, from: e.target.value } })} aria-label="Route from" />
        <Input className="h-8 flex-1" placeholder="To" value={route.to} onChange={(e) => onChange({ route: { ...route, to: e.target.value } })} aria-label="Route to" />
        <Button size="sm" variant="outline" disabled={busy || cannot || !route.from.trim() || !route.to.trim()} onClick={go}>
          {busy && <Loader2 className="animate-spin" />}
          Get map time
        </Button>
      </div>
      <div className="flex items-center gap-3 pl-5 text-[11px] text-muted-foreground">
        {err ? (
          <span className="text-destructive">{err}</span>
        ) : cannot ? (
          <span>Bus and MRT map times need GOOGLE_MAPS_API_KEY. Set the minutes by hand, or override.</span>
        ) : leg.map ? (
          <span>
            {leg.map.source === 'google' ? 'Google Maps' : 'OpenStreetMap'}: {leg.map.min} min ({leg.map.summary}). Your override still wins.
          </span>
        ) : (
          <span>{src === 'google' ? 'Using Google Maps.' : 'Walk times use OpenStreetMap. Add GOOGLE_MAPS_API_KEY for Google.'}</span>
        )}
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
            Open in Google Maps <ExternalLink className="size-3" />
          </a>
        )}
      </div>
    </div>
  )
}
