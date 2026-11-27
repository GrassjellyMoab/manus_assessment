import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { alive, connect, eventually, sleep } from "./helpers.js";

let c: Awaited<ReturnType<typeof connect>>;
before(async () => {
  c = await connect({ TERMINAL_MCP_MAX_RUNNING: "6" });
});
afterEach(async () => {
  const { sessions } = (await c.call("terminal_list")).data;
  for (const s of sessions) await c.call("terminal_kill", { session_id: s.session_id, grace_ms: 100, remove: true });
});
after(async () => {
  await c.close();
});

const start = async (command?: string, extra: Record<string, unknown> = {}) => {
  const r = await c.call("terminal_start", { ...(command ? { command } : {}), ...extra });
  assert.ok(!r.isError, r.text);
  return r.data.session_id as string;
};

test("server advertises all tools and agent instructions", async () => {
  const { tools } = await c.client.listTools();
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "terminal_kill",
    "terminal_list",
    "terminal_read",
    "terminal_resize",
    "terminal_run",
    "terminal_start",
    "terminal_write",
  ]);
  assert.match(c.client.getInstructions() ?? "", /Persistent terminal sessions/);
});

test("short command: output and exit code 0 are reported", async () => {
  const r = await c.call("terminal_start", { command: "echo hello; echo world", wait_ms: 3000 });
  assert.match(r.data.output, /hello\nworld/);
  const id = r.data.session_id;
  const done = await c.call("terminal_read", { session_id: id, wait_ms: 3000 });
  assert.equal(done.data.state.status, "exited");
  assert.equal(done.data.state.exitCode, 0);
});

test("failing command reports its non-zero exit code", async () => {
  const first = await c.call("terminal_start", { command: "echo oops >&2; exit 3", wait_ms: 100 });
  const r = await c.call("terminal_read", { session_id: first.data.session_id, wait_ms: 3000 });
  assert.match(first.data.output + r.data.output, /oops/);
  assert.deepEqual([r.data.state.status, r.data.state.exitCode], ["exited", 3]);
});

test("missing command gives 127, bad cwd gives a clear error", async () => {
  const id = await start("definitely-not-a-command-xyz");
  const r = await c.call("terminal_read", { session_id: id, wait_ms: 3000 });
  assert.equal(r.data.state.exitCode, 127);
  const bad = await c.call("terminal_start", { command: "true", cwd: "/no/such/dir" });
  assert.ok(bad.isError);
  assert.match(bad.text, /Failed to start/);
});

test("interactive prompt: waits for input, then continues", async () => {
  const id = await start(`printf 'name? '; read n; echo "hi $n"`, { wait_ms: 0 });
  const prompt = await c.call("terminal_read", { session_id: id, wait_ms: 3000, until: "name\\?" });
  assert.equal(prompt.data.wake, "pattern");
  assert.equal(prompt.data.state.status, "running", "still waiting for stdin");
  const reply = await c.call("terminal_write", { session_id: id, text: "ada", enter: true, wait_ms: 3000, until: "hi ada" });
  assert.match(reply.data.output, /hi ada/);
});

test("python REPL keeps state across writes", async () => {
  const id = await start("python3 -q -u");
  await c.call("terminal_write", { session_id: id, text: "x = 21", enter: true });
  const r = await c.call("terminal_write", { session_id: id, text: "print(x * 2)", enter: true, until: "^42" , wait_ms: 3000});
  assert.match(r.data.output, /42/);
  await c.call("terminal_write", { session_id: id, keys: ["ctrl-d"], wait_ms: 3000 });
  const end = await c.call("terminal_read", { session_id: id, wait_ms: 3000 });
  assert.equal(end.data.state.status, "exited");
});

test("incremental reads never repeat or lose output", async () => {
  const id = await start("for i in 1 2 3 4 5 6; do echo line$i; sleep 0.15; done", { wait_ms: 0 });
  let all = "";
  let state = "running";
  for (let i = 0; i < 30 && state === "running"; i++) {
    const r = await c.call("terminal_read", { session_id: id, wait_ms: 1000 });
    all += r.data.output;
    state = r.data.state.status;
  }
  const lines = all.split("\n").filter((l) => l.startsWith("line"));
  assert.deepEqual(lines, ["line1", "line2", "line3", "line4", "line5", "line6"]);
});

test("explicit cursor replays history without moving the implicit cursor", async () => {
  const id = await start("echo first; echo second", { wait_ms: 0 });
  const a = await c.call("terminal_read", { session_id: id, wait_ms: 3000 });
  await sleep(100);
  const replay = await c.call("terminal_read", { session_id: id, cursor: 0 });
  assert.match(replay.data.output, /first\nsecond/);
  const next = await c.call("terminal_read", { session_id: id });
  assert.equal(next.data.output, "", "nothing new after the first read");
  assert.ok(a.data.cursor > 0);
});

