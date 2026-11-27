import {
  Session, b64e, b64d, roomIdFromSecret, signData, safetyCode, isHello, encodeText, decodeText, CryptoError,
} from './crypto.js';

const MAX_BUFFERED = 20;
const MAX_AVATAR_B64 = 24000;

export function sanitizeAvatar(a) {
  if (!a || typeof a !== 'object') return null;
  if (a.kind === 'icon' && /^[a-z0-9-]{1,24}$/.test(a.id) && /^[a-z0-9-]{1,24}$/.test(a.color)) return { kind: 'icon', id: a.id, color: a.color };
  if (a.kind === 'image' && typeof a.data === 'string' && a.data.length <= MAX_AVATAR_B64 && /^[A-Za-z0-9+/]+=*$/.test(a.data)) return { kind: 'image', data: a.data };
  return null;
}

export class ChatClient {
  constructor({ url, identity, secret, name = 'anon', avatar = null, relayOnly = false, iceServers = [], WebSocketImpl, RTCImpl }) {
    this.url = url;
    this.id = identity;
    this.secret = secret;
    this.name = name;
    this.avatar = sanitizeAvatar(avatar);
    this.relayOnly = relayOnly;
    this.iceServers = iceServers;
    this.WS = WebSocketImpl ?? globalThis.WebSocket;
    this.RTC = relayOnly ? null : (RTCImpl ?? globalThis.RTCPeerConnection ?? null);
    this.peers = new Map();
    this.handlers = {};
    this.roomId = null;
  }

  on(event, fn) { (this.handlers[event] ??= []).push(fn); return this; }
  #emit(event, data) { for (const fn of this.handlers[event] ?? []) fn(data); }

  async connect({ create = null } = {}) {
    this.roomId = await roomIdFromSecret(this.secret);
    return new Promise((resolve, reject) => {
      let settled = false;
      const settle = (fn, v) => { if (!settled) { settled = true; fn(v); } };
      const ws = (this.ws = new this.WS(this.url));
      ws.onerror = () => settle(reject, new Error('connection-failed'));
      ws.onclose = () => { settle(reject, new Error('closed')); this.#emit('closed'); };
      ws.onmessage = (ev) => this.#onFrame(JSON.parse(ev.data), { create, settle, resolve, reject });
    });
  }

  #wsSend(obj) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); }

  async #onFrame(m, ctx) {
    switch (m.t) {
      case 'hello': {
        const sig = await signData(this.id, encodeText(`p2pchat-join|${m.nonce}|${this.roomId}`));
        this.#wsSend({ t: 'join', room: this.roomId, pub: b64e(this.id.pub), sig: b64e(sig), create: ctx.create });
        break;
      }
      case 'joined':
        this.expiresAt = m.expiresAt;
        ctx.settle(ctx.resolve, { state: 'joined', expiresAt: m.expiresAt, approval: m.approval, owner: m.owner });
        this.#emit('joined', m);
        for (const p of m.peers) this.#addPeer(p.fp, p.pub);
        break;
      case 'pending': ctx.settle(ctx.resolve, { state: 'pending' }); this.#emit('pending'); break;
      case 'error': ctx.settle(ctx.reject, new Error(m.code)); this.#emit('error', m.code); break;
      case 'denied': this.#emit('denied'); break;
      case 'burned': this.#wipe(); this.#emit('burned', m.reason); break;
      case 'join-request': this.#emit('join-request', { fp: m.fp }); break;
      case 'peer-join': this.#addPeer(m.fp, m.pub); break;
      case 'peer-leave': this.#dropPeer(m.fp); this.#emit('peer-leave', { fp: m.fp }); break;
      case 'undelivered': this.#emit('undelivered', { fp: m.to }); break;
      case 'msg': this.#enqueue(m.from, () => this.#onEnvelope(m.from, b64d(m.data))); break;
    }
  }

  approve(fp) { this.#wsSend({ t: 'approve', fp }); }
  deny(fp) { this.#wsSend({ t: 'deny', fp }); }
  burn() { this.#wsSend({ t: 'burn' }); }
  close() { this.#wipe(); this.ws?.close(); }

  #wipe() { for (const fp of [...this.peers.keys()]) this.#dropPeer(fp); }

  #newSession(fp, pub) {
    return new Session({ identity: this.id, roomId: this.roomId, secret: this.secret, peerFp: fp, peerPub: pub });
  }

  #addPeer(fp, pubB64) {
    this.#dropPeer(fp);
    const pub = b64d(pubB64);
    const peer = { fp, pub, session: this.#newSession(fp, pub), chain: Promise.resolve(), buffered: [], secure: false, link: 'relay', pc: null, dc: null };
    this.peers.set(fp, peer);
    this.#emit('peer-join', { fp });
    this.#enqueue(fp, async () => this.#sendEnvelope(peer, await peer.session.hello(0)));
  }

  #dropPeer(fp) {
    const p = this.peers.get(fp);
    if (!p) return;
    try { p.dc?.close(); p.pc?.close(); } catch { /* already closed */ }
    this.peers.delete(fp);
  }

  #enqueue(fp, task) {
    const p = this.peers.get(fp);
    if (!p) return;
    p.chain = p.chain.then(task).catch((e) => this.#emit('warn', { fp, code: e.code ?? 'internal', message: e.message }));
  }

  #sendEnvelope(peer, bytes) {
    if (peer.dc?.readyState === 'open') { peer.dc.send(bytes); return 'direct'; }
    this.#wsSend({ t: 'relay', to: peer.fp, data: b64e(bytes) });
    return 'relay';
  }

  async #onEnvelope(fp, bytes) {
    const peer = this.peers.get(fp);
    if (!peer) return;
    if (isHello(bytes)) {
      let r;
      try { r = await peer.session.receiveHello(bytes); } catch (e) {
        if (e instanceof CryptoError && e.code === 'peer-restarted') {
          peer.session = this.#newSession(fp, peer.pub);
          peer.secure = false;
          this.#sendEnvelope(peer, await peer.session.hello(0));
          r = await peer.session.receiveHello(bytes);
        } else throw e;
      }
      if (r.needReply) this.#sendEnvelope(peer, await peer.session.hello(r.epoch));
      if (r.derived) await this.#onSecure(peer);
      return;
    }
    let plain;
    try { plain = await peer.session.decrypt(bytes); } catch (e) {
      if (e.code === 'no-key' && peer.buffered.length < MAX_BUFFERED) { peer.buffered.push(bytes); return; }
      throw e;
    }
    this.#onPlain(peer, JSON.parse(decodeText(plain)));
  }

