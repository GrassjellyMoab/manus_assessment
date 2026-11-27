import type { BrowserWindow } from 'electron'
import { app } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Runtime } from '../core/runtime'
import type { Clock } from '../core/sim'

interface Ctx {
  runtime: Runtime
  clock: Clock
  wins: () => { main: BrowserWindow | null; soft: BrowserWindow | null; overlay: BrowserWindow | null; floaters: BrowserWindow | null }
  dir: string
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function run(ctx: Ctx) {
  if (process.env.LB_SHOT_SET === 'ui') return runUi(ctx)
  if (process.env.LB_SHOT_SET === 'live') return runLive(ctx)
  const { runtime, clock, wins, dir } = ctx
  mkdirSync(dir, { recursive: true })
  const shot = async (name: string, w: BrowserWindow | null) => {
    if (!w || w.isDestroyed()) {
      console.log(`SHOT ${name}: window missing`)
      return
    }
    const img = await w.webContents.capturePage()
    writeFileSync(join(dir, `${name}.png`), img.toPNG())
    console.log(`SHOT ${name}: ${img.getSize().width}x${img.getSize().height}`)
  }
  await sleep(2500)
  runtime.act({ t: 'demo-trip' })
  await sleep(1500)
  await shot('01-main-calm', wins().main)

  runtime.act({ t: 'sim', patch: { mrt: { line: 'EWL', severity: 'major' }, rain: 'light' } })
  await sleep(1500)
  await shot('02-main-disruption', wins().main)

  runtime.act({ t: 'jump', tripId: 'demo', minutesBeforeLeave: 8 })
  await sleep(3000)
  await shot('03-soft', wins().soft)
  console.log('SOFT window exists:', !!wins().soft, 'focusable:', wins().soft?.isFocusable())

  runtime.act({ t: 'jump', tripId: 'demo', minutesBeforeLeave: -0.02 })
  await sleep(2500)
  await shot('04-hard', wins().overlay)
  console.log('OVERLAY alwaysOnTop:', wins().overlay?.isAlwaysOnTop(), 'visibleOnAllWorkspaces:', wins().overlay?.isVisibleOnAllWorkspaces())

  runtime.act({ t: 'phase', tripId: 'demo', e: 'dismiss' })
  clock.jumpTo(clock.now() + 12 * 60_000)
  await sleep(4500)
  await shot('05-missed', wins().overlay)

  runtime.act({ t: 'phase', tripId: 'demo', e: 'missed-acked' })
  runtime.act({ t: 'phase', tripId: 'demo', e: 'leaving' })
  await sleep(1500)
  await shot('06-main-after', wins().main)
  app.quit()
}

/** Second set: the karaoke trip, the editor tabs, a live Google fetch and the floaters. */
async function runUi({ runtime, clock, wins, dir }: Ctx) {
  mkdirSync(dir, { recursive: true })
  const main = () => wins().main!
  const js = (code: string) => main().webContents.executeJavaScript(code)
  const shot = async (name: string, w: BrowserWindow | null) => {
    if (!w || w.isDestroyed()) return console.log(`SHOT ${name}: window missing`)
    const img = await w.webContents.capturePage()
    writeFileSync(join(dir, `${name}.png`), img.toPNG())
    console.log(`SHOT ${name}: ${img.getSize().width}x${img.getSize().height}`)
  }
  const press = (sel: string, text: string, kind: 'click' | 'mousedown' = 'click') =>
    js(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.textContent.trim().includes(${JSON.stringify(text)}));if(!el)return 'missing:'+${JSON.stringify(text)};${kind === 'click' ? 'el.click()' : "el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}))"};return 'ok'})()`)
  await sleep(2500)
  runtime.act({ t: 'focus', tripId: 'karaoke' })
  const arrive = new Date(2026, 10, 28, 19, 0).getTime()
  clock.jumpTo(arrive - 150 * 60_000)
  await sleep(3500)
  await shot('10-karaoke-planned', main())
  console.log('open editor:', await js(`(()=>{document.querySelector('[aria-label="Edit trip"]').click();return 'ok'})()`))
  await sleep(800)
  console.log('tab route:', await press('[role=tab]', 'Route', 'mousedown'))
  await sleep(800)
  await shot('11-editor-saved-routes', main())
  console.log('new route:', await press('button', 'New route'))
  await sleep(500)
  console.log('fetch:', await press('button', 'Get route from Google'))
  await sleep(6000)
  await shot('12-editor-google-options', main())
  console.log('tab alerts:', await press('[role=tab]', 'Alerts', 'mousedown'))
  await sleep(800)
  await shot('13-editor-alerts', main())
  console.log('preview floaters:', await js(`window.lb.previewFloaters().then(()=> 'ok')`))
  await sleep(3500)
  await shot('14-floaters', wins().floaters)
  console.log('AI:', JSON.stringify(runtime.snapshot().ai))
  app.quit()
}

async function runLive({ runtime, wins, dir }: Ctx) {
  mkdirSync(dir, { recursive: true })
  const main = () => wins().main!
  const js = (code: string) => main().webContents.executeJavaScript(code)
  const shot = async (name: string) => {
    const img = await main().webContents.capturePage()
    writeFileSync(join(dir, `${name}.png`), img.toPNG())
    console.log(`SHOT ${name}: ${img.getSize().width}x${img.getSize().height}`)
  }
  main().webContents.on('console-message', (_e, lvl, msg) => console.log('CONSOLE', lvl, msg.slice(0, 300)))
  main().webContents.on('render-process-gone', (_e, d) => console.log('GONE', d.reason))
  main().webContents.setBackgroundThrottling(false)
  main().show()
  await sleep(2500)
  await js(`window.lb.act({t:'mode',mode:'live'}).then(()=>window.lb.act({t:'focus',tripId:'karaoke'}))`)
  await sleep(8000)
  console.log('SNAP', runtime.snapshot().mode, runtime.snapshot().focusTripId)
  console.log('DOM', await js(`document.body.innerText.slice(200,700).replace(/\\n/g,' | ')`))
  await shot('15-live-no-sim-panel')
  console.log('routes tab:', await js(`(()=>{const el=[...document.querySelectorAll('[role=tab]')].find(e=>e.textContent.includes('My routes'));el.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));return 'ok'})()`))
  await sleep(800)
  await shot('16-my-routes')
  app.quit()
}
