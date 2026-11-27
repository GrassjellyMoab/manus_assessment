import { b64d } from "@/lib/crypto.js"

export type Avatar =
  | { kind: "icon"; id: string; color: string }
  | { kind: "image"; data: string }

export type Profile = { name: string; avatar: Avatar | null }

export { CHARACTERS, STYLES, idsForStyle } from "@/lib/characters.js"
import { CHARACTER_IDS } from "@/lib/characters.js"
export const AVATAR_COLORS: Record<string, string> = {
  rose: "bg-rose-500 text-white",
  orange: "bg-orange-500 text-white",
  amber: "bg-amber-500 text-white",
  emerald: "bg-emerald-600 text-white",
  teal: "bg-teal-600 text-white",
  sky: "bg-sky-500 text-white",
  indigo: "bg-indigo-500 text-white",
  violet: "bg-violet-500 text-white",
  pink: "bg-pink-500 text-white",
  slate: "bg-slate-600 text-white",
}

export const colorIds = Object.keys(AVATAR_COLORS)

export function randomIconAvatar(): Avatar {
  const pick = <T,>(a: T[]) => a[crypto.getRandomValues(new Uint32Array(1))[0] % a.length]
  return { kind: "icon", id: pick(CHARACTER_IDS), color: pick(colorIds) }
}

export function hashColor(seed: string): string {
  let h = 0
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return colorIds[h % colorIds.length]
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase()
}

export function avatarBlobUrl(data: string): string {
  return URL.createObjectURL(new Blob([b64d(data)], { type: "image/jpeg" }))
}

const SIZE = 96
const MAX_B64 = 20000

export async function photoToAvatar(file: File): Promise<Avatar> {
  const bmp = await createImageBitmap(file)
  const side = Math.min(bmp.width, bmp.height)
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext("2d")!
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, SIZE, SIZE)
  bmp.close()
  for (const q of [0.78, 0.65, 0.5, 0.35]) {
    const b64 = canvas.toDataURL("image/jpeg", q).split(",")[1]
    if (b64.length <= MAX_B64) return { kind: "image", data: b64 }
  }
  throw new Error("Image is too detailed to shrink. Try another photo.")
}

const KEY = "p2pchat.profile"

export function loadProfile(): Profile | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "null")
    if (p && typeof p.name === "string") return { name: p.name.slice(0, 40), avatar: p.avatar ?? null }
  } catch { /* ignore corrupt value */ }
  return null
}
export const saveProfile = (p: Profile) => localStorage.setItem(KEY, JSON.stringify(p))
export const forgetProfile = () => localStorage.removeItem(KEY)