  async #onSecure(peer) {
    if (!peer.secure) {
      peer.secure = true;
      const code = await safetyCode(this.id.fp, peer.fp, this.roomId);
      this.#emit('peer-secure', { fp: peer.fp, code });
      await this.#sendJson(peer, { kind: 'intro', name: this.name, avatar: this.avatar });
      this.#maybeUpgrade(peer);
    }
    const again = peer.buffered.splice(0);
    for (const b of again) await this.#onEnvelope(peer.fp, b);
  }

  #onPlain(peer, msg) {
    if (msg.kind === 'intro') { peer.name = String(msg.name).slice(0, 40); this.#emit('peer-profile', { fp: peer.fp, name: peer.name, avatar: sanitizeAvatar(msg.avatar) }); }
    else if (msg.kind === 'chat') this.#emit('message', { from: peer.fp, name: peer.name ?? 'unknown', text: String(msg.text), ts: msg.ts, ttl: msg.ttl ?? 0 });
    else if (msg.kind === 'rtc') this.#onRtc(peer, msg).catch((e) => this.#emit('warn', { fp: peer.fp, code: 'rtc', message: e.message }));
  }

  async #sendJson(peer, obj) {
    const bytes = await peer.session.encrypt(encodeText(JSON.stringify(obj)));
    const via = this.#sendEnvelope(peer, bytes);
    if (peer.session.needsRekey()) this.#sendEnvelope(peer, await peer.session.hello(peer.session.sendEpoch + 1));
    return via;
  }

  async send(text, ttl = 0) {
    const targets = [...this.peers.values()].filter((p) => p.secure);
    const msg = { kind: 'chat', text, ts: Date.now(), ttl, name: this.name };
    const results = [];
    for (const p of targets) {
      await new Promise((resolve) => {
        p.chain = p.chain.then(async () => { results.push({ fp: p.fp, via: await this.#sendJson(p, msg) }); })
          .catch((e) => this.#emit('warn', { fp: p.fp, code: e.code ?? 'internal', message: e.message }))
          .finally(resolve);
      });
    }
    return results;
  }

  #maybeUpgrade(peer) {
    if (!this.RTC || this.id.fp > peer.fp) return;
    const pc = this.#makePc(peer);
    const dc = pc.createDataChannel('chat');
    dc.binaryType = 'arraybuffer';
    this.#wireDc(peer, dc);
    pc.createOffer().then((o) => pc.setLocalDescription(o))
      .then(() => this.#sendJson(peer, { kind: 'rtc', sdp: pc.localDescription.toJSON() }))
      .catch(() => {});
  }

  #makePc(peer) {
    const pc = new this.RTC({ iceServers: this.iceServers });
    peer.pc = pc;
    pc.onicecandidate = (e) => { if (e.candidate) this.#enqueue(peer.fp, () => this.#sendJson(peer, { kind: 'rtc', ice: e.candidate.toJSON() })); };
    pc.ondatachannel = (e) => { e.channel.binaryType = 'arraybuffer'; this.#wireDc(peer, e.channel); };
    return pc;
  }

  #wireDc(peer, dc) {
    dc.onopen = () => { peer.dc = dc; peer.link = 'direct'; this.#emit('link', { fp: peer.fp, link: 'direct' }); };
    dc.onclose = () => { if (peer.dc === dc) { peer.dc = null; peer.link = 'relay'; this.#emit('link', { fp: peer.fp, link: 'relay' }); } };
    dc.onmessage = (e) => this.#enqueue(peer.fp, () => this.#onEnvelope(peer.fp, new Uint8Array(e.data)));
  }

  async #onRtc(peer, msg) {
    if (!this.RTC) return;
    const pc = peer.pc ?? this.#makePc(peer);
    if (msg.sdp) {
      await pc.setRemoteDescription(msg.sdp);
      if (msg.sdp.type === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer());
        await this.#sendJson(peer, { kind: 'rtc', sdp: pc.localDescription.toJSON() });
      }
    } else if (msg.ice) await pc.addIceCandidate(msg.ice);
  }
}
