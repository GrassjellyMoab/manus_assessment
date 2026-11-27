import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseGit } from '../src/install.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'mrlebron.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mrlebron-test-'));
const repo = path.join(tmp, 'dice-plugin');
fs.cpSync(path.join(root, 'examples', 'dice-plugin'), repo, { recursive: true });
for (const a of [['init', '-q'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']]) {
  execFileSync('git', ['-C', repo, ...a]);
}
const SOURCE = `git:file://${repo}`;

function mrlebron(home, args, input, extraEnv = {}) {
  return new Promise((resolve) => {
    const p = spawn('node', [bin, ...args], { env: { ...process.env, MRLEBRON_HOME: home, NO_COLOR: '1', ...extraEnv } });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, out }));
    p.stdin.end(input);
  });
}

test('lifecycle: starts empty, install is disabled, run needs enable, config changes the launch', async () => {
  const home = path.join(tmp, 'home1');
  assert.match((await mrlebron(home, ['list'])).out, /No plugins installed/);

  const inst = await mrlebron(home, ['install', SOURCE, '--yes']);
  assert.equal(inst.code, 0, inst.out);
  assert.match((await mrlebron(home, ['list'])).out, /disabled\s+dice/);

  const early = await mrlebron(home, ['run', 'dice', 'roll', 'sides=20']);
  assert.notEqual(early.code, 0);
  assert.match(early.out, /disabled/);

  await mrlebron(home, ['enable', 'dice']);
  const run = await mrlebron(home, ['run', 'dice', 'roll', 'sides=20', 'count=3']);
  assert.match(run.out, /\[dice\] roll/);
  assert.match(run.out, /"rolls": ?\[\d+, ?\d+, ?\d+\]/);

  const seeded = async (seed) => {
    await mrlebron(home, ['config', 'dice', `seed=${seed}`]);
    return (await mrlebron(home, ['run', 'dice', 'roll', 'count=5', 'sides=1000'])).out;
  };
  assert.equal(await seeded(1), await seeded(1));
  assert.notEqual(await seeded(1), await seeded(2));

  const insp = await mrlebron(home, ['inspect', 'dice']);
  assert.match(insp.out, /roll\s+Roll dice/);
  assert.match(insp.out, /"sides"/);
});

test('install rejects a malformed config without saving anything', async () => {
  const home = path.join(tmp, 'home2');
  const bad = path.join(tmp, 'bad.json');
  fs.writeFileSync(bad, JSON.stringify({ name: 'Bad Name', command: 'x' }));
  const r = await mrlebron(home, ['install', bad, '--yes']);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /"name" must match/);
  assert.match((await mrlebron(home, ['list'])).out, /No plugins installed/);
});

test('install without --yes and without a terminal refuses to run third-party code', async () => {
  const home = path.join(tmp, 'home3');
  const r = await mrlebron(home, ['install', SOURCE]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /--yes/);
  assert.match((await mrlebron(home, ['list'])).out, /No plugins installed/);
});

