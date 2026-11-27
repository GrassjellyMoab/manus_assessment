// node-pty 1.1.0 ships spawn-helper without the executable bit on some installs, which makes every spawn fail with "posix_spawnp failed".
import { chmodSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "node-pty", "prebuilds");
if (existsSync(root)) {
  for (const dir of readdirSync(root)) {
    const helper = join(root, dir, "spawn-helper");
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}