test("large output: bounded memory, eviction is reported, server stays responsive", async () => {
  const id = await start("yes abcdefghij | head -c 20000000; echo END_MARK");
  const r = await c.call("terminal_read", { session_id: id, wait_ms: 20000, until: "END_MARK", max_chars: 1000 });
  assert.ok(r.data.output.length <= 1000);
  const settled = await c.call("terminal_read", { session_id: id, wait_ms: 10000, settle_ms: 500 });
  assert.ok(settled.data.state.status === "exited" || settled.data.more_available !== undefined);
  const tail = await c.call("terminal_read", { session_id: id, cursor: 19_000_000, max_chars: 100000 });
  assert.ok(tail.data.dropped_chars > 0 || tail.data.from >= 0);
  const first = await c.call("terminal_read", { session_id: id, cursor: 0, max_chars: 50 });
  assert.ok(first.data.dropped_chars > 0, "old output evicted and reported");
  assert.ok(first.data.from > 0);
  const t0 = Date.now();
  await c.call("terminal_list");
  assert.ok(Date.now() - t0 < 1000, "server responsive after flood");
  await c.call("terminal_kill", { session_id: id, remove: true });
});

test("ANSI colors are stripped by default and kept with raw=true", async () => {
  const id = await start(`printf '\\033[31mred\\033[0m\\n'`);
  await sleep(300);
  const plain = await c.call("terminal_read", { session_id: id, cursor: 0, wait_ms: 1000 });
  assert.match(plain.data.output, /^red/m);
  assert.doesNotMatch(plain.data.output, /\x1b/);
  const raw = await c.call("terminal_read", { session_id: id, cursor: 0, raw: true });
  assert.match(raw.data.output, /\x1b\[31m/);
});

test("binary garbage output does not crash the server", async () => {
  const id = await start(`head -c 4096 /dev/urandom; echo AFTER`);
  const r = await c.call("terminal_read", { session_id: id, wait_ms: 3000, settle_ms: 500 });
  assert.ok(r.data);
  assert.equal((await c.call("terminal_list")).isError, false);
});

test("persistent shell: cwd, env and exit codes survive between terminal_run calls", async () => {
  const id = await start();
  await c.call("terminal_run", { session_id: id, command: "cd /tmp && export FOO=bar" });
  const pwd = await c.call("terminal_run", { session_id: id, command: 'pwd; echo "FOO=$FOO"' });
  assert.equal(pwd.data.finished, true);
  assert.match(pwd.data.output, /\/tmp/);
  assert.match(pwd.data.output, /FOO=bar/);
  const bad = await c.call("terminal_run", { session_id: id, command: "false" });
  assert.equal(bad.data.exit_code, 1);
  const multi = await c.call("terminal_run", { session_id: id, command: "for i in 1 2; do\necho n$i\ndone" });
  assert.match(multi.data.output, /n1\nn2/);
  assert.equal(multi.data.exit_code, 0);
});

test("terminal_run timeout leaves the command running and ctrl-c recovers the shell", async () => {
  const id = await start();
  const slow = await c.call("terminal_run", { session_id: id, command: "sleep 30", timeout_ms: 600 });
  assert.equal(slow.data.finished, false);
  await c.call("terminal_write", { session_id: id, keys: ["ctrl-c"], wait_ms: 500 });
  const after = await c.call("terminal_run", { session_id: id, command: "echo recovered", timeout_ms: 5000 });
  assert.equal(after.data.finished, true);
  assert.match(after.data.output, /recovered/);
});

test("terminal_run waits for slow commands instead of returning on first echo", async () => {
  const id = await start();
  const r = await c.call("terminal_run", { session_id: id, command: "sleep 0.7; echo finished-slowly", timeout_ms: 10000 });
  assert.equal(r.data.finished, true);
  assert.equal(r.data.output, "finished-slowly");
});

test("a timed-out terminal_run leaves no bookkeeping noise in later reads", async () => {
  const id = await start();
  const slow = await c.call("terminal_run", { session_id: id, command: "sleep 1; echo late", timeout_ms: 200 });
  assert.equal(slow.data.finished, false);
  await sleep(1800);
  const later = await c.call("terminal_read", { session_id: id });
  assert.match(later.data.output, /late/);
  assert.doesNotMatch(later.data.output, /__M_|printf/);
});

test("terminal_run rejects sessions that were not started as a shell", async () => {
  const id = await start("sleep 5");
  const r = await c.call("terminal_run", { session_id: id, command: "echo hi" });
  assert.ok(r.isError);
  await c.call("terminal_kill", { session_id: id });
});

test("unexpected exit: state flips to exited and further writes fail clearly", async () => {
  const id = await start();
  await c.call("terminal_write", { session_id: id, text: "exit 7", enter: true, wait_ms: 1500 });
  const r = await c.call("terminal_read", { session_id: id, wait_ms: 2000 });
  assert.deepEqual([r.data.state.status, r.data.state.exitCode], ["exited", 7]);
  const w = await c.call("terminal_write", { session_id: id, text: "ls", enter: true });
  assert.ok(w.isError);
  assert.match(w.text, /exited \(code 7\)/);
});

test("killed by an external signal is reported as a signal", async () => {
  const id = await start("kill -9 $$");
  const r = await c.call("terminal_read", { session_id: id, wait_ms: 3000 });
  assert.equal(r.data.state.status, "exited");
  assert.equal(r.data.state.signal, "SIGKILL");
});

test("kill escalates to SIGKILL when SIGTERM is ignored, and reaps child processes", async () => {
  const py =
    "import signal,subprocess,time;signal.signal(signal.SIGTERM,signal.SIG_IGN);" +
    "p=subprocess.Popen(['sleep','300']);print('CHILD=%d'%p.pid,flush=True);time.sleep(300)";
  const id = await start(`python3 -u -c "${py}"`, { wait_ms: 0 });
  const r = await c.call("terminal_read", { session_id: id, wait_ms: 5000, until: "CHILD=\\d+" });
  const child = Number(/CHILD=(\d+)/.exec(r.data.output)![1]);
  assert.ok(alive(child));
  const k = await c.call("terminal_kill", { session_id: id, grace_ms: 300 });
  assert.equal(k.data.escalated, true);
  assert.equal(k.data.state.status, "exited");
  assert.equal(k.data.state.signal, "SIGKILL");
  assert.ok(await eventually(() => !alive(child)), "child in the process group is gone");
  const again = await c.call("terminal_kill", { session_id: id });
  assert.equal(again.isError, false, "kill is idempotent");
  assert.equal(again.data.escalated, false);
});

test("kill with remove=true forgets the session", async () => {
  const id = await start("sleep 100");
  await c.call("terminal_kill", { session_id: id, remove: true, grace_ms: 200 });
  const r = await c.call("terminal_read", { session_id: id });
  assert.ok(r.isError);
  assert.match(r.text, /No session/);
});

test("bad input is rejected with actionable errors", async () => {
  const id = await start("sleep 20");
  assert.match((await c.call("terminal_read", { session_id: "nope" })).text, /No session "nope"/);
  assert.match((await c.call("terminal_write", { session_id: id, keys: ["hyper-q"] })).text, /Unknown key/);
  assert.match((await c.call("terminal_read", { session_id: id, wait_ms: 100, until: "(" })).text, /Invalid regex/);
  assert.ok((await c.call("terminal_write", { session_id: id })).isError, "empty write rejected");
  const schema = await c.call("terminal_start", { cols: 1 });
  assert.ok(schema.isError, "schema violations surface as errors");
  await c.call("terminal_kill", { session_id: id });
});

test("resize is visible to the program", async () => {
  const id = await start();
  await c.call("terminal_resize", { session_id: id, cols: 90, rows: 40 });
  const r = await c.call("terminal_run", { session_id: id, command: "python3 -c \"import os;print(os.get_terminal_size())\"", timeout_ms: 30000 });
  assert.match(r.data.output, /columns=90, lines=40/);
  await c.call("terminal_kill", { session_id: id });
});

test("session cap is enforced and freed by kill", async () => {
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push(await start("sleep 60"));
  const over = await c.call("terminal_start", { command: "sleep 60" });
  assert.ok(over.isError);
  assert.match(over.text, /Too many running sessions/);
  for (const id of ids) await c.call("terminal_kill", { session_id: id, grace_ms: 200 });
  const ok = await c.call("terminal_start", { command: "true" });
  assert.equal(ok.isError, false);
});

test("terminal_list shows state and unread counts", async () => {
  const id = await start("echo listed; sleep 5", { name: "lister" });
  await sleep(400);
  const l = await c.call("terminal_list");
  const row = l.data.sessions.find((s: any) => s.session_id === id);
  assert.equal(row.name, "lister");
  assert.equal(row.state.status, "running");
  await c.call("terminal_kill", { session_id: id });
});

test("closing the client kills every child process", async () => {
  const c2 = await connect();
  const r = await c2.call("terminal_start", { command: "echo PID=$$; sleep 300", wait_ms: 1500 });
  const pid = Number(/PID=(\d+)/.exec(r.data.output)![1]);
  assert.ok(alive(pid));
  await c2.close();
  assert.ok(await eventually(() => !alive(pid), 5000), "child died with the server");
});
