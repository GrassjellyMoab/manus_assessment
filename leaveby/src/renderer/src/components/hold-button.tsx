import { useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/** Destructive or easy-to-misfire actions need a deliberate press and hold. */
export function HoldButton({ children, onConfirm, holdMs = 1200, className }: { children: React.ReactNode; onConfirm: () => void; holdMs?: number; className?: string }) {
  const [holding, setHolding] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = () => {
    setHolding(true)
    timer.current = setTimeout(() => {
      setHolding(false)
      onConfirm()
    }, holdMs)
  }
  const cancel = () => {
    setHolding(false)
    if (timer.current) clearTimeout(timer.current)
  }
  return (
    <button
      type="button"
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start()
      }}
      onKeyUp={cancel}
      className={cn(
        'relative inline-flex select-none items-center justify-center overflow-hidden rounded-md border border-border px-5 py-3 font-medium text-foreground/80 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60',
        className,
      )}
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 bg-destructive/35"
        style={{ width: holding ? '100%' : '0%', transition: holding ? `width ${holdMs}ms linear` : 'width 160ms var(--ease-out)' }}
      />
      <span className="relative">{children}</span>
    </button>
  )
}
