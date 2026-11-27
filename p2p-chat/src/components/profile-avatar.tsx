import { useEffect, useState } from "react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { AVATAR_COLORS, CHARACTERS, avatarBlobUrl, hashColor, initials, type Avatar as AvatarData } from "@/lib/avatars"
import { cn } from "@/lib/utils"

type Op = { k: "r" | "c" | "p"; x?: number; y?: number; w?: number; h?: number; rx?: number; cx?: number; cy?: number; r?: number; d?: string; f: string; s?: string; sw?: number }
type Sprite = { style: "pixel"; label: string; palette: Record<string, string>; rows: string[] }
type Vector = { style: "cartoon" | "sleek"; label: string; ops: Op[] }

/** Draws a built-in character. Shapes come from our own table. Only the id is taken from the network. */
export function CharacterArt({ id, className }: { id: string; className?: string }) {
  const c = (CHARACTERS as Record<string, Sprite | Vector>)[id]
  if (!c) return null
  if (c.style === "pixel") {
    const rects: { x: number; y: number; fill: string }[] = []
    c.rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== ".") rects.push({ x, y, fill: c.palette[ch] }) }))
    return (
      <svg viewBox="0 0 12 12" shapeRendering="crispEdges" role="img" aria-label={c.label} className={className}>
        {rects.map((r) => <rect key={`${r.x}-${r.y}`} x={r.x} y={r.y} width={1.02} height={1.02} fill={r.fill} />)}
      </svg>
    )
  }
  const glow = c.style === "sleek" ? { filter: "drop-shadow(0 0 2px #7df9ff)" } : undefined
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label={c.label} className={className} style={glow} strokeLinecap="round" strokeLinejoin="round">
      {c.ops.map((o, i) => {
        const look = { fill: o.f, stroke: o.s, strokeWidth: o.sw }
        if (o.k === "r") return <rect key={i} {...look} x={o.x} y={o.y} width={o.w} height={o.h} rx={o.rx} />
        if (o.k === "c") return <circle key={i} {...look} cx={o.cx} cy={o.cy} r={o.r} />
        return <path key={i} {...look} d={o.d} />
      })}
    </svg>
  )
}

type Props = { avatar?: AvatarData | null; name?: string; seed?: string; className?: string }

export function ProfileAvatar({ avatar, name = "", seed, className }: Props) {
  const [url, setUrl] = useState<string | null>(null)
  const data = avatar?.kind === "image" ? avatar.data : null

  useEffect(() => {
    if (!data) { setUrl(null); return }
    const u = avatarBlobUrl(data)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [data])

  const charId = avatar?.kind === "icon" && avatar.id in CHARACTERS ? avatar.id : null
  const color = avatar?.kind === "icon" ? avatar.color : hashColor(seed ?? name)
  const tint = AVATAR_COLORS[color] ?? AVATAR_COLORS.slate

  return (
    <Avatar className={className}>
      {url && <AvatarImage src={url} alt={name ? `${name}'s photo` : "Profile photo"} />}
      <AvatarFallback className={cn(tint, "font-medium")}>
        {charId ? <CharacterArt id={charId} className="size-[78%]" /> : initials(name || "?")}
      </AvatarFallback>
    </Avatar>
  )
}
