import { load, save, get, resolve } from './store.js';
import { fetchPlugin } from './install.js';

export function describeLaunch(spec, dir) {
  const rec = { spec, config: {}, dir };
  const r = resolve(rec);
  return [
    `plugin   ${spec.name}@${spec.version}  ${spec.description}`,
    `command  ${[r.command, ...r.args].join(' ')}`,
    `env      ${Object.entries(r.env).map(([k, v]) => `${k}=${v}`).join(' ') || '(none)'}`,
    `cwd      ${r.cwd}`,
  ].join('\n');
}

/** Installs disabled. `confirm(summary)` must resolve true or nothing is saved. */
export async function installPlugin(source, confirm) {
  const got = await fetchPlugin(source);
  const summary = describeLaunch(got.spec, got.dir) + (got.note ? `\nnote     ${got.note}` : '');
  if (!(await confirm(summary))) throw new Error('Install cancelled; nothing was saved.');
  const state = load();
  const prev = state.plugins[got.spec.name];
  state.plugins[got.spec.name] = {
    spec: got.spec, source: got.source, dir: got.dir, sha: got.sha, skill: got.skill,
    enabled: false, config: prev?.config ?? {},
  };
  save(state);
  return got.spec;
}

export function setEnabled(name, enabled) {
  const state = load();
  get(state, name).enabled = enabled;
  save(state);
}

export function removePlugin(name) {
  const state = load();
  get(state, name);
  delete state.plugins[name];
  save(state);
}

export function setConfig(name, pairs) {
  const state = load();
  const rec = get(state, name);
  for (const [k, v] of Object.entries(pairs)) {
    if (!(k in rec.spec.config)) throw new Error(`"${name}" has no config key "${k}". Known: ${Object.keys(rec.spec.config).join(', ') || '(none)'}`);
    rec.config[k] = v;
  }
  save(state);
}

export function enabledPlugins() {
  return Object.entries(load().plugins).filter(([, r]) => r.enabled);
}