test('ask: the agent extends itself from an empty roster, then calls the new plugin', async () => {
  const home = path.join(tmp, 'home4');
  const seenToolSets = [];
  const script = [
    { name: 'mrlebron_install_plugin', args: { source: SOURCE } },
    { name: 'mrlebron_enable_plugin', args: { name: 'dice' } },
    { name: 'dice__roll', args: { sides: 6, count: 2 } },
  ];
  let turn = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const r = JSON.parse(body);
      seenToolSets.push(r.tools.map((t) => t.function.name));
      const step = script[turn++];
      const message = step
        ? { role: 'assistant', content: null, tool_calls: [{ id: `c${turn}`, type: 'function', function: { name: step.name, arguments: JSON.stringify(step.args) } }] }
        : { role: 'assistant', content: `done after ${r.messages.filter((m) => m.role === 'tool').length} tool results` };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1`;
    const r = await mrlebron(home, ['ask', 'roll two dice', '--base-url', url, '--model', 'fake', '--yes']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /\[host\] install_plugin/);
    assert.match(r.out, /\[dice\] roll \{"sides":6,"count":2\}/);
    assert.match(r.out, /done after 3 tool results/);
    assert.ok(!seenToolSets[0].includes('dice__roll'), 'dice tool absent before install');
    assert.ok(seenToolSets.at(-1).includes('dice__roll'), 'dice tool offered after enable');
  } finally {
    server.close();
  }
});

test('model: presets save without storing a key, and a missing key is reported clearly', async () => {
  const home = path.join(tmp, 'home5');
  const env = { OPENROUTER_API_KEY: '', MRLEBRON_API_KEY: '' };
  const set = await mrlebron(home, ['model', 'openrouter'], undefined, env);
  assert.match(set.out, /minimax\/minimax-m3 via https:\/\/openrouter.ai\/api\/v1 \(key from \$OPENROUTER_API_KEY, NOT SET\)/);
  assert.ok(!fs.readFileSync(path.join(home, 'settings.json'), 'utf8').includes('sk-'));
  const ask = await mrlebron(home, ['ask', 'hi', '--yes'], undefined, env);
  assert.notEqual(ask.code, 0);
  assert.match(ask.out, /OPENROUTER_API_KEY is not set/);
  const withKey = await mrlebron(home, ['model'], undefined, { OPENROUTER_API_KEY: 'sk-test' });
  assert.ok(!withKey.out.includes('NOT SET'));
});

test('ask sends the bearer token and the chosen model to the endpoint', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, model: JSON.parse(body).model });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/v1`;
    const r = await mrlebron(path.join(tmp, 'home6'), ['ask', 'hi', '--base-url', url, '--model', 'minimax/minimax-m3'], undefined, { MRLEBRON_API_KEY: 'sk-test' });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(seen, [{ auth: 'Bearer sk-test', model: 'minimax/minimax-m3' }]);
  } finally {
    server.close();
  }
});

test('parseGit understands GitHub shorthand, tree URLs with subpaths, and plain git URLs', () => {
  const sub = parseGit('https://github.com/modelcontextprotocol/servers/tree/main/src/fetch');
  assert.equal(sub.url, 'https://github.com/modelcontextprotocol/servers.git');
  assert.equal(sub.ref, 'main');
  assert.equal(sub.sub, 'src/fetch');
  assert.deepEqual(parseGit('github:o/r/pkg/x#v1'), { url: 'https://github.com/o/r.git', key: 'o-r-pkg_x', ref: 'v1', sub: 'pkg/x' });
  assert.equal(parseGit('github:o/r').sub, undefined);
  assert.equal(parseGit('./plugins/time.json'), null);
});

function gitRepo(name, files) {
  const dir = path.join(tmp, name);
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), body);
  }
  for (const a of [['init', '-q'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']]) execFileSync('git', ['-C', dir, ...a]);
  return { dir, sha: execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD']).toString().trim() };
}

test('a git repo with no manifest installs from its pyproject, pinned to the commit', async () => {
  const { dir, sha } = gitRepo('plain-server', {
    'pyproject.toml': '[project]\nname = "mcp-server-thing"\nversion = "1.2.3"\ndescription = "A thing"\n\n[project.scripts]\nmcp-server-thing = "thing:main"\n',
  });
  const home = path.join(tmp, 'home7');
  const r = await mrlebron(home, ['install', `git:file://${dir}`, '--yes']);
  assert.equal(r.code, 0, r.out);
  assert.ok(r.out.includes(`uvx --from git+file://${dir}@${sha} mcp-server-thing`), r.out);
  assert.match(r.out, /launch command derived from pyproject.toml/);
  assert.match((await mrlebron(home, ['list'])).out, /disabled\s+thing\s+1\.2\.3\s+A thing/);
});

test('a git repo with neither manifest nor Python package is refused and nothing is saved', async () => {
  const { dir } = gitRepo('empty-server', { 'README.md': 'nothing here' });
  const home = path.join(tmp, 'home8');
  const r = await mrlebron(home, ['install', `git:file://${dir}`, '--yes']);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /no mrlebron-plugin.json and no recognizable Python package/);
  assert.match((await mrlebron(home, ['list'])).out, /No plugins installed/);
});
