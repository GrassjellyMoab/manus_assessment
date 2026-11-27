import { useState } from "react"
import { CheckIcon, PaletteIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { THEMES, applyTheme, loadTheme, type ThemeId } from "@/lib/themes"

/** A clearly labeled button. On narrow screens only the icon shows, but it stays a full-size touch target. */
export function ThemePicker({ className }: { className?: string }) {
  const [active, setActive] = useState<ThemeId>(loadTheme)
  const pick = (id: ThemeId) => { setActive(id); applyTheme(id, true) }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="lg" aria-label="Change theme" className={className}>
          <PaletteIcon data-icon="inline-start" /><span className="hidden sm:inline">Theme</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Pick your look</DialogTitle>
          <DialogDescription>This only changes how the app looks for you. Other people in the room are not told and keep their own theme.</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[60svh] grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-3" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={active === t.id} onClick={() => pick(t.id)}
              className="group flex flex-col gap-2 rounded-lg border bg-card p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring aria-checked:ring-2 aria-checked:ring-primary">
              <span className="flex h-14 overflow-hidden rounded-md border" style={{ background: t.swatch[0], borderColor: t.swatch[3] }}>
                <span className="m-2 flex-1 rounded-sm" style={{ background: t.swatch[1], border: `2px solid ${t.swatch[3]}` }} />
                <span className="my-2 mr-2 w-4 rounded-sm" style={{ background: t.swatch[2], border: `2px solid ${t.swatch[3]}` }} />
              </span>
              <span className="flex items-center gap-1 text-sm font-medium">{t.name}{active === t.id && <CheckIcon className="size-3.5 text-primary" />}</span>
              <span className="text-xs text-muted-foreground">{t.blurb}</span>
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
