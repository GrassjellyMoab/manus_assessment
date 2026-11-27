import { test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { runTask, startEnv, type Env } from "./harness";

function readEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync("../.env", "utf8").split("\n")) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1] as string] = (m[2] as string).replace(/^["']|["']$/g, "");
  }
  return out;
}

const cfg = readEnv();
const model = process.env.LIVE_MODEL ?? "anthropic/claude-sonnet-4.5";
const TASKS: ReadonlyArray<{ name: string; url: string; task: string }> = [
  { name: "hackernews", url: "https://news.ycombinator.com/", task: "Tell me the title and the points of the top story on this page, then open its comments page." },
  { name: "wikipedia", url: "https://en.wikipedia.org/wiki/Lighthouse", task: "Find out in which year the Pharos of Alexandria lighthouse was completed according to this article. Scroll or search the page to find it." },
  ...(process.env.LIVE_SHOP_URL ? [{ name: "shop", url: process.env.LIVE_SHOP_URL, task: process.env.LIVE_SHOP_TASK ?? "Search for a USB-C cable, sort by lowest price, and open the first result. Do not buy anything." }] : []),
];

let env: Env;
test.beforeAll(async () => { env = await startEnv(); });
test.afterAll(async () => { await env.close(); });

for (const t of TASKS) {
  test(`live: ${t.name}`, async () => {
    test.setTimeout(240_000);
    const page = await env.ctx.newPage();
    await page.goto(t.url, { waitUntil: "domcontentloaded" });
    const tabId = await env.sw.evaluate(async (u) => (await chrome.tabs.query({})).filter((x) => x.url?.startsWith(u)).at(-1)?.id ?? -1, t.url);
    const panel = await env.openPanel(tabId);
    await panel.evaluate(async (c) => { await chrome.storage.local.set(c); }, { apiKey: cfg.OPENROUTER_API_KEY ?? "", baseUrl: cfg.BASE_URL ?? "https://openrouter.ai/api/v1", model });
    await panel.goto(`chrome-extension://${env.extId}/panel.html?targetTabId=${tabId}&previewMs=0`);
    await runTask(panel, t.task);
    const box = panel.locator("[data-testid=verdict]");
    await box.waitFor({ state: "visible", timeout: 200_000 });
    const steps = await panel.locator(".step").evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.replace(/\n/g, " | ")));
    console.log(`\n=== ${t.name} ===\n${steps.join("\n")}\nVERDICT: ${await box.innerText()}\n`);
    await page.screenshot({ path: `test-results/live-${t.name}.png` });
  });
}
