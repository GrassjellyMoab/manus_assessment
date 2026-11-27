// Renders src/icons/icon.svg to PNGs with Chrome for Testing. Run: node scripts/icons.mjs
import { chromium } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
function findChrome() {
  const root = resolve(".cft/chrome");
  const dir = readdirSync(root).find((d) => d.startsWith("mac"));
  const exe = join(root, dir ?? "", "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
  if (!existsSync(exe)) throw new Error(`Chrome for Testing not found at ${exe}`);
  return exe;
}
const svg = readFileSync("src/icons/icon.svg", "utf8");
const browser = await chromium.launch({ executablePath: findChrome(), headless: false, args: ["--headless=new"] });
for (const size of [16, 32, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: `src/icons/icon-${size}.png`, omitBackground: true });
  await page.close();
}
await browser.close();
