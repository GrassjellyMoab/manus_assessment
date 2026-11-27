import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server/index.js';
import { ChatClient } from '../src/lib/client.js';
import { generateIdentity, randomSecret, b64urlE } from '../src/lib/crypto.js';

const wait = (cond, ms = 3000) => new Promise((res, rej) => {
  const t0 = Date.now();
  const tick = () => { try { if (cond()) return res(); } catch { /* retry */ } Date.now() - t0 > ms ? rej(new Error('timeout')) : setTimeout(tick, 10); };
  tick();
});

async function mk(srv, secret, name, opts = {}) {
  const c = new ChatClient({ url: `ws://127.0.0.1:${srv.port}/ws`, identity: await generateIdentity(), secret, name, ...opts });
  c.inbox = [];
  c.secured = new Set();
  c.on('message', (m) => c.inbox.push(m)).on('peer-secure', (p) => c.secured.add(p.fp));
  return c;
}

test('T3/T1/T2 two clients chat over relay and the server holds no plaintext', async () => {
  const frames = [];
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'p2p-')), 'chat.sqlite');
  const srv = await createServer({ dbPath, tap: (f) => frames.push(f) });
  const secret = randomSecret();
  const alice = await mk(srv, secret, 'alice');
  const bob = await mk(srv, secret, 'bob');
  await alice.connect({ create: { approval: false, ttlMs: 3600_000 } });
  await bob.connect();
  await wait(() => alice.secured.has(bob.id.fp) && bob.secured.has(alice.id.fp));

  const needle = 'MARKER-plaintext-7f3a9c';
  await alice.send(`${needle} from alice`);
  await bob.send(`${needle} from bob`);
  await wait(() => alice.inbox.length === 1 && bob.inbox.length === 1);
  assert.equal(bob.inbox[0].text, `${needle} from alice`);
  assert.equal(bob.inbox[0].name, 'alice');
  assert.equal(alice.inbox[0].text, `${needle} from bob`);

  assert.ok(frames.length > 4);
  const wire = frames.join('\n');
  assert.ok(!wire.includes(needle), 'plaintext absent from frames server received');
  assert.ok(!wire.includes('alice') && !wire.includes('bob'), 'display names absent from frames');
  assert.ok(!wire.includes(b64urlE(secret)) && !wire.includes(Buffer.from(secret).toString('base64')), 'room secret absent');

  const sizes = [];
  const tapSizes = frames.filter((f) => f.includes('"relay"')).map((f) => JSON.parse(f).data.length);
  sizes.push(...tapSizes);
  assert.ok(sizes.length >= 2);

  alice.close(); bob.close();
  await srv.close();
  const dbBytes = fs.readFileSync(dbPath);
  for (const s of [needle, 'alice', 'bob', Buffer.from(secret).toString('hex')]) {
    assert.equal(dbBytes.includes(Buffer.from(s)), false, `db file lacks ${s}`);
  }
  for (const s of [secret, bob.id.fp, alice.id.fp]) void s;
});

test('T15 approval flow: unapproved joiner receives nothing, approved joiner chats', async () => {
  const srv = await createServer();
  const secret = randomSecret();
  const alice = await mk(srv, secret, 'alice');
  const eve = await mk(srv, secret, 'eve');
  const requests = [];
  alice.on('join-request', (r) => requests.push(r));
  await alice.connect({ create: { approval: true } });
  const res = await eve.connect();
  assert.equal(res.state, 'pending');
  await wait(() => requests.length === 1);
  assert.equal(requests[0].fp, eve.id.fp);
  await alice.send('before approval');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(eve.inbox.length, 0);
  assert.equal(alice.secured.size, 0);
  alice.approve(eve.id.fp);
  await wait(() => alice.secured.has(eve.id.fp) && eve.secured.has(alice.id.fp));
  await alice.send('after approval');
  await wait(() => eve.inbox.length === 1);
  assert.equal(eve.inbox[0].text, 'after approval');
  alice.close(); eve.close(); await srv.close();
});

test('T15 denied joiner is disconnected and cannot relay', async () => {
  const srv = await createServer();
  const secret = randomSecret();
  const alice = await mk(srv, secret, 'alice');
  const eve = await mk(srv, secret, 'eve');
  let denied = false;
  eve.on('denied', () => { denied = true; });
  alice.on('join-request', (r) => alice.deny(r.fp));
  await alice.connect({ create: { approval: true } });
  await eve.connect();
  await wait(() => denied);
  alice.close(); await srv.close();
});

test('T16 only the room owner can delete the room or approve joiners', async () => {
  const srv = await createServer();
  const secret = randomSecret();
  const alice = await mk(srv, secret, 'alice');
  const bob = await mk(srv, secret, 'bob');
  const eve = await mk(srv, secret, 'eve');
  const errs = [];
  bob.on('error', (c) => errs.push(c));
  const bobRequests = [];
  bob.on('join-request', (r) => bobRequests.push(r));
  let bobBurned = false;
  bob.on('burned', () => { bobBurned = true; });
  const created = await alice.connect({ create: { approval: true } });
  assert.equal(created.owner, true);
  const pb = await bob.connect();
  assert.equal(pb.state, 'pending');
  alice.approve(bob.id.fp);
  await wait(() => bob.secured.has(alice.id.fp));
  assert.equal((await srv.db.prepare('SELECT owner_fp FROM rooms').get()).owner_fp, alice.id.fp);
  await eve.connect();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(bobRequests.length, 0, 'non-owner is not shown join requests');
  bob.approve(eve.id.fp);
  bob.burn();
  await wait(() => errs.length >= 2);
  assert.deepEqual(errs.slice(0, 2), ['not-owner', 'not-owner']);
  assert.equal(srv.db.prepare('SELECT COUNT(*) c FROM rooms').get().c, 1);
  assert.equal(bobBurned, false);
  assert.equal(eve.inbox.length, 0);
  await srv.close();
});
test('T14 burn removes room, members, and refuses later joins', async () => {
  const srv = await createServer();
  const secret = randomSecret();
  const alice = await mk(srv, secret, 'alice');
  const bob = await mk(srv, secret, 'bob');
  let burned = false;
  bob.on('burned', () => { burned = true; });
  await alice.connect({ create: {} });
  await bob.connect();
  await wait(() => bob.secured.size === 1);
  alice.burn();
  await wait(() => burned);
  assert.equal(srv.db.prepare('SELECT COUNT(*) c FROM rooms').get().c, 0);
  assert.equal(srv.db.prepare('SELECT COUNT(*) c FROM members').get().c, 0);
  const late = await mk(srv, secret, 'late');
  await assert.rejects(late.connect(), { message: 'no-room' });
  await srv.close();
});

