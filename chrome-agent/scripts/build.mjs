import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });

const common = { bundle: true, target: "chrome114", logLevel: "info", sourcemap: false };
await Promise.all([
  build({ ...common, entryPoints: ["src/background.ts"], outfile: "dist/background.js", format: "esm" }),
  build({ ...common, entryPoints: ["src/panel/panel.ts"], outfile: "dist/panel.js", format: "iife" }),
  build({ ...common, entryPoints: ["src/page/runtime.ts"], outfile: "dist/page.js", format: "iife" }),
]);
cpSync("src/manifest.json", "dist/manifest.json");
cpSync("src/panel/panel.html", "dist/panel.html");
cpSync("src/panel/panel.css", "dist/panel.css");
cpSync("src/icons", "dist/icons", { recursive: true, filter: (f) => !f.endsWith(".svg") });
