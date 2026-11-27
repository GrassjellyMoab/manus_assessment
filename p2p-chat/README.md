# P2P encrypted chat room (prototype)

Small group chat (up to 8) where message content is encrypted in the browser. The Node server does signaling and ciphertext relay, and stores only room ids and public keys in sqlite.

## Problem statement

> Build a P2P encrypted chat room. Users can connect with each other and send and receive messages, with the focus on preventing chat data from leaking as much as possible. Whether to build accounts or a login system is up to you. It is not the focus of this problem.
>
> You may use a server for user discovery, connection signaling or message relay, but think about how chat data could leak on the sending side, in transit, through intermediate services and on the receiving side, and how to reduce those risks.
>
> Using only HTTPS or WSS does not mean end-to-end encryption. Do not make blanket claims that the product is "absolutely secure". Explain the actual security boundaries in a way that can be verified.

This is a prototype, so the server uses SQLite (`node:sqlite`) for storage.

## Setup

You need Node 22.13 or later, because the server uses the built-in `node:sqlite` module.

```
npm install
npm run build        # Vite builds the React UI into dist/
npm start            # http://127.0.0.1:8080, db in ./chat.sqlite
npm test             # 23 tests (needs loopback networking)
npm run verify-build # compare served files to your own local build of dist/
```

Open the URL, create a room, and send the invite link (it ends in `#r=...`, the room key) to the other person. Open it in a second browser profile to try it yourself. Compare the safety codes shown for each peer.

Read [SECURITY.md](SECURITY.md) for what is and is not protected, and [docs/PLAN.md](docs/PLAN.md) for the design.

Layout: `src/lib/crypto.js` (handshake, AEAD, padding), `src/lib/client.js` (transport and sessions), `src/lib/use-room.ts` (React state), `src/components/` (shadcn/ui based screens), `server/index.js` (signaling, relay, sqlite, janitor), `tests/`.

## UI
React, Vite, Tailwind v4 and shadcn/ui, styled like Telegram and WhatsApp. Light and dark follow the system setting.
- Profile pictures are optional. Pick one of 24 retro characters (8 Pixel, 8 Cartoon, 8 Sleek futuristic) on one of 10 background colors, or upload a photo. A photo is cropped and re-encoded to a 96px JPEG in your browser, which drops EXIF data. It travels only inside encrypted messages.
- Identity keys live in memory only. Reloading the tab means rejoining with a fresh identity. The name and avatar are saved in localStorage only if you leave "Remember" on.
- Motion: new messages fade and rise 6px in 180ms, buttons press to 0.97 scale, disappearing messages fade out in 200ms, join requests drop in 200ms. All use ease-out and only transform and opacity. Reduced-motion users get a plain fade.
- Themes are chosen per person and saved in localStorage on that device only. They are never sent to other members. Eleven are included: Messenger (default), System 7, Ice, Onyx, Antique, BeBox, Scherzo, Zero Red, Zero Mint, Zero Teal, Ink and Nova (futuristic neon). Use the labeled Theme button at the top of the first page or in the chat header.
- Only the room owner (the creator) can delete the room or approve joiners.
- First page: step 1 is your name and picture (tap the avatar to change it). Step 2 is a tab choice between starting a room and joining with a link. The main button stays disabled until you type a name. Room options (approval, lifetime, hide IP, remember) sit under More options.
