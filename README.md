# ORDIS • Warframe Companion Dashboard & Bot

ORDIS is a Warframe companion bot and dashboard that runs entirely on Cloudflare's infrastructure. There's nothing to install or run locally — everything is hosted and scheduled in the cloud.

---

## Quick Start

**Deploy the bot in seconds:**

```bash
wrangler deploy
```

Your bot will be live at `https://ordis-bot.c0def4ce.workers.dev/`. The same URL serves both the website and the Discord bot API.

---

## How It Works

### Cloudflare Workers & Durable Objects

- **Website**: Served from Cloudflare Workers Static Assets — no origin server, no database to manage.
- **Bot logic**: Runs in a Gateway Durable Object that maintains a persistent WebSocket connection to Warframe.market.
- **Config & state**: Stored in Cloudflare KV (`ORDIS_KV`) — instantly propagated globally, no migrations needed.
- **Scheduled tasks**: GitHub Actions workflow runs hourly on GitHub's infrastructure — your machine is never needed.

### Market Data Pipeline (No Proxies, No Paid Services)

1. **Warframe.market WebSocket**: The official `wss://ws.warframe.market/socket` with `newOrders` subscription provides live order events.
2. **GitHub Actions sidecar**: An hourly Node.js job on GitHub's runners connects to the WebSocket, batches events, and pushes them to your Worker using **GitHub OIDC** (no shared secrets, no long-lived tokens).
3. **Worker stores 500 orders** in the Durable Object. The `/health` endpoint reports feed status and age.
4. **Website refreshes** the order feed every 15 seconds.

> *Note: Between GitHub Actions runs, the market feed is stale (≈90 seconds). This is expected — the system is designed for hourly updates, not continuous streaming.*

### Other Data Sources

- **Riven contracts**: Cached from riven.market (weekly stats from WarframeStatus).
- **Lich/Coda rotations**: From WarframeStatus; Coda rotation computed locally from the current batch.
- **World state**: Relays PC world state from [WarframeStatus](https://docs.warframestat.us/).

---

## Dashboard

Open your bot URL in a browser to access the dashboard. Server managers with **Manage Server** or **Administrator** permissions can:

- Connect via Discord OAuth2
- Configure notification channels per category (alerts, sortie, Archon Hunt, Void Trader, daily deals, events, news, Coda rotation)
- Toggle role replacement for reaction roles
- View and manage auto-moderation settings

---

## Discord Bot

The bot source lives in `bot/src` — a separate Node.js runtime from the Worker website. To set up:

1. Place your Discord token in `.do-not-commit.txt` (never committed, never served).
2. Set `DISCORD_CLIENT_ID` and `DISCORD_GUILD_ID` environment variables.
3. Register slash commands:

```powershell
$env:DISCORD_TOKEN = (Get-Content .do-not-commit.txt -Raw).Trim()
$env:DISCORD_CLIENT_ID = "1579898887999725610"
node bot/src-workers/register-commands.mjs
```

Without `DISCORD_GUILD_ID`, commands register globally. Setting a guild ID limits registration to that server only.

---

## What's Included

| Feature | Description |
|---------|-------------|
| **Website** | Warframe market/riven/lich dashboard, refreshes every 15s |
| **Discord bot** | 31+ slash commands, auto-moderation, reaction roles, notification routing |
| **Market stream** | GitHub Actions hourly job → Worker via OIDC → 500-order snapshot in Durable Object |
| **Notifications** | Cron-dispatched per-guild, per-category, with retry logic and last-run persistence |
| **Health endpoint** | `/health` reports gateway state, market feed status, notification run status |
| **Role replacement** | Per-mapping toggle: reacting adds selected role and removes sibling reaction-role roles |

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────┐
│                   CLOUDFLARE WORKERS                               │
│                                                                      │
│  ┌─────────────────+    KV ORDIS_KV    +   Durable Object           │
│  │   /health       │◄──────────────────▶ GatewayBot (WS + 500 orders)│
│  │   /api/market/* │                 │   ✅ Market feed, API routes│
│  │   /api/coda     │                 │                             │
│  │   /api/riven-auctions│           │                     │
│  └─────────────────+                 └─────────────────────────┘
│          ▲                               │
│          │ GitHub OIDC (hourly)          │
│  ┌───────┴──────────────────────+────────┘
│  │  GitHub Actions (ubuntu-latest)   │
│  │  ✅ market-stream.yml              │
│  │  ✅ Warframe.market WS newOrders    │
│  │  ✅ Batches → Worker /api/market/push│
│  └─────────────────────────────────────┘
│
│  ✅ Zero local persistent processes
│  ✅ Zero paid proxies
│  ✅ Zero shared secrets (OIDC only)
│  ✅ Instant global config via KV
└─────────────────────────────────────────────────────────────────────┘
```

---

## Deployment

1. `wrangler login` (once)
2. `wrangler deploy` (or push to `main` — GitHub Actions can deploy automatically)
3. Add secrets via `wrangler secret put MARKET_RELAY_TOKEN` (32-char base64) and DISCORD_TOKEN in `.do-not-commit.txt`
3. Invite the bot: `https://discord.com/oauth2/authorize?client_id=1579898887999725610&scope=bot%20applications.commands&permissions=1099784612950&response_type=code&redirect_uri=https%3A%2F%2Fordis-bot.c0def4ce.workers.dev%2Fauth%2Fcallback`

---

## Philosophy

- **Cloud-first**: Everything runs on Cloudflare Workers/KV/Durable Objects. Your local machine is only used for `wrangler deploy` and optional command registration.
- **Free & open**: Uses Warframe.market's documented WebSocket, riven.market public data, WarframeStatus — no paid APIs or proxies.
- **Sustainable**: GitHub Actions on free runners keep the market feed fresh hourly. No VPS, no always-on server, no local bot process.
- **Discord-gated**: Dashboard OAuth2 requires Manage Server or Administrator — no role-name settings, no public configuration.

---

## Need Help?

- Check `/health` at your bot URL for real-time status
- All 56 tests pass — `npm test` in the `bot/` directory
- See per-file documentation in `bot/src-workers/` for API details
- This is an unofficial fan project, not affiliated with Warframe.market, riven.market, or Digital Extremes