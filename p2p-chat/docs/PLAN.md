# P2P Encrypted Chat Room: Design Plan (v0, awaiting answers to open questions)

**Goal.** Let people join a room and exchange messages that no server, network observer or later server breach can read. State plainly what the design does not protect.

**Status.** Plan only. No code is written until the open questions in section 9 are answered.

## 1. Threat model

| Actor | Can do | Design response |
|---|---|---|
| Passive network observer | Sees TLS endpoints, packet sizes and timing | TLS for signaling. Payload is end-to-end encrypted on top of TLS. Messages are padded to size buckets. |
| Our server (honest but curious, or breached) | Sees IPs, room IDs, who connects when, and ciphertext sizes | Stores only ciphertext and public keys. Never receives room secrets, private keys or plaintext. Minimal logging. Short TTLs. |
| Our server (actively malicious) | Swaps public keys in signaling (MITM). Serves modified JavaScript | Key swap: room secret travels in the URL fragment, and peers verify a safety code out of band. Malicious JS is a **boundary we cannot close in a browser**. Mitigation is a published bundle hash plus a no-build, no-third-party-script client. See section 4. |
| Malicious room member | Leaks, screenshots, forwards, or sends hostile content | Cannot be prevented. Mitigate XSS, link previews and file auto-open. Disclose the limit. |
| Sender device compromise | Reads plaintext before encryption | Out of scope. Reduce residue: no plaintext at rest by default, non-extractable keys. |
| Receiver device compromise | Reads plaintext after decryption | Same as above. Optional disappearing messages shorten the exposure window. |
| Attacker who steals a room link | Joins the room | Link is a bearer secret. Mitigated by join approval by existing members, single-use invites, and expiry. |

Out of scope: traffic analysis by a global adversary, endpoint malware, coercion, anonymity from the server (it sees IPs).

## 2. Architecture

```
Browser A (Web Crypto, IndexedDB)            Browser B
   |  WebRTC data channel (DTLS) <== P2P ==>   |
   |  inner E2E layer: AES-256-GCM, keys from ECDH + HKDF
   |                                            |
   +--- WSS --->  Node server  <--- WSS --------+
                  - signaling (SDP/ICE, itself encrypted to the peer)
                  - ciphertext relay fallback
                  - sqlite: rooms, public keys, queued ciphertext (TTL)
```

**Stack.** Node 22, `ws`, built-in `node:sqlite`, plain ES modules in the browser with no framework and no CDN. Fewer dependencies means a smaller supply-chain and audit surface.

**Two transports, one crypto layer.** Messages are always encrypted by the inner layer first. The transport is chosen second.
1. WebRTC data channel when ICE succeeds.
2. Server relay of the same ciphertext envelopes when it does not, or when the user picks "hide my IP from peers".

Because the inner layer is identical, the relay is never trusted with content. A test asserts this.

## 3. Cryptography (all via Web Crypto, no hand-rolled primitives)

- **Identity.** Per-device ECDSA P-256 key pair. (Updated in UI phase) The private key is kept in memory only and is lost on reload. Public key fingerprint is the identity. No accounts. A display name is a local label sent only inside encrypted messages.
- **Room secret.** 256 random bits created by the room creator. It lives in the URL fragment (`#`), which browsers do not send to servers. The server only sees `roomId = SHA-256("room-id" || secret)`, so it cannot derive the secret.
- **Session handshake per peer pair.** Ephemeral ECDH P-256 on both sides, each ephemeral key signed by the identity key. Session key = HKDF-SHA-256(ECDH shared secret, room secret, transcript hash). Mixing in the room secret means a server that substitutes keys still fails the key check. Fresh ephemeral keys per connection give forward secrecy against later key theft.
- **Messages.** AES-256-GCM, a counter-based nonce per direction, and associated data of roomId, sender fingerprint and sequence number. Replay, reorder and duplicate messages are rejected by sequence check.
- **Rekey.** Every 100 messages or 10 minutes, a new ephemeral ECDH. Old keys are dropped from memory. This is a simple ratchet, not full Double Ratchet. We state that.
- **Safety code.** A short numeric/emoji code from both identity fingerprints plus the transcript. Users compare it out of band. Verified peers get a mark. A changed fingerprint for a known peer blocks sending until the user accepts it.
- **Groups.** Pairwise sessions, with the sender encrypting once per recipient. Cap of 8 members. This avoids sender-key complexity and gives per-pair forward secrecy.

## 4. How data could leak, stage by stage

**Sender side.** Plaintext lives only in the compose box and in memory. No drafts to localStorage. Autocomplete and spellcheck are off on the input. Keys are non-extractable. No analytics, no third-party scripts. A strict CSP (`default-src 'self'`, no inline script, `connect-src` pinned). Optional local history is off by default. If enabled, it is AES-GCM encrypted under a passphrase-derived key (PBKDF2/Argon-class cost).

**In transit.** Inner AES-GCM inside DTLS inside TLS. Messages padded to 256 B / 1 KB / 4 KB buckets. WebRTC exposes IPs to the peer, so a "relay only" mode skips the direct path. Fixed-interval dummy traffic is out of scope for v0.

