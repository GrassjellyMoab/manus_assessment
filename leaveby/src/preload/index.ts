import { contextBridge, ipcRenderer } from 'electron'
import type { Action, PlanRequest, PlannedRoute, RouteRequest, RouteResult, Snapshot } from '../core/ipc'

const api = {
  snapshot: (): Promise<Snapshot> => ipcRenderer.invoke('lb:snapshot'),
  onSnapshot: (cb: (s: Snapshot) => void) => {
    const h = (_: unknown, s: Snapshot) => cb(s)
    ipcRenderer.on('lb:snapshot', h)
    return () => ipcRenderer.removeListener('lb:snapshot', h)
  },
  route: (r: RouteRequest): Promise<RouteResult | { error: string }> => ipcRenderer.invoke('lb:route', r),
  plan: (r: PlanRequest): Promise<PlannedRoute[] | { error: string }> => ipcRenderer.invoke('lb:plan', r),
  pickAudio: (): Promise<{ name: string; path: string } | { error: string } | null> => ipcRenderer.invoke('lb:pick-audio'),
  readAudio: (p: string): Promise<string | null> => ipcRenderer.invoke('lb:read-audio', p),
  previewFloaters: (): Promise<void> => ipcRenderer.invoke('lb:preview-floaters'),
  mapsSource: (): Promise<'google' | 'osm'> => ipcRenderer.invoke('lb:maps-source'),
  act: (a: Action) => ipcRenderer.invoke('lb:act', a),
}

contextBridge.exposeInMainWorld('lb', api)
export type LbApi = typeof api
