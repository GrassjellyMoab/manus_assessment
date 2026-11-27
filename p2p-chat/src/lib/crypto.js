const subtle = globalThis.crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();

export const BUCKETS = [256, 1024, 4096, 16384];
export const MAX_PLAIN = BUCKETS[BUCKETS.length - 1] - 4;
export const REKEY_AFTER_MESSAGES = 100;
export const REKEY_AFTER_MS = 10 * 60 * 1000;
const MAX_SEEN = 4096;

export const b64e = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};
export const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const b64urlE = (u8) => b64e(u8).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const b64urlD = (s) => b64d(s.replaceAll('-', '+').replaceAll('_', '/'));
export const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');

export const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
const u64 = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n)); return b; };

const sha256 = async (d) => new Uint8Array(await subtle.digest('SHA-256', d));
export const randomSecret = () => globalThis.crypto.getRandomValues(new Uint8Array(32));

export const roomIdFromSecret = async (secret) => hex(await sha256(concat(te.encode('p2pchat/room-id/v1'), secret)));
export const fingerprint = async (pubSpki) => hex(await sha256(pubSpki));

const ECDSA = { name: 'ECDSA', hash: 'SHA-256' };

export async function identityFromKeys(privateKey, publicKey) {
  const pub = new Uint8Array(await subtle.exportKey('spki', publicKey));
  return { privateKey, publicKey, pub, fp: await fingerprint(pub) };
}

export async function generateIdentity() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  return identityFromKeys(kp.privateKey, kp.publicKey);
}

export const signData = async (identity, data) => new Uint8Array(await subtle.sign(ECDSA, identity.privateKey, data));

