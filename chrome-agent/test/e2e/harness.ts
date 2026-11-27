import { chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { startSites, type Sites } from "./sites";

export type Script = (obs: string, turn: number) => unknown;

export interface FakeLlm {
  readonly url: string;
  readonly observations: string[];
  readonly scriptErrors: string[];
  setScript(script: Script, delayMs?: number): void;
  close(): Promise<void>;
}

export async function startFakeLlm(): Promise<FakeLlm> {
  interface Active { fn: Script; delay: number; turn: number }
  let active: Active = { fn: () => ({ action: { tool: "finish", verdict: "failed", summary: "no script", evidence: [] } }), delay: 0, turn: 0 };
  const observations: string[] = [];
  const scriptErrors: string[] = [];
  const server: Server = createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [
        { id: "acme/alpha-1", name: "Acme Alpha", context_length: 128000, pricing: { prompt: "0.000002" }, supported_parameters: ["tools"] },
        { id: "acme/beta-2", name: "Acme Beta", context_length: 32000, pricing: { prompt: "0" }, supported_parameters: ["tools"] },
        { id: "other/gamma", name: "Gamma", supported_parameters: [] },
      ] }));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: Array<{ role: string; content: string }> };
    const obs = body.messages[body.messages.length - 1]?.content ?? "";
    const mine = active;
    observations.push(obs);
    if (mine.delay) await new Promise((r) => setTimeout(r, mine.delay));
    if (mine !== active || res.destroyed) return;
    let out: unknown;
    try {
      out = mine.fn(obs, mine.turn++);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      scriptErrors.push(msg);
      out = { action: { tool: "finish", verdict: "failed", summary: `script error: ${msg}`, evidence: [] } };
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: typeof out === "string" ? out : JSON.stringify(out) } }] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (addr === null || typeof addr === "string") throw new Error("no port");
  return {
    url: `http://127.0.0.1:${addr.port}`, observations, scriptErrors,
    setScript(s, d = 0) { active = { fn: s, delay: d, turn: 0 }; observations.length = 0; scriptErrors.length = 0; },
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

export function refOf(obs: string, pattern: RegExp): string {
  for (const line of obs.split("\n")) {
    const m = /^\[(g\d+e\d+)\]/.exec(line);
    if (m && pattern.test(line)) return m[1] as string;
  }
  throw new Error(`no element matching ${pattern} in observation:\n${obs.slice(0, 1500)}`);
}

export const has = (obs: string, pattern: RegExp): boolean => obs.split("\n").some((l) => l.startsWith("[g") && pattern.test(l));

export function tabIdOf(obs: string, pattern: RegExp): number {
  const line = obs.split("\n").find((l) => l.startsWith("TABS: ")) ?? "";
  for (const part of line.slice(6).split(" | ")) {
    const m = /^\*?(\d+) /.exec(part);
    if (m && pattern.test(part)) return Number(m[1]);
  }
  throw new Error(`no tab matching ${pattern} in ${line}`);
}

function chromePath(): string {
  const root = resolve(".cft/chrome");
  const dir = readdirSync(root).find((d) => d.startsWith("mac"));
  const exe = join(root, dir ?? "", "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
  if (!existsSync(exe)) throw new Error(`Chrome for Testing not found at ${exe}`);
  return exe;
}

export interface Env {
  readonly ctx: BrowserContext;
  readonly sw: Worker;
  readonly extId: string;
  readonly sites: Sites;
  readonly llm: FakeLlm;
  openSite(path: string): Promise<{ page: Page; tabId: number }>;
  openPanel(tabId: number, opts?: { apiKey?: string; askEvery?: boolean; fresh?: boolean }): Promise<Page>;
  close(): Promise<void>;
}

export async function startEnv(): Promise<Env> {
  const sites = await startSites();
  const llm = await startFakeLlm();
  const ext = resolve("dist");
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: chromePath(),
    headless: false,
    args: ["--headless=new", `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--no-first-run"],
  });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
  const extId = new URL(sw.url()).host;
  return {
    ctx, sw, extId, sites, llm,
    async openSite(path) {
      const page = await ctx.newPage();
      const url = `${sites.url}${path}`;
      await page.goto(url);
      const tabId = await sw.evaluate(async (u) => {
        const tabs = await chrome.tabs.query({});
        return tabs.filter((t) => t.url === u).at(-1)?.id ?? -1;
      }, url);
      if (tabId < 0) throw new Error(`tab for ${url} not found`);
      return { page, tabId };
    },
    async openPanel(tabId, opts = {}) {
      const panel = await ctx.newPage();
      await panel.goto(`chrome-extension://${extId}/panel.html?targetTabId=${tabId}&previewMs=0${opts.fresh ? "&fresh=1" : ""}`);
      await panel.evaluate(async ({ base, apiKey, askEvery }) => {
        await chrome.storage.local.set({ apiKey, baseUrl: base, model: "fake", askEvery });
      }, { base: llm.url, apiKey: opts.apiKey ?? "test-key", askEvery: opts.askEvery ?? false });
      return panel;
    },
    async close() {
      await ctx.close();
      await llm.close();
      await sites.close();
    },
  };
}

export async function runTask(panel: Page, task: string): Promise<void> {
  await panel.fill("#task", task);
  await panel.click("#run");
}

export async function verdictOf(panel: Page): Promise<{ verdict: string; text: string }> {
  const box = panel.locator("[data-testid=verdict]");
  await box.waitFor({ state: "visible", timeout: 60_000 });
  return { verdict: (await box.getAttribute("data-verdict")) ?? "", text: (await box.textContent()) ?? "" };
}
