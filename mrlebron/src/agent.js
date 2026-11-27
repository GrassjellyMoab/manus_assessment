import { load } from './store.js';
import { Plugin, resultText } from './mcp.js';
import { installPlugin, setEnabled } from './ops.js';
import { paint, preview } from './ui.js';
import { requestHeaders } from './llm.js';

const HOST_TOOLS = [
  {
    name: 'mrlebron_list_plugins',
    description: 'List installed MrLebron plugins and whether each is enabled.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'mrlebron_install_plugin',
    description: 'Install a plugin from a GitHub link (https://github.com/owner/repo or .../tree/main/sub/dir, or "github:owner/repo[/sub/dir][#ref]"), a raw config URL, or a local config path. Works for any Python MCP server repo, with or without a mrlebron-plugin.json. The user is asked to approve the exact launch command. Installed plugins start disabled.',
    inputSchema: { type: 'object', properties: { source: { type: 'string' } }, required: ['source'] },
  },
  {
    name: 'mrlebron_enable_plugin',
    description: 'Enable an installed plugin so its tools become available in this conversation.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
];

const SYSTEM = `You are the agent inside MrLebron, a local agent harness. MrLebron has no built-in capabilities. Every capability comes from plugins, which are MCP servers launched over stdio. Tools named "<plugin>__<tool>" belong to that plugin.
If the user needs a capability no enabled tool provides, you can extend yourself: use mrlebron_install_plugin with the GitHub link or local path the user gave you, then mrlebron_enable_plugin, then use the new tools. The user approves every install. Never invent tools. Call tools when they help and answer concisely.`;

const REQUEST_TIMEOUT_MS = 180_000;
const NOOP_THINKING = { start() {}, stop() {} };
const wire = (p, t) => `${p}__${t}`.replace(/[^a-zA-Z0-9_-]/g, '_');
const signature = (rec) => JSON.stringify([rec.spec, rec.config, rec.dir]);
const fn = (name, t) => ({ type: 'function', function: { name, description: t.description ?? '', parameters: t.inputSchema ?? { type: 'object', properties: {} } } });
const stripThinking = (c) => (typeof c === 'string' ? c.replace(/<think>[\s\S]*?<\/think>/g, '').trim() : c);

/**
 * A conversation with a local model. Plugins stay connected between turns and are
 * re-synced with the installed roster before each one, so enable/disable/config
 * changes take effect on the next message.
 */
export function createAgent({ llm, maxSteps = 8, confirm, log = console.log, thinking = NOOP_THINKING }) {
  const live = new Map(); // plugin name -> { plugin, sig }
  const tools = new Map(); // wire name -> { plugin, tool, def }
  let history = [];

  async function detach(name) {
    const entry = live.get(name);
    if (!entry) return;
    live.delete(name);
    for (const [w, t] of tools) if (t.plugin === name) tools.delete(w);
    await entry.plugin.close().catch(() => {});
  }

  async function attach(name, rec) {
    const plugin = await Plugin.connect(name, rec);
    live.set(name, { plugin, sig: signature(rec) });
    for (const def of await plugin.listTools()) tools.set(wire(name, def.name), { plugin: name, tool: def.name, def });
  }

  async function sync(onAttach = () => {}) {
    const { plugins } = load();
    for (const [name, entry] of [...live]) {
      const rec = plugins[name];
      if (!rec?.enabled || signature(rec) !== entry.sig) await detach(name);
    }
    for (const [name, rec] of Object.entries(plugins)) {
      if (!rec.enabled || live.has(name)) continue;
      onAttach(name);
      await attach(name, rec).catch((e) => log(paint('red', `! skipping plugin "${name}": ${e.message.split('\n')[0]}`)));
    }
  }

  function systemMessage() {
    const { plugins } = load();
    const skills = [...live.keys()].filter((n) => plugins[n]?.skill).map((n) => `## ${n} skill\n${plugins[n].skill}`);
    return { role: 'system', content: [SYSTEM, ...skills].join('\n\n') };
  }

  async function say(prompt) {
    await sync();
    history.push({ role: 'user', content: prompt });
    for (let step = 0; step < maxSteps; step++) {
      const body = {
        model: llm.model,
        messages: [systemMessage(), ...history],
        tools: [...HOST_TOOLS.map((t) => fn(t.name, t)), ...[...tools].map(([w, { def }]) => fn(w, def))],
      };
      thinking.start();
      let msg;
      try {
        const res = await fetch(`${llm.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST', headers: requestHeaders(llm), body: JSON.stringify(body), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }).catch((e) => { throw new Error(e.name === 'TimeoutError' ? `Model did not answer within ${REQUEST_TIMEOUT_MS / 1000}s (${llm.model})` : `Cannot reach ${llm.baseUrl}: ${e.message}`); });
        if (!res.ok) throw new Error(`Model endpoint ${llm.baseUrl} returned ${res.status}: ${await res.text()}`);
        const data = await res.json();
        if (!data.choices?.length) throw new Error(`Model returned no choices: ${JSON.stringify(data).slice(0, 300)}`);
        msg = data.choices[0].message;
      } finally {
        thinking.stop();
      }
      msg.content = stripThinking(msg.content);
      history.push(msg);
      if (!msg.tool_calls?.length) return msg.content ?? '';
      for (const call of msg.tool_calls) {
        let args;
        try { args = JSON.parse(call.function.arguments || '{}'); } catch { args = {}; }
        history.push({ role: 'tool', tool_call_id: call.id, content: await dispatch(call.function.name, args) });
      }
    }
    return `(stopped after ${maxSteps} steps)`;
  }

  async function dispatch(wireName, args) {
    const target = tools.get(wireName);
    const who = target ? target.plugin : 'host';
    const tool = target ? target.tool : wireName.replace('mrlebron_', '');
    log(`${paint('cyan', '→')} ${paint('bold', `[${who}]`)} ${tool} ${paint('dim', JSON.stringify(args))}`);
    let out;
    try {
      out = target ? resultText(await live.get(target.plugin).plugin.callTool(target.tool, args)) : await hostTool(wireName, args);
    } catch (e) {
      out = `ERROR: ${e.message}`;
    }
    log(`${paint('green', '←')} ${paint('dim', preview(out))}`);
    return out;
  }

  async function hostTool(name, args) {
    const { plugins } = load();
    if (name === 'mrlebron_list_plugins') {
      return JSON.stringify(Object.values(plugins).map((r) => ({ name: r.spec.name, enabled: r.enabled, description: r.spec.description })));
    }
    if (name === 'mrlebron_install_plugin') {
      const spec = await installPlugin(String(args.source), confirm);
      return `Installed "${spec.name}" (disabled). Call mrlebron_enable_plugin to use it.`;
    }
    if (name === 'mrlebron_enable_plugin') {
      if (!plugins[args.name]) throw new Error(`No plugin named "${args.name}"`);
      if (!(await confirm(`Enable "${args.name}" and launch it for this conversation?`))) throw new Error('User declined to enable.');
      setEnabled(args.name, true);
      await sync();
      const names = [...tools.values()].filter((t) => t.plugin === args.name).map((t) => t.tool);
      return `Enabled "${args.name}". New tools: ${names.join(', ')}`;
    }
    throw new Error(`Unknown tool ${name}`);
  }

  return {
    say,
    sync,
    clear() { history = []; },
    liveTools: () => [...tools.values()].map((t) => `${t.plugin}.${t.tool}`),
    async close() { await Promise.all([...live.keys()].map(detach)); },
  };
}

/** One-shot: connect, answer one prompt, disconnect. */
export async function ask(prompt, opts) {
  const agent = createAgent(opts);
  try { return await agent.say(prompt); } finally { await agent.close(); }
}
