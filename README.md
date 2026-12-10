# ORDIS

ORDIS is a Warframe companion dashboard and Discord bot project.

## Cloudflare Worker website

The Worker serves the files in the project root through Cloudflare Workers Static Assets. Its `/api/worldstate` endpoint relays the current PC world state from [WarframeStatus](https://docs.warframestat.us/). The dashboard refreshes this feed every minute.

Deploy the Worker from this directory with Wrangler:

```sh
wrangler deploy
```

The static page and world-state endpoint do not require a Discord token or KV namespace. Market listings, Riven and Lich listings, Overframe builds, Discord channel posting, and the `/pc` command still require their respective integrations and Discord application configuration; they are not enabled by the world-state endpoint.

### Website Market and Riven feeds

The website uses the Warframe.market item catalogue saved at `assets/market/catalog.json` for reliable item search, and `assets/market/riven-attributes.json` plus `assets/market/riven-stat-names.json` for the Riven reference panels.

Live data comes from several read-only sources:

- **Recent direct-sale orders** use Warframe.market's documented public WebSocket `newOrders` subscription. A small Node.js sidecar connects directly, seeds one recent-order snapshot on connect, then pushes batched events to the Worker. The website refreshes this feed every 15 seconds. This is free, avoids third-party proxy quotas, and uses the incremental stream Warframe.market recommends.
- **Live Riven contracts** come from the public [riven.market](https://riven.market/list/ALL) listing board and are cached for five minutes. Weekly completed-trade statistics still come from WarframeStatus.
- **Lich and Coda** data comes from WarframeStatus. The Coda rotation is computed locally from the current batch.

#### Enable the free live market stream

The market-stream sidecar must stay running to maintain the WebSocket connection. It does not log in to Discord and needs no public tunnel or paid proxy; it pushes outbound to the existing Worker.

- Generate and store one random secret locally (the file is ignored by Git and excluded from Worker assets), then configure the same value as a Worker secret:

  ```powershell
  $bytes = [byte[]]::new(32)
  [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
  [IO.File]::WriteAllText(".do-not-commit-market.txt", [Convert]::ToBase64String($bytes))
  $token = (Get-Content .do-not-commit-market.txt -Raw).Trim()
  $env:MARKET_RELAY_TOKEN = $token
  $token | npx wrangler secret put MARKET_RELAY_TOKEN
  ```

- From the repository root, start the sidecar on an always-on Node.js 22.13+ host after setting `MARKET_RELAY_TOKEN` in that process's environment:

  ```powershell
  $env:MARKET_RELAY_TOKEN = (Get-Content .do-not-commit-market.txt -Raw).Trim()
  npm run market:stream --prefix bot
  ```

- `MARKET_PUSH_URL` is optional; it defaults to `https://ordis-bot.c0def4ce.workers.dev/api/market/push`.
- The sidecar batches WebSocket events for up to five seconds, sends a connection heartbeat once a minute, and uses the public HTTP recent-orders endpoint only for initial/reconnect snapshots.
- The Worker stores a bounded 500-order snapshot in the existing Gateway Durable Object, avoiding a KV write for every update. `/health` reports `marketFeed.connected`, the snapshot time, and the cached order count; the connection is considered stale after 90 seconds without a heartbeat. If the sidecar disconnects, it reconnects with backoff and refreshes the snapshot.
- `MARKET_RELAY_HOST=127.0.0.1` and `MARKET_RELAY_PORT=8788` keep the optional local read-only relay private. Do not expose that port directly to the public internet.

Microlink and the public Riven feed remain best-effort fallbacks when the Node stream is not connected; they are not the sustainable primary feed. ORDIS is an unofficial fan project and is not affiliated with Warframe.market, riven.market or Digital Extremes.

### Warframe image assets

The local item icons in `assets/warframe/` come from Warframe's Public Export, with item/image filename mappings sourced through WarframeStatus. See [asset attribution](assets/warframe/ATTRIBUTION.md) for source links and the applicable [Warframe Content Policy](https://www.warframe.com/en/contentpolicy). Digital Extremes owns Warframe and its game artwork; ORDIS is an unofficial fan project and is not endorsed by Digital Extremes.

## Discord bot source

The `bot/src` directory contains the Node.js Discord bot and its slash commands. It is a separate runtime from the Cloudflare Worker website entry point in `bot/src-workers/index.js`.

Install the bot dependencies from `bot/` and use its `start` script to run the gateway bot. Configure the Discord application credentials and any channel routing in the runtime environment; never commit bot tokens.

### Registering slash commands

Command definitions live in the code but must also be published to Discord:

```powershell
$env:DISCORD_TOKEN = (Get-Content .do-not-commit.txt -Raw).Trim()
$env:DISCORD_CLIENT_ID = "1579898887999725610"
node bot/src-workers/register-commands.mjs
```

Without `DISCORD_GUILD_ID`, the commands are registered globally and appear in every
server (Discord can take up to an hour to propagate them). Setting `DISCORD_GUILD_ID`
registers them only in that single server for instant testing; commands registered
that way are invisible everywhere else.

`/coda` reports the active Coda Weapon rotation from Ealanor in the Hallvania mall, and `/riven alerts` checks the live riven.market contract board against each saved entry.

### Notification routing

Server managers with Manage Server or Administrator can open the dashboard, choose a guild, and pick which channels receive world-state changes. Categories are alerts, sortie, Archon Hunt, Void Trader, daily deals, events, news and Coda rotation. The Worker `scheduled` handler runs every five minutes, compares a KV snapshot with the latest world state, and posts only new changes to the configured channels. The first run seeds the snapshot without sending messages.

## Discord Rich Presence

`presence/` contains a small local Node client that shows the "Listening to Ordis" card
on the Discord desktop app. It uses Discord's local RPC, needs no bot token and no C++
toolchain, and runs only on the computer where Discord is signed in. See
[presence/README.md](presence/README.md) for setup, artwork and autostart.
