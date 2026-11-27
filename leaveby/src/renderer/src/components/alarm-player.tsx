import { useEffect } from 'react'
import { startAlarm } from '@/lib/alarm'
import type { AlertProfile } from '@core/types'

/** Plays the trip's alarm while mounted. Renders nothing. */
export function AlarmPlayer({ profile, loop }: { profile: AlertProfile; loop: boolean }) {
  const key = `${profile.sound}|${profile.customPath ?? ''}|${profile.volume}|${loop}`
  useEffect(() => {
    let stopped = false
    let handle: { stop: () => void } | null = null
    void startAlarm(profile, loop).then((h) => {
      if (stopped) h.stop()
      else handle = h
    })
    return () => {
      stopped = true
      handle?.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return null
}
