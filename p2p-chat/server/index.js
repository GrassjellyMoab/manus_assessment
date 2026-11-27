import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { WebSocketServer } from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.join(here, '..', 'dist');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

function listFiles(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')]).sort();
}
const HOUR = 3600_000;
const subtle = crypto.webcrypto.subtle;

const isHex64 = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const isB64 = (s, max) => typeof s === 'string' && s.length <= max && /^[A-Za-z0-9+/]+=*$/.test(s);

async function verifyJoin(pubB64, sigB64, message) {
  try {
    const key = await subtle.importKey('spki', Buffer.from(pubB64, 'base64'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(sigB64, 'base64'), Buffer.from(message));
  } catch { return false; }
}

export function createServer({
  port = 0, host = '127.0.0.1', dbPath = ':memory:', janitorMs = 60_000, minTtlMs = HOUR,
  maxTtlMs = 7 * 24 * HOUR, memberCap = 8, maxFrame = 64 * 1024, burst = 40, refillPerSec = 15, tap = null,
} = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA secure_delete = ON;
    PRAGMA journal_mode = DELETE;
    CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, approval_required INTEGER NOT NULL, member_cap INTEGER NOT NULL, owner_fp TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS members (room_id TEXT NOT NULL, fp TEXT NOT NULL, pub BLOB NOT NULL, joined_at INTEGER NOT NULL, PRIMARY KEY (room_id, fp));
  `);
  if (!db.prepare('PRAGMA table_info(rooms)').all().some((c) => c.name === 'owner_fp')) db.exec("ALTER TABLE rooms ADD COLUMN owner_fp TEXT NOT NULL DEFAULT ''");
  const q = {
    room: db.prepare('SELECT * FROM rooms WHERE id = ?'),
    insRoom: db.prepare('INSERT INTO rooms (id, created_at, expires_at, approval_required, member_cap, owner_fp) VALUES (?,?,?,?,?,?)'),
    delRoom: db.prepare('DELETE FROM rooms WHERE id = ?'),
    members: db.prepare('SELECT fp, pub FROM members WHERE room_id = ?'),
    member: db.prepare('SELECT fp FROM members WHERE room_id = ? AND fp = ?'),
    insMember: db.prepare('INSERT OR IGNORE INTO members VALUES (?,?,?,?)'),
    delMembers: db.prepare('DELETE FROM members WHERE room_id = ?'),
    expired: db.prepare('SELECT id FROM rooms WHERE expires_at <= ?'),
  };

  const online = new Map();
  const pending = new Map();
  const sock = (m, id) => m.get(id) ?? m.set(id, new Map()).get(id);
  const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };

  const dropRoom = (id, notice) => {
    for (const m of [online, pending]) {
      for (const { ws } of (m.get(id) ?? new Map()).values()) { send(ws, notice); ws.close(1000); }
      m.delete(id);
    }
    q.delMembers.run(id);
    q.delRoom.run(id);
  };

  const peerList = (roomId, exceptFp) => {
    const on = online.get(roomId) ?? new Map();
    return q.members.all(roomId)
      .filter((m) => m.fp !== exceptFp && on.has(m.fp))
      .map((m) => ({ fp: m.fp, pub: Buffer.from(m.pub).toString('base64') }));
  };
  const broadcast = (roomId, exceptFp, obj) => {
    for (const [fp, { ws }] of online.get(roomId) ?? []) if (fp !== exceptFp) send(ws, obj);
  };

  function admit(ws, roomId, fp, pubB64, room) {
    const prev = sock(online, roomId).get(fp);
    if (prev && prev.ws !== ws) { prev.ws.ctx = null; prev.ws.close(1000); broadcast(roomId, fp, { t: 'peer-leave', fp }); }
    q.insMember.run(roomId, fp, Buffer.from(pubB64, 'base64'), Date.now());
    online.get(roomId).set(fp, { ws, pub: pubB64 });
    ws.ctx = { roomId, fp };
    send(ws, { t: 'joined', fp, expiresAt: room.expires_at, approval: !!room.approval_required, owner: room.owner_fp === fp, peers: peerList(roomId, fp) });
    if (room.owner_fp === fp) for (const [pfp, p] of pending.get(roomId) ?? []) send(ws, { t: 'join-request', fp: pfp, pub: p.pub });
    broadcast(roomId, fp, { t: 'peer-join', fp, pub: pubB64 });
  }

  async function onJoin(ws, m) {
    if (ws.ctx || ws.joining) return send(ws, { t: 'error', code: 'bad-state' });
    if (!isHex64(m.room) || !isB64(m.pub, 200) || !isB64(m.sig, 200)) return send(ws, { t: 'error', code: 'bad-request' });
    ws.joining = true;
    const ok = await verifyJoin(m.pub, m.sig, `p2pchat-join|${ws.nonce}|${m.room}`);
    ws.joining = false;
    if (!ok) return send(ws, { t: 'error', code: 'bad-signature' });
    const fp = crypto.createHash('sha256').update(Buffer.from(m.pub, 'base64')).digest('hex');
    let room = q.room.get(m.room);
    if (room && room.expires_at <= Date.now()) { dropRoom(m.room, { t: 'burned', reason: 'expired' }); room = undefined; }
    if (m.create) {
      if (room) return send(ws, { t: 'error', code: 'exists' });
      const ttl = Math.min(maxTtlMs, Math.max(minTtlMs, Number(m.create.ttlMs) || HOUR));
      const now = Date.now();
      q.insRoom.run(m.room, now, now + ttl, m.create.approval ? 1 : 0, memberCap, fp);
      room = q.room.get(m.room);
      return admit(ws, m.room, fp, m.pub, room);
    }
    if (!room) return send(ws, { t: 'error', code: 'no-room' });
    if (q.member.get(m.room, fp)) return admit(ws, m.room, fp, m.pub, room);
    if (q.members.all(m.room).length + sock(pending, m.room).size >= room.member_cap) return send(ws, { t: 'error', code: 'full' });
    if (!room.approval_required) return admit(ws, m.room, fp, m.pub, room);
    sock(pending, m.room).set(fp, { ws, pub: m.pub });
    ws.ctx = { roomId: m.room, fp, pending: true };
    send(ws, { t: 'pending' });
    { const o = online.get(m.room)?.get(room.owner_fp); if (o) send(o.ws, { t: 'join-request', fp, pub: m.pub }); }
  }

  function onMessage(ws, m) {
    const c = ws.ctx;
    if (!c || c.pending) return send(ws, { t: 'error', code: 'bad-state' });
    const { roomId, fp } = c;
    if (m.t === 'relay') {
      if (!isHex64(m.to) || typeof m.data !== 'string') return;
      const target = online.get(roomId)?.get(m.to);
      if (!target) return send(ws, { t: 'undelivered', to: m.to });
      send(target.ws, { t: 'msg', from: fp, data: m.data });
    } else if (m.t === 'approve' || m.t === 'deny' || m.t === 'burn') {
      if (q.room.get(roomId)?.owner_fp !== fp) return send(ws, { t: 'error', code: 'not-owner' });
      if (m.t === 'burn') return dropRoom(roomId, { t: 'burned', reason: 'burned' });
      const p = pending.get(roomId)?.get(m.fp);
      if (!p) return;
      pending.get(roomId).delete(m.fp);
      if (m.t === 'deny') { send(p.ws, { t: 'denied' }); p.ws.ctx = null; p.ws.close(1000); return; }
      admit(p.ws, roomId, m.fp, p.pub, q.room.get(roomId));
    }
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const hostHdr = req.headers.host ?? 'localhost';
    const headers = {
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' ws://${hostHdr} wss://${hostHdr}; img-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    };
    const reply = (code, type, body) => { res.writeHead(code, { ...headers, 'Content-Type': type }); res.end(body); };
    if (url.pathname === '/build-hash') {
      const files = Object.fromEntries(listFiles(CLIENT_DIR).map((f) =>
        [f, crypto.createHash('sha256').update(fs.readFileSync(path.join(CLIENT_DIR, f))).digest('hex')]));
      return reply(200, 'application/json', JSON.stringify(files, null, 2));
    }
    if (url.pathname === '/transparency') return reply(200, MIME['.html'], fs.readFileSync(path.join(here, 'transparency.html')));
    let rel;
    try { rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); } catch { return reply(400, 'text/plain', 'bad request'); }
    const file = path.resolve(CLIENT_DIR, `.${rel}`);
    const ok = file.startsWith(CLIENT_DIR + path.sep) && MIME[path.extname(file)] && fs.existsSync(file) && fs.statSync(file).isFile();
    if (!ok) return reply(404, 'text/plain', 'not found');
    reply(200, MIME[path.extname(file)], fs.readFileSync(file));
  });

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: maxFrame });
  wss.on('connection', (ws) => {
    ws.nonce = crypto.randomBytes(16).toString('hex');
    ws.ctx = null;
    let tokens = burst, last = Date.now();
    send(ws, { t: 'hello', nonce: ws.nonce });
    ws.on('error', () => {});
    ws.on('message', (raw) => {
      const now = Date.now();
      tokens = Math.min(burst, tokens + ((now - last) / 1000) * refillPerSec);
      last = now;
      if (--tokens < 0) return ws.close(1008, 'rate');
      const text = raw.toString();
      tap?.(text);
      let m;
      try { m = JSON.parse(text); } catch { return ws.close(1003); }
      if (m?.t === 'join') onJoin(ws, m).catch(() => ws.close(1011));
      else if (m && typeof m.t === 'string') onMessage(ws, m);
    });
    ws.on('close', () => {
      const c = ws.ctx;
      if (!c) return;
      if (c.pending) return void pending.get(c.roomId)?.delete(c.fp);
      if (online.get(c.roomId)?.get(c.fp)?.ws === ws) {
        online.get(c.roomId).delete(c.fp);
        broadcast(c.roomId, c.fp, { t: 'peer-leave', fp: c.fp });
      }
    });
  });

  const sweep = () => { for (const { id } of q.expired.all(Date.now())) dropRoom(id, { t: 'burned', reason: 'expired' }); };
  const timer = setInterval(sweep, janitorMs);
  timer.unref();

  return new Promise((resolve) => server.listen(port, host, () => resolve({
    port: server.address().port,
    db,
    sweep,
    close: () => new Promise((r) => {
      clearInterval(timer);
      for (const c of wss.clients) c.terminate();
      server.close(() => { db.close(); r(); });
    }),
  })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await createServer({ port: Number(process.env.PORT) || 8080, dbPath: process.env.DB || 'chat.sqlite' });
  console.log(`p2p-chat listening on http://127.0.0.1:${s.port}`);
}
