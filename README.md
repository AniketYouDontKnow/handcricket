# Hand Cricket Online

Play classic **Hand Cricket** against smart Computer AI or live with friends in private real-time rooms.

## Features

- **Play vs Computer** — Instant offline-capable matches with 3 AI difficulties:
  - **Rookie**: Relaxed random throws
  - **Club Pro**: Tracks recent patterns and avoids predictable repeats
  - **Mind Reader**: Frequency + streak-aware adaptive AI
- **Play with Friends (Online Rooms)** — Create a private 6-character room code or share a one-click invite link (`/?room=CODE`).
  - Simultaneous **blind throws** enforced by the authoritative server (no peeking!)
  - Live **turn timer** (10s / 15s / 20s / Unlimited)
  - Quick reactions, floating emojis, and in-room chat
  - Automatic **reconnect** via session token
  - **Super Over** tie-breaker when scores finish level
- **Classic Hand Cricket Rules**:
  - Odd/Even toss → Toss winner chooses Bat or Bowl
  - Numbers **1 to 6** (classic **Thumb = 6**) with illustrated SVG hands and keyboard shortcuts (`1`–`6`)
  - Configurable wickets (`1`, `2`, `3`, `5`) and overs (`1`, `2`, `5`, or `Unlimited`)
  - Synthesized Web Audio sound effects (toggleable)

## Run Locally

```bash
npm install
npm start
```

Open `http://localhost:3000`.

To test multiplayer on one computer, open **two separate browser tabs** to `http://localhost:3000` (session tokens are stored per tab in `sessionStorage`).

## Play with Friends

- **Same Wi-Fi / LAN**: Share the `http://<your-local-ip>:3000` URL printed in the terminal when the server starts.
- **Over the Internet**: Deploy this folder to any Node.js host (Render, Railway, Fly.io, etc. — it listens on `process.env.PORT` and exposes `/api/health`) or share a temporary HTTPS tunnel (for example, `cloudflared tunnel --url http://localhost:3000`).

## Deploy on Cloudflare (Workers + Durable Objects)

This repo includes `wrangler.toml`, `worker/index.js`, and `worker/roomDO.js` for global real-time multiplayer rooms using **Cloudflare Workers Static Assets + SQLite-backed Durable Objects + WebSocket Hibernation** (works on the Cloudflare Free plan!).

```powershell
npx wrangler login
npx wrangler deploy
```

Wrangler prints your live `https://handcricket-online.<subdomain>.workers.dev` URL. The frontend automatically switches to native WebSockets on Cloudflare and keeps using Socket.IO locally.

## Run Tests

```bash
npm test
```
