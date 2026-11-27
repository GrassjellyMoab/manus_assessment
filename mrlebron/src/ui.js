import readline from 'node:readline/promises';

const CODES = { bold: 1, dim: 2, green: 32, cyan: 36, red: 31, yellow: 33 };
const color = process.stdout.isTTY && !process.env.NO_COLOR;
export const paint = (c, s) => (color ? `\x1b[${CODES[c]}m${s}\x1b[0m` : s);
export const rgb = (n, s) => (color ? `\x1b[38;5;${n}m${s}\x1b[0m` : s);

export const preview = (s, n = 400) => {
  const one = String(s).replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n)}...` : one;
};

/** The REPL owns stdin, so it installs its own line reader here. */
let lineReader = null;
export const setLineReader = (fn) => { lineReader = fn; };

async function readLine(question) {
  if (lineReader) return lineReader(question);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(question);
  rl.close();
  return a;
}

/** Returns a confirm function. With yes=true it prints the summary and approves. */
export function makeConfirm(yes) {
  return async (summary) => {
    console.log(paint('yellow', '\nReview before running third-party code:'));
    console.log(summary);
    if (yes) return true;
    if (!lineReader && !process.stdin.isTTY) throw new Error('Confirmation needs a terminal. Re-run with --yes to approve non-interactively.');
    return /^y(es)?$/i.test((await readLine('Proceed? [y/N] ')).trim());
  };
}
