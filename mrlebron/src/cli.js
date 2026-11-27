import { parseArgs } from 'node:util';
import { load, get, resolve } from './store.js';
import { installPlugin, setEnabled, removePlugin, setConfig, describeLaunch } from './ops.js';
import { Plugin, resultText } from './mcp.js';
import { ask } from './agent.js';
import { paint, makeConfirm } from './ui.js';
import { startRepl } from './repl.js';
import { resolveLlm, applyModelCommand } from './llm.js';

const HELP = `MrLebron: local agent harness. Every capability is an MCP-over-stdio plugin.

  mrlebron [--plain]                   open the interactive shell (--plain: no full-screen mode) (slash commands, chat, /demo-workflow)
  mrlebron install <source> [--yes]    source: ./config.json | github:owner/repo[#ref] | https://.../x.json
  mrlebron list
  mrlebron inspect <plugin>            launch it and show its tools and input schemas
  mrlebron config <plugin> [key=value ...]
  mrlebron enable <plugin> | disable <plugin> | remove <plugin>
  mrlebron run <plugin> <tool> [key=value ...] [--json '{...}']
  mrlebron model [ollama|openrouter [id]|custom <baseUrl> <model> [KEY_ENV]]   show or choose the model
  mrlebron ask "<prompt>" [--model m] [--base-url u] [--max-steps n] [--yes]

Home: $MRLEBRON_HOME (default ~/.mrlebron). Model: $MRLEBRON_MODEL (default qwen3:8b), $MRLEBRON_BASE_URL (default http://localhost:11434/v1).`;

export async function main(argv) {
  const { values: flags, positionals: [cmd, ...rest] } = parseArgs({
    args: argv, allowPositionals: true,
    options: {
      yes: { type: 'boolean', short: 'y' }, json: { type: 'string' }, model: { type: 'string' },
      'base-url': { type: 'string' }, 'max-steps': { type: 'string' }, plain: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  const llm = resolveLlm(flags);
  if (!cmd && !flags.help && process.stdin.isTTY && process.stdout.isTTY) return startRepl(main, llm, { plain: flags.plain });
  if (!cmd || flags.help || cmd === 'help') return console.log(HELP);
  const commands = { model, install, list, inspect, config, enable, disable, remove, run, ask: askCmd };
  if (!commands[cmd]) throw new Error(`Unknown command "${cmd}".\n\n${HELP}`);
  await commands[cmd](rest, flags);

  async function install([source], f) {
    if (!source) throw new Error('Usage: mrlebron install <source>');
    const spec = await installPlugin(source, makeConfirm(f.yes));
    console.log(`Installed ${paint('bold', spec.name)} (disabled). Next: inspect ${spec.name}, then enable ${spec.name}`);
  }

  function model(args) { console.log(applyModelCommand(args, llm)); }

  function list() {
    const plugins = Object.values(load().plugins);
    if (!plugins.length) return console.log('No plugins installed. Try: mrlebron install ./plugins/time.json');
    for (const r of plugins) {
      const state = r.enabled ? paint('green', 'enabled ') : paint('dim', 'disabled');
      console.log(`${state}  ${paint('bold', r.spec.name.padEnd(12))} ${r.spec.version.padEnd(10)} ${r.spec.description}`);
    }
  }

  async function inspect([name]) {
    const rec = get(load(), name);
    console.log(describeLaunch(rec.spec, rec.dir));
    console.log(`source   ${rec.source}${rec.sha ? ` @ ${rec.sha.slice(0, 10)}` : ''}`);
    console.log(`enabled  ${rec.enabled}`);
    const cfg = resolve(rec).values;
    for (const [k, def] of Object.entries(rec.spec.config)) console.log(`config   ${k} = ${cfg[k]}   (${def.description ?? ''})`);
    const p = await Plugin.connect(name, rec);
    try {
      const info = p.serverInfo;
      console.log(`server   ${info?.name} ${info?.version}\n`);
      for (const t of await p.listTools()) {
        console.log(`${paint('bold', t.name)}  ${t.description?.split('\n')[0] ?? ''}`);
        console.log(JSON.stringify(t.inputSchema, null, 2).replace(/^/gm, '    '));
      }
    } finally { await p.close(); }
  }

  function config([name, ...pairs]) {
    if (pairs.length) {
      setConfig(name, Object.fromEntries(pairs.map(splitPair)));
    }
    const rec = get(load(), name);
    const cfg = resolve(rec).values;
    for (const [k, def] of Object.entries(rec.spec.config)) console.log(`${k} = ${cfg[k]}${rec.config[k] === undefined ? '  (default)' : ''}   ${def.description ?? ''}`);
  }

  function enable([name]) { setEnabled(name, true); console.log(`Enabled ${name}`); }
  function disable([name]) { setEnabled(name, false); console.log(`Disabled ${name}`); }
  function remove([name]) { removePlugin(name); console.log(`Removed ${name}`); }

  async function run([name, tool, ...pairs], f) {
    if (!name || !tool) throw new Error('Usage: mrlebron run <plugin> <tool> [key=value ...]');
    const rec = get(load(), name);
    if (!rec.enabled) throw new Error(`Plugin "${name}" is disabled. Run: mrlebron enable ${name}`);
    const args = f.json ? JSON.parse(f.json) : Object.fromEntries(pairs.map(splitPair).map(([k, v]) => [k, coerce(v)]));
    console.log(`${paint('cyan', '→')} ${paint('bold', `[${name}]`)} ${tool} ${paint('dim', JSON.stringify(args))}`);
    const p = await Plugin.connect(name, rec);
    try {
      const res = await p.callTool(tool, args);
      console.log(`${paint('green', '←')} ${resultText(res)}`);
      if (res.isError) process.exitCode = 1;
    } finally { await p.close(); }
  }

  async function askCmd(words, f) {
    const prompt = words.join(' ');
    if (!prompt) throw new Error('Usage: mrlebron ask "<prompt>"');
    const answer = await ask(prompt, {
      llm,
      maxSteps: Number(f['max-steps'] ?? 8),
      confirm: makeConfirm(f.yes),
    });
    console.log(`\n${answer}`);
  }
}

function splitPair(s) {
  const i = s.indexOf('=');
  if (i < 1) throw new Error(`Expected key=value, got "${s}"`);
  return [s.slice(0, i), s.slice(i + 1)];
}

const coerce = (v) => { try { return JSON.parse(v); } catch { return v; } };
