import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { scrubRunNoise } from "./buffer.js";
import { KEY_HELP, keyToBytes } from "./keys.js";
import { type ReadResult, type Session, SessionManager, ToolError, type SessionState } from "./session.js";

const INSTRUCTIONS = `Persistent terminal sessions backed by real PTYs.
Workflow: terminal_start -> (terminal_read | terminal_write | terminal_run)* -> terminal_kill.
- Sessions outlive tool calls: cwd, env vars, REPL state and background servers persist until killed.
- terminal_read is cursor based. With no cursor it returns only output you have not seen yet, so keep calling it to follow a running process. Use wait_ms to block until output arrives instead of polling.
- Every response includes the process state (running or exited with code/signal). Do not guess; read it.
- For a shell session (terminal_start without command), terminal_run executes one command and returns its output and exit code.
- Interactive programs: terminal_write text with enter=true, or keys like ctrl-c.
- Always terminal_kill sessions you no longer need.`;

const stateLine = (s: SessionState): string =>
  s.status === "running"
    ? `running pid=${s.pid}`
    : `exited code=${s.exitCode}${s.signal ? ` signal=${s.signal}` : ""}${s.terminatedByRequest ? " (terminated by request)" : ""}`;

function describeRead(id: string, r: ReadResult, extra = ""): string {
  const head = `[${id} ${stateLine(r.state)} | offsets ${r.from}..${r.cursor} | wake=${r.wake}${extra}]`;
  const notes: string[] = [];
  if (r.dropped > 0) notes.push(`[${r.dropped} chars of older output were evicted before this read]`);
  if (r.more) notes.push("[more output is available: call terminal_read again]");
  return [head, r.output, ...notes].filter((p) => p !== "").join("\n");
}

const structured = (id: string, r: ReadResult, extra: Record<string, unknown> = {}) => ({
  session_id: id,
  state: r.state,
  output: r.output,
  from: r.from,
  cursor: r.cursor,
  dropped_chars: r.dropped,
  more_available: r.more,
  wake: r.wake,
  ...extra,
});

const ok = (text: string, data: Record<string, unknown>) => ({
  content: [{ type: "text" as const, text }],
  structuredContent: data,
});

const fail = (message: string) => ({ isError: true as const, content: [{ type: "text" as const, text: message }] });

function guard<A>(fn: (args: A) => Promise<ReturnType<typeof ok>>) {
  return async (args: A) => {
    try {
      return await fn(args);
    } catch (e) {
      if (e instanceof ToolError) return fail(e.message);
      return fail(`Unexpected error: ${(e as Error).message}`);
    }
  };
}

function parsePattern(src: string | undefined): RegExp | undefined {
  if (!src) return undefined;
  try {
    return new RegExp(src, "m");
  } catch (e) {
    throw new ToolError(`Invalid regex "${src}": ${(e as Error).message}`);
  }
}

const sessionId = z.string().describe("Session id returned by terminal_start, e.g. s1");
const waitMs = z.number().int().min(0).max(300_000);
const maxChars = z.number().int().min(1).max(200_000);

