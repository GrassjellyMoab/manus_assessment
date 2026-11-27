import readline from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, home } from './store.js';
import { createAgent } from './agent.js';
import { paint, rgb, setLineReader, makeConfirm } from './ui.js';
import { applyModelCommand, requestHeaders } from './llm.js';
import { enterScreen, clearScreen, splash, makeThinking, header, PROMPT, typewriter } from './tui.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const demoDir = path.join(root, 'demo');
const CLI_COMMANDS = ['list', 'install', 'inspect', 'config', 'enable', 'disable', 'remove', 'run'];
const SLASH = [...CLI_COMMANDS, 'model', 'help', 'clear', 'cls', 'tools', 'demo-workflow', 'exit', 'quit'];

const HELP = `Type a message to talk to the agent. Slash commands manage the harness:

  /list                              installed plugins
  /install <source> [--yes]          local file, github:owner/repo, git:<url>, or URL
  /inspect <plugin>                  tools and input schemas
  /config <plugin> [key=value ...]   show or set configuration
  /enable | /disable | /remove <plugin>
  /run <plugin> <tool> [key=value ...]
  /model [ollama|openrouter [id]]    show or switch the model (saved)
  /tools                             tools the agent can call right now
  /clear                             forget the conversation
  /cls                               clear the screen
  /demo-workflow                     guided tour on the demo project
  /exit                              leave (Ctrl+D also works)`;

