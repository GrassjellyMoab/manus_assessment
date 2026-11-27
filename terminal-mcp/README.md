# terminal-mcp

An MCP server that gives agents **persistent, controllable terminal sessions** backed by real PTYs. An agent can start a command, keep reading its output, type into interactive programs, see whether it is still running, and kill it. Sessions outlive individual tool calls, so a dev server, a REPL, or a shell with its `cd` and env vars stays alive between turns.

## Problem statement

> Build an MCP server that lets MCP clients or agents create and control local terminal sessions. A client should be able to start commands, keep reading output, write to interactive processes, know the running state, and terminate a session when needed.
>
> It should feel like a terminal capability that an agent can use reliably, not just a single shell command wrapped as an MCP tool.
>
> You can also consider a more direct usage and validation scenario: can this MCP server be connected to any MCP client (for example Manus) so that the client creates and controls terminal sessions through it?

See [Verified with a real client](#verified-with-a-real-client) for the Manus test.

## Setup

Requires Node 20+ (tested on Node 22, macOS arm64).

```bash
npm install     # also fixes the node-pty spawn-helper exec bit
npm run build
npm start       # speaks MCP over stdio
```

Optional environment variables: `TERMINAL_MCP_MAX_RUNNING` (default 16), `TERMINAL_MCP_MAX_RETAINED` (64 exited sessions kept), `TERMINAL_MCP_BUFFER_CHARS` (1,000,000 per session).

## Connect a client

Any stdio MCP client works. Generic config (Claude Desktop, Cursor, etc.):

```json
{ "mcpServers": { "terminal": { "command": "node", "args": ["/absolute/path/to/terminal-mcp/dist/index.js"] } } }
```

Manus: register a custom MCP connector with the same command and args. This was done with
`manus-config connector ensure "Terminal MCP" --file draft.json`, where the draft is `{"description": "...", "mcpServers": {"terminal-mcp": {"command": "<node>", "args": ["<abs>/dist/index.js"]}}}`.

## Tools

| Tool | Purpose |
|---|---|
| `terminal_start` | Start a session. No `command` gives an interactive bash shell. With `command` it runs `$SHELL -c` and ends on exit. |
| `terminal_read` | Cursor-based read. No cursor returns only unseen output. `wait_ms` with `until` (regex) or `settle_ms` blocks efficiently instead of polling. |
| `terminal_write` | Type `text`, press `enter`, send named `keys` (`ctrl-c`, `up`, `esc`...). Can wait for the response in the same call. |
| `terminal_run` | In a shell session, run one command and get output plus exit code. State persists. |
| `terminal_list` | All sessions, state, unread counts. |
| `terminal_resize` | Resize the PTY. |
| `terminal_kill` | SIGTERM then SIGKILL after `grace_ms` to the whole process group. Idempotent. `remove=true` frees the session. |

Every response carries the process state (`running pid=..` or `exited code=.. signal=..`) plus structured JSON.

## Design and trade-offs

- **Real PTY (node-pty), not pipes.** Interactive programs, prompts, REPLs, colors and `ctrl-c` behave like a terminal. Cost: stdout and stderr are merged, and a native dependency is needed.
- **Offset-addressed output log.** Output goes to a capped buffer with absolute character offsets. Eviction never changes offsets, so a reader always learns exactly how much it missed (`dropped_chars`). This bounds memory for floods and makes reads resumable.
- **Two read modes.** An implicit cursor (what agents want: "what is new") and an explicit cursor (replay). Waiting is server-side (`wait_ms`, `until`, `settle_ms`) to save tool calls.
- **ANSI stripped by default**, carriage-return progress bars collapsed, split escape sequences never cut in half. `raw=true` gives bytes.
- **`terminal_run` uses a sentinel** written after the command so it can return a real exit code. The command body is sourced from a 0600 temp file, because a long line typed into a tty is capped near 1 KB and type-ahead is dropped by programs like `stty`. Bookkeeping is scrubbed from later reads.
- **Whole-process-group kill with escalation**, and all children die when the client disconnects.
- **Errors as tool results** with `isError` and a fix-oriented message, not protocol errors.

## Tests

```bash
npm test
```

Builds, then runs 32 tests with Node's test runner. The e2e tests spawn the real server and drive it with the official MCP SDK client over stdio. Covered: exit codes (0, non-zero, 127, signal kill), bad cwd, interactive prompts, Python REPL state, incremental reads with no loss or duplication, cursor replay, a 20 MB flood with eviction reporting, ANSI/raw, binary garbage, persistent shell state, `terminal_run` timeout then `ctrl-c` recovery, unexpected exit then write error, SIGTERM-ignoring process escalated to SIGKILL with its child reaped, idempotent kill, session cap, resize, and child cleanup when the client closes.

Demo: `npm run demo` runs a dev server, a probing shell, a REPL, and a crash in one script.

## Verified with a real client

Tested with **Manus** (registered as a custom MCP connector): it listed all 7 tools, started a shell, ran commands showing `cd`/env persistence and exit code 1, answered an interactive `read` prompt via `terminal_write`, then killed sessions (including SIGKILL escalation).

## Known limitations

- stdout and stderr are merged (PTY).
- `terminal_run` only works in shell sessions started without `command`, and a command that reads stdin or changes the shell prompt can confuse it. Use `terminal_write` there.
- Resize before a `terminal_run` was found to interact badly with the first version of the settle logic; it is now pattern-only, and covered by a test.
- No auth or sandboxing: the server runs commands as the user. Only connect trusted clients.
- Sessions are in memory. A server restart loses them.
- macOS and Linux only. Windows is untested.
- Python 3.13+ REPL redraws each keystroke; set `PYTHON_BASIC_REPL=1` for clean output.
- A process killed by a signal can report `code=0 signal=SIGKILL`. Trust `signal` first.
- Sandboxed environments may block `npx tsx` (IPC socket); the scripts use `node --import tsx` instead.
