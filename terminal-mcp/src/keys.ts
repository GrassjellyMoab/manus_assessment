const NAMED: Record<string, string> = {
  enter: "\r",
  return: "\r",
  tab: "\t",
  escape: "\x1b",
  esc: "\x1b",
  backspace: "\x7f",
  delete: "\x1b[3~",
  space: " ",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  home: "\x1b[H",
  end: "\x1b[F",
  pageup: "\x1b[5~",
  pagedown: "\x1b[6~",
};

export const KEY_HELP =
  "enter, tab, esc, backspace, delete, space, up, down, left, right, home, end, pageup, pagedown, ctrl-<letter> (ctrl-c, ctrl-d, ctrl-z, ...)";

/** Translate a key name such as "ctrl-c" or "up" into the bytes a terminal would send. */
export function keyToBytes(name: string): string {
  const key = name.trim().toLowerCase();
  const named = NAMED[key];
  if (named !== undefined) return named;
  const ctrl = /^(?:ctrl|c)-([a-z\\\]\[])$/.exec(key);
  if (ctrl) {
    const ch = ctrl[1]!;
    return String.fromCharCode(ch.charCodeAt(0) & 0x1f);
  }
  throw new Error(`Unknown key "${name}". Supported: ${KEY_HELP}`);
}
