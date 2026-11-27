import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, screen, shell, Tray } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { LlmConfig } from '../core/advisor'
import type { Action, PlanRequest, RouteRequest, Snapshot } from '../core/ipc'
import { Runtime, type Persisted, type Store } from '../core/runtime'
import { seed } from '../core/seed'
import { Clock } from '../core/sim'
import { MIN } from '../core/types'
import { createLiveProvider } from './live'
import { lookupRoute, planRoutes } from './maps'
import { alertOf } from '../core/types'

const rendererUrl = process.env['ELECTRON_RENDERER_URL']

function readEnv(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of [join(process.cwd(), '..', '.env'), join(process.cwd(), '.env'), join(process.cwd(), '.env.local'), join(app.getPath('userData'), '.env')]) {
    if (!existsSync(f)) continue
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/)
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
  return { ...out, ...(process.env as Record<string, string>) }
}

function fileStore(): Store {
  const file = join(app.getPath('userData'), 'leaveby.json')
  return {
    load: () => {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as Persisted
      } catch {
        return null
      }
    },
    save: (p) => {
      mkdirSync(app.getPath('userData'), { recursive: true })
      writeFileSync(file, JSON.stringify(p, null, 2))
    },
  }
}

let main: BrowserWindow | null = null
let soft: BrowserWindow | null = null
let overlay: BrowserWindow | null = null
let tray: Tray | null = null
let runtime: Runtime
let last: Snapshot | null = null

function load(win: BrowserWindow, route: string) {
  if (rendererUrl) void win.loadURL(`${rendererUrl}#/${route}`)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash: `/${route}` })
}

const webPrefs = { preload: join(__dirname, '../preload/index.mjs'), sandbox: false, contextIsolation: true }

function createMain() {
  main = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: '#0d0b09',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    show: false,
    webPreferences: webPrefs,
  })
  main.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  load(main, '')
  main.once('ready-to-show', () => main?.show())
  main.on('closed', () => (main = null))
}

function showSoft() {
  if (soft && !soft.isDestroyed()) return
  const wa = screen.getPrimaryDisplay().workArea
  soft = new BrowserWindow({
    width: 380,
    height: 196,
    x: wa.x + wa.width - 380 - 16,
    y: wa.y + 12,
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: true,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    webPreferences: webPrefs,
  })
  soft.setAlwaysOnTop(true, 'floating')
  soft.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  load(soft, 'soft')
  soft.once('ready-to-show', () => soft?.showInactive())
  soft.on('closed', () => (soft = null))
}

function hideSoft() {
  if (soft && !soft.isDestroyed()) soft.close()
  soft = null
}

function showOverlay() {
  if (overlay && !overlay.isDestroyed()) return
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  overlay = new BrowserWindow({
    ...d.bounds,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    hasShadow: false,
    show: false,
    webPreferences: webPrefs,
  })
  overlay.setAlwaysOnTop(true, 'screen-saver')
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  load(overlay, 'hard')
  overlay.once('ready-to-show', () => {
    overlay?.show()
    overlay?.focus()
  })
  overlay.on('closed', () => (overlay = null))
}

function hideOverlay() {
  if (overlay && !overlay.isDestroyed()) overlay.close()
  overlay = null
}

let floaters: BrowserWindow | null = null
let previewUntil = 0
function syncFloaters() {
  const s = last
  const trip = (id: string | null) => s?.trips.find((t) => t.id === id)
  const hard = trip(s?.hardTripId ?? null)
  const softT = trip(s?.softTripId ?? null)
  const want = (hard && alertOf(hard).floaters !== 'off') || (!hard && softT && alertOf(softT).floaters === 'soft-hard') || Date.now() < previewUntil
  if (want && !(floaters && !floaters.isDestroyed())) {
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    floaters = new BrowserWindow({
      x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
      frame: false, transparent: true, hasShadow: false, resizable: false, focusable: false, skipTaskbar: true, show: false, alwaysOnTop: true, webPreferences: webPrefs,
    })
    floaters.setIgnoreMouseEvents(true)
    floaters.setAlwaysOnTop(true, 'screen-saver', 2)
    floaters.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    load(floaters, 'floaters')
    floaters.once('ready-to-show', () => floaters?.showInactive())
    floaters.on('closed', () => (floaters = null))
  } else if (!want && floaters && !floaters.isDestroyed()) {
    floaters.close()
    floaters = null
  }
}
function trayTitle(s: Snapshot): string {
  const runs = Object.values(s.runs).filter((r) => r.announcedLeaveAt != null && r.phase.kind !== 'left' && r.phase.kind !== 'skipped')
  if (runs.length === 0) return 'LeaveBy'
  runs.sort((a, b) => a.announcedLeaveAt! - b.announcedLeaveAt!)
  const r = runs[0]
  const mins = Math.round((r.announcedLeaveAt! - s.now) / MIN)
  if (mins <= 0) return 'LEAVE NOW'
  if (mins >= 120) return `Leave in ${Math.floor(mins / 60)}h ${mins % 60}m`
  return `Leave in ${mins} min`
}