export function tokenize(line) {
  const out = [];
  for (const m of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

export async function startRepl(runCommand, llm, { plain = false } = {}) {
  plain ||= Boolean(process.env.MRLEBRON_PLAIN);
  const leave = plain ? () => {} : enterScreen();
  try {
    await runRepl(runCommand, llm, plain);
  } finally {
    leave();
  }
}

async function runRepl(runCommand, llm, plain) {
  const thinking = makeThinking();
  const rlRef = {};
  const confirm = makeConfirm(false);
  const agent = createAgent({ llm, confirm, thinking });

  let modelNote = '';
  const boot = async (setStatus) => {
    setStatus('Checking the model');
    modelNote = await checkModel();
    setStatus('Connecting plugins');
    await agent.sync((name) => setStatus(`Starting plugin "${name}" (first run can take a minute)`));
  };
  if (plain) await boot((s) => console.log(paint('dim', s)));
  else await splash(boot);
  process.stdout.write('\x1b[?25h');

  async function checkModel() {
    try { requestHeaders(llm); } catch (e) { return `${e.message}. Slash commands still work.`; }
    const ok = await fetch(`${llm.baseUrl.replace(/\/$/, '')}/models`, { signal: AbortSignal.timeout(2500) }).then((r) => r.ok, () => false);
    return ok ? '' : `Model endpoint ${llm.baseUrl} is not answering. Slash commands still work. Start Ollama, or /model openrouter.`;
  }

  const enabled = () => Object.values(load().plugins).filter((r) => r.enabled).map((r) => r.spec.name);
  const banner = () => {
    if (!plain) clearScreen();
    console.log(header({ model: llm.model, plugins: enabled() }));
    if (modelNote) console.log(paint('yellow', `\n${modelNote}`));
    console.log();
  };
  banner();

  const rl = readline.createInterface({
    input: process.stdin, output: process.stdout, historySize: 200,
    completer: (line) => {
      const parts = line.split(/\s+/);
      const pool = parts.length === 1 ? SLASH.map((c) => `/${c}`) : Object.keys(load().plugins);
      const hits = pool.filter((c) => c.startsWith(parts.at(-1)));
      return [hits.length ? hits : pool, parts.at(-1)];
    },
  });
  rlRef.rl = rl;
  let closed = false;
  let pending = null;
  rl.on('close', () => { closed = true; pending?.(null); });
  const question = (q) => new Promise((resolve) => {
    if (closed) return resolve(null);
    pending = resolve;
    rl.question(q, (a) => { pending = null; resolve(a); });
  });
  setLineReader(question);

  let lastSigint = 0;
  rl.on('SIGINT', () => {
    if (Date.now() - lastSigint < 2000) return rl.close();
    lastSigint = Date.now();
    process.stdout.write(`\n${paint('dim', '(press Ctrl+C again, or type /exit, to leave)')}\n`);
    rl.prompt(true);
  });

  async function handle(line) {
    const text = line.trim();
    if (!text) return true;
    if (!text.startsWith('/')) {
      process.stdout.write('\n');
      const answer = await agent.say(text);
      console.log(`\n${answer}\n`);
      return true;
    }
    const [cmd, ...args] = tokenize(text.slice(1));
    if (cmd === 'exit' || cmd === 'quit') return false;
    if (cmd === 'help') console.log(`\n${HELP}\n`);
    else if (cmd === 'clear') { agent.clear(); console.log(paint('dim', '(conversation cleared)')); }
    else if (cmd === 'cls') banner();
    else if (cmd === 'model') {
      console.log(applyModelCommand(args, llm));
      if (args.length) { modelNote = await checkModel(); if (modelNote) console.log(paint('yellow', modelNote)); }
    }
    else if (cmd === 'tools') { await agent.sync(); console.log(agent.liveTools().sort().join('\n') || '(no plugin tools; /enable a plugin)'); }
    else if (cmd === 'demo-workflow') await demo();
    else if (CLI_COMMANDS.includes(cmd)) await runCommand([cmd, ...args]);
    else console.log(paint('red', `Unknown command /${cmd}. Try /help.`));
    return true;
  }

  async function safeHandle(line) {
    try { return await handle(line); } catch (e) {
      thinking.stop();
      console.log(paint('red', `error: ${e.message}`));
      return true;
    }
  }

  async function demo() {
    const wfFile = path.join(demoDir, 'workflow.json');
    const project = path.join(demoDir, 'project');
    if (!fs.existsSync(project)) return console.log(paint('red', 'Demo project missing. Run demo/reset.sh first.'));
    if (!path.resolve(home()).startsWith(path.join(demoDir, 'home'))) {
      console.log(paint('yellow', `This session uses ${home()}, not the demo home. The tour installs, enables and writes memory here.`));
      console.log(paint('dim', 'Use demo/start.sh to keep your real plugins untouched.'));
      if (!/^y/i.test((await question('Run the tour anyway? [y/N] ')) ?? '')) return;
    }
    const wf = JSON.parse(fs.readFileSync(wfFile, 'utf8'));
    const tilde = (s) => s.replace(os.homedir(), '~');
    console.log(`\n${rgb(220, wf.title)}\n${paint('dim', 'Enter runs a step. Type s then Enter to skip, q then Enter to stop.')}`);
    for (const [i, step] of wf.steps.entries()) {
      console.log(`\n${paint('bold', `Step ${i + 1}/${wf.steps.length}`)}  ${rgb(220, step.title)}`);
      if (step.note) console.log(paint('dim', step.note));
      process.stdout.write(PROMPT);
      await typewriter(step.input.replaceAll('{project}', tilde(project)));
      const key = ((await question('')) ?? 'q').trim().toLowerCase();
      if (key === 'q') return console.log(paint('dim', 'Tour stopped.'));
      if (key === 's') continue;
      if (!(await safeHandle(step.input.replaceAll('{project}', project)))) return;
    }
    console.log(`\n${rgb(220, 'Tour complete.')} ${paint('dim', 'Run demo/reset.sh to rebuild the project and start over.')}\n`);
  }

  if (process.env.MRLEBRON_AUTODEMO && !closed) await safeHandle('/demo-workflow');

  while (!closed) {
    const line = await question(PROMPT);
    if (line === null || !(await safeHandle(line))) break;
  }
  rl.close();
  await agent.close();
  console.log('Bye.');
}