export function createServer(manager = new SessionManager()): { server: McpServer; manager: SessionManager } {
  const server = new McpServer({ name: "terminal-mcp", version: "1.0.0" }, { instructions: INSTRUCTIONS });

  async function readNow(
    s: Session,
    a: { cursor?: number; wait_ms?: number; settle_ms?: number; until?: string; max_chars?: number; raw?: boolean },
  ) {
    const explicit = a.cursor !== undefined;
    const from = explicit ? a.cursor! : s.readCursor;
    const wake = a.wait_ms
      ? await s.waitForOutput({
          from,
          timeoutMs: a.wait_ms,
          settleMs: a.settle_ms ?? 250,
          pattern: parsePattern(a.until),
        })
      : "immediate";
    const r = s.readFrom(from, a.max_chars ?? 16_000, !a.raw, wake);
    if (!explicit) s.readCursor = r.cursor;
    return r;
  }

  server.registerTool(
    "terminal_start",
    {
      title: "Start a terminal session",
      description:
        "Start a persistent PTY session. Without `command` you get an interactive bash shell (use terminal_run / terminal_write). With `command` that command runs under your shell (`-c`) and the session ends when it exits. Returns the session id and the first output.",
      inputSchema: {
        command: z.string().min(1).optional().describe("Shell command line to run. Omit for an interactive shell."),
        cwd: z.string().optional().describe("Working directory. Defaults to the server's cwd."),
        env: z.record(z.string(), z.string()).optional().describe("Extra environment variables."),
        name: z.string().max(80).optional().describe("Human label shown in terminal_list."),
        cols: z.number().int().min(60).max(500).default(120),
        rows: z.number().int().min(5).max(200).default(30),
        wait_ms: waitMs.default(500).describe("Wait up to this long for first output to settle."),
      },
    },
    guard(async (a) => {
      const s = manager.start({ command: a.command, cwd: a.cwd, env: a.env, name: a.name, cols: a.cols, rows: a.rows });
      const r = await readNow(s, { wait_ms: a.wait_ms, settle_ms: 150 });
      return ok(describeRead(s.id, r), structured(s.id, r, { pid: s.state.pid, interactive_shell: s.isShell }));
    }),
  );

  server.registerTool(
    "terminal_read",
    {
      title: "Read session output",
      description:
        "Read output from a session. With no `cursor` it returns only unseen output and advances; pass `cursor` to re-read earlier output without disturbing that position. Set `wait_ms` to block until output settles, `until` (regex) matches, the process exits, or the timeout hits. ANSI codes are stripped unless raw=true.",
      inputSchema: {
        session_id: sessionId,
        cursor: z.number().int().min(0).optional().describe("Absolute offset to read from (from a previous `cursor` or `from`)."),
        wait_ms: waitMs.optional().describe("Block up to this long for new output. Default 0 (return immediately)."),
        settle_ms: z.number().int().min(0).max(10_000).optional().describe("With wait_ms: return once output has been quiet this long. Default 250."),
        until: z.string().max(200).optional().describe("With wait_ms: return as soon as new output matches this regex (e.g. 'Listening on|Error')."),
        max_chars: maxChars.optional().describe("Cap on returned characters. Default 16000."),
        raw: z.boolean().optional().describe("Return raw bytes including ANSI escapes."),
      },
    },
    guard(async (a) => {
      const s = manager.get(a.session_id);
      const r = await readNow(s, a);
      return ok(describeRead(s.id, r), structured(s.id, r));
    }),
  );

  server.registerTool(
    "terminal_write",
    {
      title: "Send input to a session",
      description: `Type into a running session. \`text\` is sent as typed; set enter=true to press Enter after it. \`keys\` are sent afterwards (${KEY_HELP}). Use wait_ms to also collect the response in the same call.`,
      inputSchema: {
        session_id: sessionId,
        text: z.string().max(100_000).optional(),
        enter: z.boolean().default(false).describe("Press Enter after text."),
        keys: z.array(z.string()).max(64).optional().describe('Named keys, e.g. ["ctrl-c"] or ["up","enter"].'),
        wait_ms: waitMs.default(500).describe("Wait for the response to settle. 0 to return immediately."),
        settle_ms: z.number().int().min(0).max(10_000).optional(),
        until: z.string().max(200).optional(),
        max_chars: maxChars.optional(),
      },
    },
    guard(async (a) => {
      const s = manager.get(a.session_id);
      if (a.text === undefined && !a.keys?.length && !a.enter) throw new ToolError("Nothing to send: provide text, keys, or enter=true.");
      let bytes = (a.text ?? "") + (a.enter ? "\r" : "");
      for (const k of a.keys ?? []) {
        try {
          bytes += keyToBytes(k);
        } catch (e) {
          throw new ToolError((e as Error).message);
        }
      }
      s.write(bytes);
      const r = await readNow(s, a);
      return ok(describeRead(s.id, r, ` | sent ${bytes.length} chars`), structured(s.id, r));
    }),
  );

  server.registerTool(
    "terminal_run",
    {
      title: "Run one command in a shell session",
      description:
        "Run a command in a persistent shell session (started without `command`) and wait for it to finish. Returns its output and exit code. Working directory, env vars and shell state persist between calls. If it exceeds timeout_ms the command keeps running: use terminal_read to follow it or terminal_write keys=['ctrl-c'] to interrupt.",
      inputSchema: {
        session_id: sessionId,
        command: z.string().min(1).max(100_000),
        timeout_ms: waitMs.default(30_000),
        max_chars: maxChars.optional(),
      },
    },
    guard(async (a) => {
      const s = manager.get(a.session_id);
      if (!s.isShell) throw new ToolError(`Session ${s.id} was started with a command, not a shell. Use terminal_write instead.`);
      const nonce = randomBytes(4).toString("hex");
      const from = s.buffer.end;
      const re = new RegExp(`__M_${nonce}_(\\d+)__`);
      // One short input line: type-ahead is unreliable because programs such as stty flush pending tty input,
      // and a tty line is capped near 1KB. The command itself travels via a private file sourced into the shell.
      const script = `/tmp/mcp-${nonce}`;
      writeFileSync(script, `${a.command}\n`, { mode: 0o600 });
      s.write(`. ${script};printf '\\n__M_%s_%d__\\n' ${nonce} $?\n`);
      let wake;
      try {
        wake = await s.waitForOutput({ from, timeoutMs: a.timeout_ms, pattern: re });
      } finally {
        rmSync(script, { force: true });
      }
      const r = s.readFrom(from, 400_000, true, wake, true);
      const m = re.exec(r.output);
      if (m) {
        const echoLine = /^.*printf '\\n__M_.*\n?/gm;
        const body = r.output.slice(0, m.index).replace(echoLine, "").replace(/\n+$/, "");
        const clipped = body.length > (a.max_chars ?? 16_000);
        const text = clipped ? `${body.slice(0, a.max_chars ?? 16_000)}\n[output truncated; ${body.length} chars total]` : body;
        s.readCursor = Math.max(s.readCursor, r.cursor);
        const code = Number(m[1]);
        return ok(`[${s.id} command finished exit_code=${code}]\n${text}`, {
          session_id: s.id,
          finished: true,
          exit_code: code,
          output: text,
          state: s.state,
        });
      }
      const partial = scrubRunNoise(r.output);
      s.readCursor = r.cursor;
      const why = wake === "exited" ? "the shell exited" : `timeout after ${a.timeout_ms}ms; command may still be running`;
      return ok(`[${s.id} command NOT finished: ${why} | ${stateLine(s.state)}]\n${partial}`, {
        session_id: s.id,
        finished: false,
        exit_code: null,
        output: partial,
        state: s.state,
        wake,
      });
    }),
  );

  server.registerTool(
    "terminal_list",
    {
      title: "List sessions",
      description: "List all sessions with their state and how much unread output each has.",
      inputSchema: {},
    },
    guard(async () => {
      const rows = manager.list().map((s) => ({
        session_id: s.id,
        name: s.opts.name ?? null,
        command: s.opts.command ?? "(interactive shell)",
        cwd: s.opts.cwd ?? process.cwd(),
        state: s.state,
        age_seconds: Math.round((Date.now() - s.startedAt) / 1000),
        unread_chars: Math.max(0, s.buffer.end - Math.max(s.readCursor, s.buffer.start)),
      }));
      const text = rows.length
        ? rows.map((r) => `${r.session_id}  ${stateLine(r.state)}  unread=${r.unread_chars}  ${r.name ?? r.command}`).join("\n")
        : "No sessions.";
      return ok(text, { sessions: rows });
    }),
  );

  server.registerTool(
    "terminal_resize",
    {
      title: "Resize the terminal",
      description: "Change the PTY size. Full-screen programs receive SIGWINCH and redraw.",
      inputSchema: { session_id: sessionId, cols: z.number().int().min(60).max(500), rows: z.number().int().min(5).max(200) },
    },
    guard(async (a) => {
      manager.get(a.session_id).resize(a.cols, a.rows);
      return ok(`Resized ${a.session_id} to ${a.cols}x${a.rows}.`, { session_id: a.session_id, cols: a.cols, rows: a.rows });
    }),
  );

  server.registerTool(
    "terminal_kill",
    {
      title: "Terminate a session",
      description:
        "Stop a session's whole process group. Sends `signal` (default SIGTERM), then SIGKILL if it has not exited after grace_ms. Safe to call on an already-exited session. Use remove=true to also forget the session and free its output.",
      inputSchema: {
        session_id: sessionId,
        signal: z.enum(["SIGTERM", "SIGINT", "SIGHUP", "SIGKILL"]).default("SIGTERM"),
        grace_ms: z.number().int().min(0).max(30_000).default(2000),
        remove: z.boolean().default(false),
      },
    },
    guard(async (a) => {
      const s = manager.get(a.session_id);
      const { escalated } = await s.terminate(a.signal, a.grace_ms);
      const final = s.readFrom(s.readCursor, 16_000, true, "exited");
      s.readCursor = final.cursor;
      if (a.remove) manager.remove(s.id);
      const note = `${escalated ? " (escalated to SIGKILL)" : ""}${a.remove ? " (removed)" : ""}`;
      return ok(describeRead(s.id, final, note), structured(s.id, final, { escalated, removed: a.remove }));
    }),
  );

  return { server, manager };
}
