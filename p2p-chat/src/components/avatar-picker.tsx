import { useRef, useState } from "react"
import { ImagePlusIcon, Trash2Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CharacterArt, ProfileAvatar } from "@/components/profile-avatar"
import { AVATAR_COLORS, CHARACTERS, STYLES, colorIds, idsForStyle, photoToAvatar, type Avatar } from "@/lib/avatars"
import { cn } from "@/lib/utils"

type Props = { value: Avatar | null; name: string; onChange: (a: Avatar | null) => void }

export function AvatarPicker({ value, name, onChange }: Props) {
  const file = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState("")
  const current = value?.kind === "icon" ? value : { kind: "icon" as const, id: "px-cat", color: "emerald" }
  const [style, setStyle] = useState<string>(value?.kind === "icon" ? (CHARACTERS as Record<string, { style: string }>)[value.id]?.style ?? "pixel" : "pixel")

  const upload = async (f?: File) => {
    if (!f) return
    setErr("")
    try { onChange(await photoToAvatar(f)) } catch (e) { setErr((e as Error).message || "That file isn't a usable image.") }
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <ProfileAvatar avatar={value} name={name} className="size-28 text-3xl" />
      <Tabs defaultValue={value?.kind === "image" ? "photo" : "character"} className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="character">Characters</TabsTrigger>
          <TabsTrigger value="photo">Your photo</TabsTrigger>
        </TabsList>
        <TabsContent value="character" className="flex flex-col gap-3 pt-3">
          <div role="radiogroup" aria-label="Art style" className="grid grid-cols-3 gap-2">
            {STYLES.map((s) => (
              <Button key={s.id} type="button" role="radio" aria-checked={style === s.id} size="sm"
                variant={style === s.id ? "default" : "outline"} onClick={() => setStyle(s.id)}>{s.label}</Button>
            ))}
          </div>
          <div role="radiogroup" aria-label="Character" className="grid grid-cols-4 gap-2">
            {idsForStyle(style).map((id) => {
              const on = value?.kind === "icon" && value.id === id
              return (
                <button key={id} type="button" role="radio" aria-checked={on} aria-label={(CHARACTERS as Record<string, { label: string }>)[id].label}
                  onClick={() => onChange({ kind: "icon", id, color: current.color })}
                  className={cn("flex aspect-square items-center justify-center rounded-xl p-2 outline-none transition-transform duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring",
                    AVATAR_COLORS[current.color], on ? "ring-2 ring-foreground ring-offset-2 ring-offset-background" : "opacity-90 hover:opacity-100")}>
                  <CharacterArt id={id} className="size-full" />
                </button>
              )
            })}
          </div>
          <div role="radiogroup" aria-label="Background color" className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-xs text-muted-foreground">Background</span>
            {colorIds.map((c) => {
              const on = current.color === c
              return (
                <button key={c} type="button" role="radio" aria-checked={on} aria-label={c}
                  onClick={() => onChange({ ...current, color: c })}
                  className={cn("size-7 rounded-full transition-transform duration-150 ease-out active:scale-95",
                    AVATAR_COLORS[c], on && "ring-2 ring-ring ring-offset-2 ring-offset-background")} />
              )
            })}
          </div>
        </TabsContent>
        <TabsContent value="photo" className="flex flex-col items-center gap-2 pt-3">
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = "" }} />
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => file.current?.click()}>
              <ImagePlusIcon data-icon="inline-start" />Choose photo
            </Button>
            {value?.kind === "image" && (
              <Button type="button" variant="ghost" onClick={() => onChange(null)}>
                <Trash2Icon data-icon="inline-start" />Remove
              </Button>
            )}
          </div>
          <p className="text-center text-xs text-muted-foreground">
            Your photo is shrunk to 96 px on this device, its metadata (location, camera) is removed, and it is sent only inside encrypted messages to people in the room.
          </p>
          {err && <p role="alert" className="text-xs text-destructive">{err}</p>}
        </TabsContent>
      </Tabs>
    </div>
  )
}
