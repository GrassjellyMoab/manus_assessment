import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const base = process.argv[2] ?? 'http://127.0.0.1:8080';
const served = await (await fetch(`${base}/build-hash`)).json();
const listFiles = (d, b = d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? listFiles(path.join(d, e.name), b) : [path.relative(b, path.join(d, e.name)).split(path.sep).join('/')]).sort();
const local = Object.fromEntries(listFiles(dir).map((f) =>
  [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, f))).digest('hex')]));

let bad = 0;
for (const f of new Set([...Object.keys(served), ...Object.keys(local)])) {
  const ok = served[f] === local[f];
  if (!ok) bad++;
  console.log(`${ok ? 'match   ' : 'MISMATCH'} ${f}`);
}
console.log(bad ? `\n${bad} file(s) differ from your local source. Do not trust this server.` : '\nServed client files match your local source.');
process.exit(bad ? 1 : 0);
