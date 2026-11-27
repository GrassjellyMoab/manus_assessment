# Security claims and boundaries

This is a prototype. It has had no external audit. Nothing here is "absolutely secure". Each claim names the test that checks it. Run `npm test` to rerun them.

## What is claimed

| Claim | Check |
|---|---|
| Message text is AES-256-GCM encrypted before it leaves the browser. Keys come from a signed ephemeral ECDH handshake mixed with the room secret. | `tests/crypto.test.js` roundtrip tests |
| The server never receives plaintext, display names, or the room secret. | `tests/server.test.js` T1/T2: every frame the server receives is captured and searched |
| The server database file holds no plaintext, names, or room secret after a chat. | same test, scans the sqlite file bytes |
| A flipped bit, wrong recipient, or replayed message is rejected. | T4, T5 |
| A server that swaps a member's identity key is detected. A party without the room secret cannot read traffic. | T6 |
| Old epochs' keys are deleted after rekey (every 100 messages or 10 minutes). Replaying old traffic fails. | T8 |
| Message sizes are padded to 256 B, 1 KB, 4 KB, or 16 KB buckets. | T13 |
| Unapproved joiners receive nothing. Denied joiners are disconnected. | T15 |
| Burning or expiring a room deletes its rows and notifies members. | T14, T9 |
| Only the room creator (owner) can delete the room or approve and deny joiners. Other members get `not-owner`, and do not see join requests. | T16 |
| Oversized frames and floods are cut off. | T12 |
| Pages ship a CSP with no inline script, no eval and no external origin. `style-src` allows inline styles because Radix and sonner inject style tags, and `img-src` allows `blob:` for avatars. The UI uses no HTML injection sinks. | T10 (static check), T11 |
| Each room uses a fresh device identity, so fingerprints cannot be linked across rooms. | by construction in `src/lib/use-room.ts` (identity generated per join, kept in memory only), not unit-tested |

## What is NOT protected

1. **Malicious server code delivery.** The server sends the JavaScript that does the encryption. A hostile or compromised server could send altered code. Mitigation: `/build-hash` plus `npm run verify-build` compares served files to your own source checkout. This only helps if you check, and it is not a signed-code guarantee. Fixing it properly needs a signed extension or native app.
2. **Metadata.** The server sees IP addresses, connection times, room ids (a hash of the secret), member public keys, who relays to whom, and padded message sizes. It does not hide these. Relay-only mode hides your IP from peers but not from the server.
3. **Anyone who has the invite link has the room secret.** The link is a bearer secret. Admission approval is enforced by the server, so a malicious server could admit someone who holds the link. Safety-code comparison is what catches this: an unexpected extra peer shows up in every member's list.
4. **Recipients.** Any member can screenshot, copy, or forward what they receive. Disappearing messages only remove text from the UI.
5. **Compromised devices**, browser extensions, malware, shoulder surfing, and clipboard history.
6. **Traffic analysis** by a global observer, and no cover traffic.
7. **Safety codes only help if users compare them.** Unverified peers are shown with a warning, not blocked.
8. **Not a full Double Ratchet.** There is forward secrecy per session and per rekey epoch, but no post-compromise healing within an epoch.
9. **Direct WebRTC connections reveal each peer's IP address to the other peer.** The default has no STUN server, so direct connections work on one LAN or host. For internet use configure `iceServers`, which discloses addresses to that STUN operator.

## Known gaps in this version

- **No offline queue.** The plan listed an opt-in encrypted queue. It was dropped because offline delivery with forward secrecy needs prekeys (X3DH-style), which this prototype does not implement. Messages to offline peers are not delivered or stored.
- **WebRTC path is untested.** The direct path (`src/lib/client.js`, `#maybeUpgrade` and related) could not run in Node, and no browser was available for an end-to-end run. The relay path is fully tested. Treat WebRTC as unverified until you try two browser tabs. Envelopes are AEAD-protected either way, so a broken direct path should degrade to relay, but that fallback is not tested either.
- **Browser UI is not driven by an automated test.** The UI was built and typechecked, and the server was smoke-tested, but no browser ever rendered it. Visual layout and animation are unverified. Only the static HTML-sink check (T10) and the served headers (T11) are automated.
- **Name-spoofing warning only.** A changed key under a reused display name shows a warning. There is no hard block on sending (the plan's T7 was reduced to this).
- **Avatars.** Photos are sent only inside encrypted messages, re-encoded to a 96px JPEG by the sender (strips EXIF), validated by `sanitizeAvatar` on receipt (size cap, base64 check) and shown through blob URLs. A malicious member could still send a crafted image meant to hit a browser image decoder. Re-encoding on the sender does not protect you from a modified sender. Character avatars send only an id and a color name. They are drawn from tables built into the app, so a peer cannot supply shapes or markup (T17 checks the table and the receiver check).
- **Ownership is tied to the creator's key.** The server stores the creator's fingerprint. Because identity is memory-only, if the owner reloads the tab they lose ownership of that room until it expires. A malicious server can still delete rooms or ignore the owner check, since the server enforces it.
- **Identity is memory-only.** A reload loses the key, so you rejoin as a new member and must be approved again. This avoids storing private keys on disk.
- **Inline styles in CSP** weaken the policy slightly against CSS injection. Script injection stays blocked.
- **Dependencies:** `ws` only. The sqlite module is Node's built-in `node:sqlite`, which Node still marks experimental.
- **Hosting.** Run behind HTTPS (`wss`) outside localhost. The server itself speaks plain HTTP.
