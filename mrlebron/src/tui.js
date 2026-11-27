import { rgb } from './ui.js';

const out = (s) => process.stdout.write(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GOLD = 220, PURPLE = 99, ORANGE = 208, DIM = 244;
const cols = () => process.stdout.columns || 80;
const center = (s, width = s.length) => ' '.repeat(Math.max(0, Math.floor((cols() - width) / 2))) + s;

export function enterScreen() {
  out('\x1b[?1049h\x1b[2J\x1b[H\x1b[?25l');
  const leave = () => out('\x1b[?25h\x1b[?1049l');
  process.once('exit', leave);
  return leave;
}

export const clearScreen = () => out('\x1b[2J\x1b[H');

const BALL = [' .---. ', '/ \\|/ \\', '|--+--|', '\\ /|\\ /', " '---' "];
const SQUASH = ['       ', ' .-----.', '(---+---)', " '-----'", '       '].map((r) => r.padEnd(9));

const TITLE = [
  '╔╦╗┬─┐  ╦  ╔═╗╔╗ ╦═╗╔═╗╔╗╔',
  '║║║├┬┘  ║  ║╣ ╠╩╗╠╦╝║ ║║║║',
  '╩ ╩┴└─  ╩═╝╚═╝╚═╝╩╚═╚═╝╝╚╝',
];

/**
 * Plays the bouncing-basketball loader until `work` settles (minimum minMs).
 * `status` is shown under the ball and can be updated by `work`.
 */
export async function splash(work, minMs = 1800) {
  const H = 7, top = 7, floorRow = top + H + 5, statusRow = floorRow + 3;
  let status = 'Warming up the court';
  const setStatus = (s) => { status = s; };
  clearScreen();
  TITLE.forEach((l, i) => out(`\x1b[${2 + i};1H${center(rgb(i === 1 ? GOLD : PURPLE, l), l.length)}`));
  out(`\x1b[6;1H${center(rgb(DIM, 'local agent harness · plugins over MCP'), 38)}`);

  let done = false;
  const p = Promise.resolve(work(setStatus)).finally(() => { done = true; });
  const t0 = Date.now();
  const N = 18;
  for (let f = 0; !done || Date.now() - t0 < minMs; f++) {
    const phase = (f % N) / N;
    const y = Math.round(H * (1 - (phase * 2 - 1) ** 2));
    const art = y === 0 ? SQUASH : BALL;
    const rowTop = top + (H - y);
    for (let r = top; r < floorRow + 1; r++) out(`\x1b[${r};1H\x1b[2K`);
    art.forEach((l, i) => out(`\x1b[${rowTop + i};1H${center(rgb(ORANGE, l), l.length)}`));
    const sw = Math.max(3, 11 - y);
    out(`\x1b[${floorRow + 1};1H${center(rgb(DIM, '─'.repeat(sw)), sw)}`);
    const dots = '.'.repeat((f >> 1) % 4);
    out(`\x1b[${statusRow};1H\x1b[2K${center(rgb(DIM, status + dots), status.length + 3)}`);
    await sleep(55);
  }
  await p;
}

/** A one-line dribbling spinner for model latency. */
export function makeThinking() {
  const frames = ['o    ', ' o   ', '  o  ', '   o ', '    o', '   o ', '  o  ', ' o   '];
  let timer = null, i = 0, t0 = 0;
  return {
    start() {
      if (timer || !process.stdout.isTTY) return;
      t0 = Date.now();
      timer = setInterval(() => out(`\r${rgb(ORANGE, `(${frames[i++ % frames.length]})`)} ${rgb(DIM, `dribbling... ${Math.floor((Date.now() - t0) / 1000)}s`)}`), 90);
    },
    stop() {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
      out('\r\x1b[2K');
    },
  };
}

export function header({ model, plugins }) {
  const w = Math.min(cols() - 2, 64);
  const line = (s, raw = s) => `│ ${s}${' '.repeat(Math.max(0, w - 4 - raw.length))} │`;
  const names = plugins.length ? plugins.join(', ') : 'none (try /install)';
  return [
    rgb(PURPLE, `╭${'─'.repeat(w - 2)}╮`),
    line(`${rgb(GOLD, 'MrLebron')} ${rgb(DIM, 'v0.1.0')}`, 'MrLebron v0.1.0'),
    line(rgb(DIM, `model ${model}`), `model ${model}`),
    line(rgb(DIM, `plugins ${names}`), `plugins ${names}`),
    line(rgb(DIM, 'Ready. Type a message, or /help, /model, /demo-workflow'), 'Ready. Type a message, or /help, /model, /demo-workflow'),
    rgb(PURPLE, `╰${'─'.repeat(w - 2)}╯`),
  ].join('\n');
}

export const PROMPT = `${rgb(ORANGE, 'lebron')} ${rgb(GOLD, '›')} `;
export const typewriter = async (s, ms = 18) => { for (const ch of s) { out(ch); await sleep(ms); } };
