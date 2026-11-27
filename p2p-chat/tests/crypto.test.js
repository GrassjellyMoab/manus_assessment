import test from 'node:test';
import assert from 'node:assert/strict';
import {
  Session, generateIdentity, randomSecret, roomIdFromSecret, pad, MAX_PLAIN, encodeText, decodeText, REKEY_AFTER_MESSAGES,
} from '../src/lib/crypto.js';

async function pair(secretA = randomSecret(), secretB = secretA) {
  const [a, b] = await Promise.all([generateIdentity(), generateIdentity()]);
  const roomId = await roomIdFromSecret(secretA);
  const sa = new Session({ identity: a, roomId, secret: secretA, peerFp: b.fp, peerPub: b.pub });
  const sb = new Session({ identity: b, roomId, secret: secretB, peerFp: a.fp, peerPub: a.pub });
  const ha = await sa.hello(0);
  const hb = await sb.hello(0);
  await sa.receiveHello(hb);
  await sb.receiveHello(ha);
  return { a, b, sa, sb, roomId };
}

test('T3 roundtrip both directions', async () => {
  const { sa, sb } = await pair();
  assert.equal(decodeText(await sb.decrypt(await sa.encrypt(encodeText('hi b')))), 'hi b');
  assert.equal(decodeText(await sa.decrypt(await sb.encrypt(encodeText('hi a')))), 'hi a');
});

test('T3 handshake works when only one side initiates', async () => {
  const secret = randomSecret();
  const [a, b] = await Promise.all([generateIdentity(), generateIdentity()]);
  const roomId = await roomIdFromSecret(secret);
  const sa = new Session({ identity: a, roomId, secret, peerFp: b.fp, peerPub: b.pub });
  const sb = new Session({ identity: b, roomId, secret, peerFp: a.fp, peerPub: a.pub });
  const r = await sb.receiveHello(await sa.hello(0));
  assert.equal(r.needReply, true);
  await sa.receiveHello(await sb.hello(0));
  assert.equal(decodeText(await sb.decrypt(await sa.encrypt(encodeText('x')))), 'x');
});

test('T4 tampered ciphertext is rejected', async () => {
  const { sa, sb } = await pair();
  const env = await sa.encrypt(encodeText('secret'));
  env[env.length - 1] ^= 1;
  await assert.rejects(sb.decrypt(env), { code: 'auth-failed' });
});

test('T4 envelope addressed to another recipient is rejected', async () => {
  const { sa, sb, a, roomId } = await pair();
  const env = await sa.encrypt(encodeText('for b'));
  const c = await generateIdentity();
  const other = new Session({ identity: c, roomId, secret: sb.secret, peerFp: a.fp, peerPub: a.pub });
  await assert.rejects(other.decrypt(env), { code: 'no-key' });
});

test('T5 replay is rejected, reorder is accepted once', async () => {
  const { sa, sb } = await pair();
  const e1 = await sa.encrypt(encodeText('1'));
  const e2 = await sa.encrypt(encodeText('2'));
  assert.equal(decodeText(await sb.decrypt(e2)), '2');
  assert.equal(decodeText(await sb.decrypt(e1)), '1');
  await assert.rejects(sb.decrypt(e1), { code: 'replay' });
});

test('T6 peer without the room secret cannot read messages', async () => {
  const { sa, sb } = await pair(randomSecret(), randomSecret());
  const env = await sa.encrypt(encodeText('hello'));
  await assert.rejects(sb.decrypt(env), { code: 'auth-failed' });
});

test('T6 identity key swapped by the server is rejected', async () => {
  const secret = randomSecret();
  const [a, b, evil] = await Promise.all([generateIdentity(), generateIdentity(), generateIdentity()]);
  const roomId = await roomIdFromSecret(secret);
  const sa = new Session({ identity: a, roomId, secret, peerFp: b.fp, peerPub: b.pub });
  const mallory = new Session({ identity: evil, roomId, secret, peerFp: a.fp, peerPub: a.pub });
  await assert.rejects(sa.receiveHello(await mallory.hello(0)), { code: 'identity-mismatch' });
});

test('T8 rekey drops old keys and old traffic cannot be replayed into new epochs', async () => {
  const { sa, sb } = await pair();
  const old = await sa.encrypt(encodeText('epoch0'));
  await sb.decrypt(old);
  for (let i = 0; i < REKEY_AFTER_MESSAGES; i++) await sa.decrypt(await sb.encrypt(encodeText('x')));
  assert.equal(sb.needsRekey(), true);
  const h1 = await sb.hello(1);
  const r = await sa.receiveHello(h1);
  assert.equal(r.needReply, true);
  await sb.receiveHello(await sa.hello(1));
  const e = await sb.encrypt(encodeText('after rekey'));
  assert.equal(e.length > 0 && sb.sendEpoch, 1);
  assert.equal(decodeText(await sa.decrypt(e)), 'after rekey');
  const h2 = await sb.hello(2);
  await sa.receiveHello(h2);
  await sb.receiveHello(await sa.hello(2));
  assert.equal(sb.eps.has(0), false, 'epoch 0 keys deleted');
  await assert.rejects(sa.decrypt(old), { code: 'no-key' });
});

test('T13 messages in one bucket produce equal envelope sizes', async () => {
  const { sa } = await pair();
  const sizes = new Set();
  for (const n of [1, 10, 100, 200]) sizes.add((await sa.encrypt(encodeText('x'.repeat(n)))).length);
  assert.equal(sizes.size, 1);
  assert.notEqual((await sa.encrypt(encodeText('x'.repeat(500)))).length, [...sizes][0]);
});

test('oversized plaintext is refused', () => {
  assert.throws(() => pad(new Uint8Array(MAX_PLAIN + 1)), { code: 'too-large' });
});

test('unicode, RTL, zero-width and 10k-char text roundtrip', async () => {
  const { sa, sb } = await pair();
  for (const s of ['مرحبا بالعالم', 'a\u200Bb\u202Ec', '😀'.repeat(50), 'z'.repeat(10000), '<script>alert(1)</script>']) {
    assert.equal(decodeText(await sb.decrypt(await sa.encrypt(encodeText(s)))), s);
  }
});

test('garbage and truncated envelopes are rejected without crashing', async () => {
  const { sb } = await pair();
  await assert.rejects(sb.decrypt(new Uint8Array([1, 0, 0])), { code: 'bad-envelope' });
  await assert.rejects(sb.receiveHello(new Uint8Array([0, 123])), { code: 'bad-hello' });
});
