import * as React from 'react'
import { Switch as SwitchPrimitive } from 'radix-ui'
import { cn } from '@/lib/utils'

function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'peer inline-flex h-5 w-9 shrink-0 items-center rounded-sm border border-border bg-secondary outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary/25',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="pointer-events-none block size-3.5 translate-x-0.5 rounded-[1px] bg-muted-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] data-[state=checked]:translate-x-[18px] data-[state=checked]:bg-primary" />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
