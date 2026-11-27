export interface Slice {
  from: number;
  to: number;
  text: string;
  /** Characters between the requested cursor and `from` that were evicted before they could be read. */
  dropped: number;
}

/**
 * Append-only output log addressed by absolute character offsets.
 * Old output is evicted once the cap is exceeded, but offsets never change,
 * so a reader holding a cursor can always tell exactly how much it missed.
 */
export class OutputBuffer {
  private text = "";
  private startOffset = 0;

  constructor(private readonly cap = 1_000_000) {}

  get start(): number {
    return this.startOffset;
  }

  get end(): number {
    return this.startOffset + this.text.length;
  }

  append(chunk: string): void {
    this.text += chunk;
    // Trim in batches so a flood of small chunks does not copy the whole buffer each time.
    if (this.text.length > this.cap * 1.5) {
      const cut = this.text.length - this.cap;
      this.text = this.text.slice(cut);
      this.startOffset += cut;
    }
  }

  slice(cursor: number, maxChars: number): Slice {
    const from = Math.min(Math.max(cursor, this.startOffset), this.end);
    const dropped = from - Math.min(cursor, from);
    const rel = from - this.startOffset;
    const text = this.text.slice(rel, rel + maxChars);
    return { from, to: from + text.length, text, dropped };
  }
}

const ANSI =
  // CSI, OSC (BEL or ST terminated), charset selects, and two-byte escapes.
  /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-2AB]|\x1b[@-Z\\-_=>]/g;
const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f]/g;

/** Index at which a trailing, still-incomplete escape sequence begins, or -1. */
export function incompleteEscapeAt(text: string): number {
  const i = text.lastIndexOf("\x1b", text.length);
  if (i === -1 || text.length - i > 256) return -1;
  const tail = text.slice(i);
  const complete = new RegExp(`^(?:${ANSI.source})`);
  if (complete.test(tail)) return -1;
  return /^\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b]*\x1b?|[()]?)$/.test(tail) ? i : -1;
}

/** Turn raw terminal bytes into text an LLM can read: no colors, no cursor codes, progress bars collapsed. */
export function render(raw: string, plain: boolean): string {
  if (!plain) return raw;
  const noEscapes = raw.replace(ANSI, "").replace(/\r\n/g, "\n");
  return noEscapes
    .split("\n")
    .map((line) => line.split("\r").filter(Boolean).pop() ?? "")
    .join("\n")
    .replace(CONTROL, "");
}

const RUN_ECHO = /^.*printf '\\n__M_%s_%d__\\n'.*\n?/gm;
const RUN_MARK = /\n?__M_[0-9a-f]{8}_\d+__\n?/g;

/** Remove the bookkeeping that terminal_run injects into a shell, so it never reaches a plain read. */
export function scrubRunNoise(text: string): string {
  return text.replace(RUN_ECHO, "").replace(RUN_MARK, "\n");
}
