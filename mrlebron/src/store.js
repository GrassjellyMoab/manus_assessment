import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const home = () => process.env.MRLEBRON_HOME || path.join(os.homedir(), '.mrlebron');
const stateFile = () => path.join(home(), 'plugins.json');

/** @returns {{plugins: Record<string, PluginRecord>}} */
export function load() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return { plugins: {} };
    throw e;
  }
}

export function save(state) {
  fs.mkdirSync(path.join(home(), 'data'), { recursive: true });
  const tmp = `${stateFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, stateFile());
}

export function get(state, name) {
  const rec = state.plugins[name];
  if (!rec) throw new Error(`No plugin named "${name}". Run: mrlebron list`);
  return rec;
}

const NAME = /^[a-z0-9][a-z0-9_-]*$/;
const isStr = (v) => typeof v === 'string';

/** Parses an untrusted plugin config into a PluginSpec. Throws with a precise message. */
export function parseSpec(raw) {
  const bad = (m) => { throw new Error(`Invalid plugin config: ${m}`); };
  if (!raw || typeof raw !== 'object') bad('expected a JSON object');
  if (!isStr(raw.name) || !NAME.test(raw.name)) bad('"name" must match [a-z0-9][a-z0-9_-]*');
  if (!isStr(raw.command) || !raw.command) bad('"command" must be a non-empty string');
  const args = raw.args ?? [];
  if (!Array.isArray(args) || !args.every(isStr)) bad('"args" must be an array of strings');
  const env = raw.env ?? {};
  if (typeof env !== 'object' || Array.isArray(env) || !Object.values(env).every(isStr)) bad('"env" must map strings to strings');
  const config = raw.config ?? {};
  for (const [k, v] of Object.entries(config)) {
    if (!v || !isStr(v.default)) bad(`config.${k} needs a string "default"`);
  }
  return {
    name: raw.name,
    version: isStr(raw.version) ? raw.version : '0.0.0',
    description: isStr(raw.description) ? raw.description : '',
    command: raw.command, args, env, config,
  };
}

/** Expands ${config.x}, ${home}, ${dir} in args and env. Returns what will actually be spawned. */
export function resolve(rec) {
  const values = {};
  for (const [k, def] of Object.entries(rec.spec.config)) values[k] = rec.config[k] ?? def.default;
  const ctx = { home: home(), dir: rec.dir ?? process.cwd() };
  const expand = (s, depth = 0) => s.replace(/\$\{(config\.)?([A-Za-z0-9_]+)\}/g, (_, isCfg, key) => {
    const v = isCfg ? values[key] : ctx[key];
    if (v === undefined) throw new Error(`Unknown template variable \${${isCfg ?? ''}${key}} in plugin "${rec.spec.name}"`);
    return depth < 2 ? expand(v, depth + 1) : v;
  });
  return {
    command: rec.spec.command,
    args: rec.spec.args.map((a) => expand(a)),
    env: Object.fromEntries(Object.entries(rec.spec.env).map(([k, v]) => [k, expand(v)])),
    cwd: rec.dir ?? process.cwd(),
    values,
  };
}