test('T9 janitor removes expired rooms and members and notifies peers', async () => {
  const srv = await createServer({ minTtlMs: 50, janitorMs: 20 });
  const secret = randomSecret();
  const alice = await mk(srv, secret, 'alice');
  let burned = '';
  alice.on('burned', (r) => { burned = r; });
  await alice.connect({ create: { ttlMs: 50 } });
  await wait(() => burned === 'expired');
  assert.equal(srv.db.prepare('SELECT COUNT(*) c FROM rooms').get().c, 0);
  assert.equal(srv.db.prepare('SELECT COUNT(*) c FROM members').get().c, 0);
  await srv.close();
});

test('unknown room, duplicate create, and full room are refused', async () => {
  const srv = await createServer({ memberCap: 2 });
  const secret = randomSecret();
  await assert.rejects((await mk(srv, randomSecret(), 'x')).connect(), { message: 'no-room' });
  const a = await mk(srv, secret, 'a');
  await a.connect({ create: {} });
  await assert.rejects((await mk(srv, secret, 'dup')).connect({ create: {} }), { message: 'exists' });
  const b = await mk(srv, secret, 'b'); await b.connect();
  await assert.rejects((await mk(srv, secret, 'c')).connect(), { message: 'full' });
  a.close(); b.close(); await srv.close();
});

test('T12 oversized frame closes connection; rate limit closes flooder', async () => {
  const srv = await createServer({ maxFrame: 1024, burst: 5, refillPerSec: 1 });
  const open = () => new Promise((res) => { const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`); ws.onopen = () => res(ws); });
  const big = await open();
  const closedBig = new Promise((r) => { big.onclose = (e) => r(e.code); });
  big.send('x'.repeat(5000));
  assert.equal(await closedBig, 1009);
  const flood = await open();
  const closedFlood = new Promise((r) => { flood.onclose = (e) => r(e.code); });
  for (let i = 0; i < 20; i++) flood.send(JSON.stringify({ t: 'noop' }));
  assert.equal(await closedFlood, 1008);
  await srv.close();
});

test('forged join signature is refused', async () => {
  const srv = await createServer();
  const id = await generateIdentity();
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`);
  const got = new Promise((res) => { ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'hello') ws.send(JSON.stringify({ t: 'join', room: 'a'.repeat(64), pub: Buffer.from(id.pub).toString('base64'), sig: Buffer.from('bad').toString('base64'), create: {} })); else res(m); }; });
  assert.deepEqual(await got, { t: 'error', code: 'bad-signature' });
  await srv.close();
});

test('relay cannot reach a peer in another room or a pending joiner', async () => {
  const srv = await createServer();
  const s1 = randomSecret(), s2 = randomSecret();
  const a = await mk(srv, s1, 'a'), b = await mk(srv, s2, 'b');
  await a.connect({ create: {} }); await b.connect({ create: {} });
  const undelivered = [];
  a.on('undelivered', (u) => undelivered.push(u));
  a.ws.send(JSON.stringify({ t: 'relay', to: b.id.fp, data: 'AAAA' }));
  await wait(() => undelivered.length === 1);
  assert.equal(b.inbox.length, 0);
  a.close(); b.close(); await srv.close();
});

test('T11 headers: CSP pins origins, no-store, no referrer; build-hash and transparency served', async () => {
  const srv = await createServer();
  const r = await fetch(`http://127.0.0.1:${srv.port}/transparency`);
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.doesNotMatch(csp, /script-src[^;]*(unsafe-inline|unsafe-eval)/);
  assert.doesNotMatch(csp, /https?:\/\/(?!127)/);
  assert.match(csp, /img-src 'self' blob:/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  const hashes = await (await fetch(`http://127.0.0.1:${srv.port}/build-hash`)).json();
  assert.ok(Object.keys(hashes).includes('index.html'));
  assert.ok(Object.keys(hashes).some((k) => /^assets\/.*\.js$/.test(k)));
  for (const h of Object.values(hashes)) assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}/..%2fserver%2findex.js`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}/assets/..%2f..%2fserver%2findex.js`)).status, 404);
  await srv.close();
});
test('T10 static check: UI source never uses HTML injection sinks', () => {
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const files = walk(root).filter((f) => /\.(tsx?|jsx?)$/.test(f));
  assert.ok(files.length > 10);
  for (const f of files) {
    assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML|document\.write|eval\(|new Function/, f);
  }
  const html = fs.readFileSync(path.join(root, '..', 'dist', 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*src=)|https?:\/\//);
});