let lastTitle = ''
function onChange(s: Snapshot) {
  last = s
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('lb:snapshot', s)
  syncFloaters()
  if (s.hardTripId) showOverlay()
  else hideOverlay()
  if (s.softTripId && !s.hardTripId) showSoft()
  else hideSoft()
  const title = trayTitle(s)
  if (title !== lastTitle && tray) {
    tray.setTitle(title)
    tray.setToolTip(title)
    lastTitle = title
  }
}

function createTray() {
  tray = new Tray(nativeImage.createEmpty())
  tray.setTitle('LeaveBy')
  tray.on('click', () => {
    if (!main) createMain()
    else main.show()
  })
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open LeaveBy', click: () => (main ? main.show() : createMain()) }, { type: 'separator' }, { role: 'quit' }]))
}

function llmConfig(env: Record<string, string>): LlmConfig | null {
  const apiKey = env.OPENAI_API_KEY || env.OPENROUTER_API_KEY
  if (!apiKey) return null
  const openRouter = !env.OPENAI_API_KEY && !!env.OPENROUTER_API_KEY
  const baseUrl = env.OPENAI_BASE_URL || env.BASE_URL || (openRouter ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1')
  return { apiKey, baseUrl, model: env.LEAVEBY_MODEL || (openRouter || /openrouter/.test(baseUrl) ? 'openai/gpt-4.1-mini' : 'gpt-4.1-mini') }
}

app.whenReady().then(() => {
  const env = readEnv()
  const clock = new Clock()
  runtime = new Runtime(
    { clock, store: fileStore(), live: createLiveProvider({ ltaKey: env.LTA_ACCOUNT_KEY ?? null }), llm: llmConfig(env), onChange },
    seed,
  )
  ipcMain.handle('lb:route', (_e, r: RouteRequest) => lookupRoute(r, env.GOOGLE_MAPS_API_KEY || null))
  ipcMain.handle('lb:plan', (_e, r: PlanRequest) => planRoutes(r, env.GOOGLE_MAPS_API_KEY || null, env.LTA_ACCOUNT_KEY || null, join(app.getPath('userData'), 'busstops.json')))
  ipcMain.handle('lb:pick-audio', async () => {
    const r = await dialog.showOpenDialog({ title: 'Pick an alarm sound', properties: ['openFile'], filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] }] })
    if (r.canceled || !r.filePaths[0]) return null
    const src = r.filePaths[0]
    if (statSync(src).size > 12 * 1024 * 1024) return { error: 'That file is over 12 MB. Pick a shorter clip.' }
    const dir = join(app.getPath('userData'), 'sounds')
    mkdirSync(dir, { recursive: true })
    const dest = join(dir, `${Date.now().toString(36)}${extname(src).toLowerCase()}`)
    copyFileSync(src, dest)
    return { name: basename(src), path: dest }
  })
  ipcMain.handle('lb:read-audio', (_e, p: string) => {
    const dir = join(app.getPath('userData'), 'sounds')
    if (!p.startsWith(dir) || !existsSync(p)) return null
    const mime: Record<string, string> = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac' }
    return `data:${mime[extname(p)] ?? 'audio/mpeg'};base64,${readFileSync(p).toString('base64')}`
  })
  ipcMain.handle('lb:preview-floaters', () => {
    previewUntil = Date.now() + 6000
    syncFloaters()
    setTimeout(syncFloaters, 6100)
  })
  ipcMain.handle('lb:maps-source', () => (env.GOOGLE_MAPS_API_KEY ? 'google' : 'osm'))
  ipcMain.handle('lb:snapshot', () => last ?? runtime.snapshot())
  ipcMain.handle('lb:act', (_e, a: Action) => {
    if (a.t === 'open-main') {
      if (!main) createMain()
      else main.show()
      return
    }
    runtime.act(a)
  })
  createTray()
  createMain()
  runtime.start()
  if (process.env.LB_SHOT) void import('./shots').then((m) => m.run({ runtime, clock, wins: () => ({ main, soft, overlay, floaters }), dir: process.env.LB_SHOT! }))
})

app.on('window-all-closed', () => {})
app.on('activate', () => {
  if (!main) createMain()
})
app.on('before-quit', () => runtime?.stop())
