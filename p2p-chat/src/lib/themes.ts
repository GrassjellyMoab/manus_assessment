export type ThemeId = "messenger" | "system7" | "ice" | "onyx" | "antique" | "bebox" | "scherzo" | "zero-red" | "zero-mint" | "zero-teal" | "ink" | "nova"

export type ThemeInfo = { id: ThemeId; name: string; blurb: string; dark: boolean | "system"; swatch: [string, string, string, string] }

export const THEMES: ThemeInfo[] = [
  { id: "messenger", name: "Messenger", blurb: "Clean green, follows your system light or dark", dark: "system", swatch: ["#ffffff", "#1d8a67", "#e9efec", "#1d8a67"] },
  { id: "system7", name: "System 7", blurb: "Black and white, hard outlines", dark: false, swatch: ["#ffffff", "#000000", "#e6e6e6", "#000000"] },
  { id: "ice", name: "Ice", blurb: "Cool platinum blue", dark: false, swatch: ["#e8eef4", "#2f6fd6", "#d3dde8", "#5f7390"] },
  { id: "onyx", name: "Onyx", blurb: "Black with caution yellow", dark: true, swatch: ["#141414", "#f2c200", "#2c2c2c", "#f2c200"] },
  { id: "antique", name: "Antique", blurb: "Warm maroon wood", dark: true, swatch: ["#3b1a1a", "#e8c9a8", "#6d3636", "#e0b39a"] },
  { id: "bebox", name: "BeBox", blurb: "Yellow tabs, clean grey", dark: false, swatch: ["#ececec", "#ffcc00", "#dcdcdc", "#222222"] },
  { id: "scherzo", name: "Scherzo", blurb: "Playful purple, green, yellow", dark: false, swatch: ["#fff1b8", "#7a5cc9", "#bfe3a8", "#3b2a66"] },
  { id: "zero-red", name: "Zero Red", blurb: "Retro ID card, red", dark: false, swatch: ["#f6efe9", "#d63a3a", "#f4c9c3", "#1a1a1a"] },
  { id: "zero-mint", name: "Zero Mint", blurb: "Retro ID card, lime", dark: false, swatch: ["#eef7e1", "#8fd14f", "#d6ecb8", "#12220a"] },
  { id: "zero-teal", name: "Zero Teal", blurb: "Retro ID card, deep teal", dark: true, swatch: ["#1f4f57", "#bfe9e4", "#336c76", "#0b1f23"] },
  { id: "ink", name: "Ink", blurb: "Monochrome sketchbook widgets", dark: false, swatch: ["#d9d9d9", "#1a1a1a", "#e4e4e4", "#1a1a1a"] },
  { id: "nova", name: "Nova", blurb: "Futuristic neon glow on deep space blue", dark: true, swatch: ["#070b1a", "#00e5ff", "#1a2347", "#00b8cc"] },
]

const KEY = "p2pchat-theme"
const isId = (v: unknown): v is ThemeId => THEMES.some((t) => t.id === v)

/** Theme is a private, local preference. It is never sent to other people in the room. */
export function loadTheme(): ThemeId {
  try { const v = localStorage.getItem(KEY); return isId(v) ? v : "messenger" } catch { return "messenger" }
}

const system = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null
let current: ThemeId = "messenger"

function paint() {
  const info = THEMES.find((t) => t.id === current)!
  const root = document.documentElement
  root.dataset.theme = current
  root.classList.toggle("dark", info.dark === "system" ? !!system?.matches : info.dark)
}

export function applyTheme(id: ThemeId, persist = false) {
  current = id
  paint()
  if (persist) { try { localStorage.setItem(KEY, id) } catch { /* private mode */ } }
}

export function startTheme() {
  applyTheme(loadTheme())
  system?.addEventListener("change", paint)
}