**Intermediate services.** The server schema holds no plaintext column. Queued offline messages are ciphertext deleted on ack or after TTL (default 24 h). Rooms expire. Access logs record no IPs, bodies or URLs. Rate limits use in-memory counters, not stored IPs. A CI test dumps the whole sqlite file after a chat and greps for the plaintext and the room secret. The server also exposes `/transparency`, a plain list of everything it can see and store.

**Receiver side.** All message rendering uses `textContent`. No Markdown HTML, no link previews, no auto-loaded images. Links open with `rel=noopener noreferrer` after a confirmation. Notifications show "New message" and never the body. Disappearing messages (per-room timer, default off) delete from memory on both sides. We cannot stop screenshots or copy-paste by a recipient, and the UI says so.

**The honest boundary.** The server delivers the JavaScript that does the encryption. A malicious server could ship altered code. Prototype mitigation: a `/build-hash` page and a README recipe to verify served file hashes against a hash you computed from the source, plus the option to run the client from a local file. Real mitigation needs a signed extension or native app, which is out of scope.

## 5. Product flow

1. **Create room.** Click "New room". Browser generates the secret and identity. It shows the invite link `https://host/#/r/<secret>`, a TTL choice (1 h / 24 h / 7 d) and an optional "approval required" toggle.
2. **Join.** Open the link. Browser derives roomId, connects over WSS, announces its public key. If approval is on, an existing member sees "Fingerprint X wants to join, accept?".
3. **Handshake.** Peers exchange signed ephemeral keys via signaling. The UI shows "Connecting securely", then "Direct" or "Via relay".
4. **Verify.** Each peer card shows a safety code and a "Mark verified" action. Unverified peers show a visible caution state.
5. **Chat.** Send, receive, delivery status, optional disappearing timer.
6. **Leave or end.** "Burn room" asks the server to delete the room and queued data, and wipes local keys and state for it.

## 6. Data model (sqlite, server only)

```
rooms(id TEXT PK, created_at INT, expires_at INT, approval_required INT, member_cap INT)
members(room_id, fingerprint, pubkey BLOB, joined_at INT, PK(room_id, fingerprint))
queue(id INTEGER PK, room_id, to_fingerprint, envelope BLOB, size_bucket INT, expires_at INT)
```
No username, no IP, no plaintext. A janitor deletes expired rows every minute and runs `PRAGMA secure_delete=ON`. The client stores nothing in sqlite.

## 7. Edge cases

Duplicate or replayed envelope. Out-of-order delivery. Peer drops mid-handshake. Both peers send ephemeral keys at once (tie-break by fingerprint order). Server restarts while a room is live. Tab closed with unsent text. Clock skew affecting TTL and disappearing timers. Room full. Expired room reopened via a stale link. Same identity in two tabs. Peer fingerprint changes. Oversized message or file. Huge burst (rate limit). Malformed or truncated ciphertext. GCM tag failure. Nonce counter exhaustion triggers a forced rekey. Unicode edge text (RTL, zero-width, 10k-character strings). HTML or script in message bodies. Relay fallback when WebRTC is blocked. Join approval denied. Burn room while peers are offline with queued data. Invite link pasted into a service that logs URLs (fragment is not sent, but referrer and history exist, so a one-time-use option helps).

## 8. Test plan

| # | Test | Passes when |
|---|---|---|
| T1 | sqlite leak scan after a two-peer chat | Neither plaintext, room secret nor private key bytes appear in the db file or server logs |
| T2 | Relay path transcript | Server-side captured frames contain only ciphertext, and decrypting needs a key the server never had |
| T3 | Roundtrip, two clients (headless) | Messages arrive intact in both directions in P2P and relay modes |
| T4 | Tamper | Flipped ciphertext bit, wrong AAD or wrong sender is rejected and surfaced |
| T5 | Replay and reorder | Duplicates dropped, gaps flagged |
| T6 | MITM server swaps a public key | Handshake fails because the room secret is not in the transcript |
| T7 | Key change for known fingerprint | Sending blocked until the user re-accepts |
| T8 | Forward secrecy | After rekey, a captured old session key cannot decrypt new traffic |
| T9 | TTL janitor | Expired queue rows and rooms are gone, including via `secure_delete` |
| T10 | XSS corpus in message bodies | No script runs, all rendered as text |
| T11 | CSP and headers | Fetch of every page returns the pinned CSP, no external origins |
| T12 | Rate limit and size cap | Over-limit sender throttled, oversized frame closed |
| T13 | Padding | Different message lengths in one bucket produce equal envelope sizes |
| T14 | Burn room | Server and local state removed, later join is refused |
| T15 | Approval flow | Unapproved joiner receives nothing |

Crypto and server are tested with Node's `node:test` against real WebSocket connections. The browser UI is driven by one Playwright end-to-end run covering T3 and T10.

## 9. Open questions (see chat)

Room shape and size, offline delivery, local history, invite policy, relay-only IP mode, deployment target and trust story for the client code.

## 10. Task breakdown (after answers)

1. `crypto.js`: identity, handshake, AEAD, ratchet, padding, with unit tests T4, T5, T8, T13.
2. `server/`: WSS signaling, relay, sqlite schema, janitor, safe logging, with T1, T2, T9, T12.
3. `client/`: transport (WebRTC plus relay fallback) and session manager, with T3, T6, T7.
4. `client/ui`: create, join, approve, verify, chat, burn, with T10, T14, T15.
5. `SECURITY.md` and `/transparency`: claims table, each claim linked to the test that checks it, with T11.
