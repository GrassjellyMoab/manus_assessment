import { connect, sleep } from "../test/helpers.ts";

const c = await connect();
const say = (s: string) => console.log(`\n\x1b[1;36m== ${s}\x1b[0m`);
const show = (r: { text: string }) => console.log(r.text);

say("1. Start a long-running dev server in its own session (does not block the agent)");
const server = await c.call("terminal_start", {
  command: `python3 -u -m http.server 8765 --bind 127.0.0.1`,
  name: "dev-server",
  wait_ms: 1500,
});
show(server);
const web = server.data.session_id;

say("2. Open a second, persistent shell and probe the server from it");
const sh = (await c.call("terminal_start", { name: "shell" })).data.session_id;
await c.call("terminal_run", { session_id: sh, command: "cd /tmp && export URL=http://127.0.0.1:8765" });
show(await c.call("terminal_run", { session_id: sh, command: "curl -s -o /dev/null -w 'HTTP %{http_code}\\n' $URL/does-not-exist" }));

say("3. Read only the NEW server log lines (cursor-based): the 404 we just caused");
show(await c.call("terminal_read", { session_id: web, wait_ms: 2000, until: "404" }));

say("4. State is still there: cwd and $URL survive between calls");
show(await c.call("terminal_run", { session_id: sh, command: 'echo "$PWD $URL"' }));

say("5. Interactive program: python REPL keeps variables between writes");
const py = (await c.call("terminal_start", { command: "python3 -q -u", env: { PYTHON_BASIC_REPL: "1" } })).data.session_id;
await c.call("terminal_write", { session_id: py, text: "answer = 6 * 7", enter: true });
show(await c.call("terminal_write", { session_id: py, text: "print(answer)", enter: true, until: "^42" }));

say("6. Agent notices the server died unexpectedly: state reports exit code, no guessing");
await c.call("terminal_run", { session_id: sh, command: "pkill -9 -f 'http.server 8765'" });
await sleep(500);
show(await c.call("terminal_read", { session_id: web, wait_ms: 2000 }));

say("7. Clean up");
for (const id of [web, sh, py]) await c.call("terminal_kill", { session_id: id, grace_ms: 300 });
show(await c.call("terminal_list"));
await c.close();