export async function verifyData(pubSpki, sig, data) {
  const key = await subtle.importKey('spki', pubSpki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return subtle.verify(ECDSA, key, sig, data);
}

export async function safetyCode(fpA, fpB, roomId) {
  const [lo, hi] = [fpA, fpB].sort();
  const h = await sha256(te.encode(`p2pchat/sas/v1|${roomId}|${lo}|${hi}`));
  const dv = new DataView(h.buffer);
  return Array.from({ length: 5 }, (_, i) => String(dv.getUint32(i * 4) % 100000).padStart(5, '0')).join(' ');
}

export function pad(data) {
  if (data.length > MAX_PLAIN) throw new CryptoError('too-large');
  const size = BUCKETS.find((b) => b >= data.length + 4);
  const out = new Uint8Array(size);
  out.set(u32(data.length), 0);
  out.set(data, 4);
  return out;
}

export function unpad(framed) {
  const len = new DataView(framed.buffer, framed.byteOffset, framed.byteLength).getUint32(0);
  if (len > framed.length - 4) throw new CryptoError('bad-frame');
  return framed.slice(4, 4 + len);
}

export class CryptoError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const TYPE_HELLO = 0;
const TYPE_DATA = 1;
const HEADER = 13;

export class Session {
  constructor({ identity, roomId, secret, peerFp, peerPub }) {
    this.id = identity;
    this.roomId = roomId;
    this.secret = secret;
    this.peerFp = peerFp;
    this.peerPub = peerPub;
    this.eps = new Map();
    this.sendEpoch = -1;
    this.epochStartedAt = 0;
  }

  get ready() { return this.sendEpoch >= 0; }

  needsRekey() {
    if (!this.ready || this.eps.has(this.sendEpoch + 1)) return false;
    const e = this.eps.get(this.sendEpoch);
    return e.sendSeq >= REKEY_AFTER_MESSAGES || Date.now() - this.epochStartedAt > REKEY_AFTER_MS;
  }

  #ep(n) {
    if (!this.eps.has(n)) this.eps.set(n, { sendSeq: 0, seen: new Set() });
    return this.eps.get(n);
  }

  #helloBody(epoch, eph) {
    return concat(te.encode(`p2pchat/hello/v1|${this.roomId}|${epoch}|${this.id.fp}|`), eph);
  }

  async hello(epoch) {
    const e = this.#ep(epoch);
    if (e.helloBytes) return e.helloBytes;
    const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const eph = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
    const sig = await signData(this.id, this.#helloBody(epoch, eph));
    const json = JSON.stringify({ epoch, eph: b64e(eph), id: b64e(this.id.pub), sig: b64e(sig) });
    e.mine = { privateKey: kp.privateKey, pubRaw: eph };
    e.helloBytes = concat(new Uint8Array([TYPE_HELLO]), te.encode(json));
    await this.#derive(epoch);
    return e.helloBytes;
  }

  async receiveHello(bytes) {
    let m;
    try { m = JSON.parse(td.decode(bytes.subarray(1))); } catch { throw new CryptoError('bad-hello'); }
    const { epoch } = m;
    if (!Number.isInteger(epoch) || epoch < 0 || epoch > this.sendEpoch + 2) throw new CryptoError('bad-epoch');
    const id = b64d(m.id), eph = b64d(m.eph), sig = b64d(m.sig);
    if ((await fingerprint(id)) !== this.peerFp) throw new CryptoError('identity-mismatch');
    if (this.peerPub && b64e(this.peerPub) !== m.id) throw new CryptoError('identity-mismatch');
    const body = concat(te.encode(`p2pchat/hello/v1|${this.roomId}|${epoch}|${this.peerFp}|`), eph);
    if (!(await verifyData(id, sig, body))) throw new CryptoError('bad-signature');
    const e = this.#ep(epoch);
    if (e.theirs) {
      if (b64e(e.theirs) === m.eph) return { needReply: false, derived: false, duplicate: true };
      throw new CryptoError(epoch === 0 ? 'peer-restarted' : 'bad-epoch');
    }
    e.theirs = eph;
    const needReply = !e.mine;
    const derived = await this.#derive(epoch);
    return { needReply, derived, epoch };
  }

  async #derive(epoch) {
    const e = this.eps.get(epoch);
    if (!e || !e.mine?.privateKey || !e.theirs || e.sendKey) return false;
    const theirKey = await subtle.importKey('raw', e.theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await subtle.deriveBits({ name: 'ECDH', public: theirKey }, e.mine.privateKey, 256);
    const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
    const low = this.id.fp < this.peerFp;
    const [lowFp, highFp] = low ? [this.id.fp, this.peerFp] : [this.peerFp, this.id.fp];
    const [lowEph, highEph] = low ? [e.mine.pubRaw, e.theirs] : [e.theirs, e.mine.pubRaw];
    const info = concat(te.encode(`p2pchat/keys/v1|${this.roomId}|${lowFp}|${highFp}|`), u32(epoch), lowEph, highEph);
    const bits = new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: this.secret, info }, ikm, 512));
    const aes = (b) => subtle.importKey('raw', b, 'AES-GCM', false, ['encrypt', 'decrypt']);
    const [kLowHigh, kHighLow] = await Promise.all([aes(bits.slice(0, 32)), aes(bits.slice(32))]);
    e.sendKey = low ? kLowHigh : kHighLow;
    e.recvKey = low ? kHighLow : kLowHigh;
    e.mine.privateKey = null;
    if (epoch > this.sendEpoch) {
      this.sendEpoch = epoch;
      this.epochStartedAt = Date.now();
    }
    for (const n of [...this.eps.keys()]) if (n < this.sendEpoch - 1) this.eps.delete(n);
    return true;
  }

  #aad(sender, receiver, epoch, seq) {
    return concat(te.encode(`p2pchat/aad/v1|${this.roomId}|${sender}|${receiver}|`), u32(epoch), u64(seq));
  }

  async encrypt(plain) {
    if (!this.ready) throw new CryptoError('not-ready');
    const epoch = this.sendEpoch;
    const e = this.eps.get(epoch);
    const seq = e.sendSeq++;
    const iv = concat(new Uint8Array(4), u64(seq));
    const ct = new Uint8Array(await subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: this.#aad(this.id.fp, this.peerFp, epoch, seq) },
      e.sendKey, pad(plain)));
    return concat(new Uint8Array([TYPE_DATA]), u32(epoch), u64(seq), ct);
  }

  async decrypt(bytes) {
    if (bytes[0] !== TYPE_DATA || bytes.length < HEADER + 16) throw new CryptoError('bad-envelope');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const epoch = dv.getUint32(1);
    const seq = Number(dv.getBigUint64(5));
    const e = this.eps.get(epoch);
    if (!e?.recvKey) throw new CryptoError('no-key');
    if (e.seen.has(seq)) throw new CryptoError('replay');
    const iv = concat(new Uint8Array(4), u64(seq));
    let framed;
    try {
      framed = new Uint8Array(await subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: this.#aad(this.peerFp, this.id.fp, epoch, seq) },
        e.recvKey, bytes.subarray(HEADER)));
    } catch { throw new CryptoError('auth-failed'); }
    e.seen.add(seq);
    if (e.seen.size > MAX_SEEN) e.seen.delete(e.seen.values().next().value);
    return unpad(framed);
  }
}

export const isHello = (bytes) => bytes[0] === TYPE_HELLO;
export const encodeText = (s) => te.encode(s);
export const decodeText = (b) => td.decode(b);
