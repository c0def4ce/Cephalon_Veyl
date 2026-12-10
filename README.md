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

- **Recent direct-sale orders** come from Warframe.market's public `v2/orders/recent` feed. Warframe.market is fronted by a managed challenge that blocks Cloudflare Worker subrequests, so the Worker routes the request through the [Microlink](https://microlink.io/) reader. Set the optional Worker secret `MICROLINK_API_KEY` for a dedicated quota; without it the shared free tier is used and recent listings fall back to the riven feed when the reader is rate-limited.
- **Live Riven contracts** come from the public [riven.market](https://riven.market/list/ALL) listing board and are cached for five minutes. Weekly completed-trade statistics still come from WarframeStatus.
- **Lich and Coda** data comes from WarframeStatus. The Coda rotation is computed locally from the current batch.

For high-traffic deployments, use the sanctioned relay instead of the reader. It is opt-in and remains loopback-only by default:

- Set `MARKET_RELAY_TOKEN` on the bot host to a random secret of at least 32 characters.
- Keep `MARKET_RELAY_HOST=127.0.0.1` and `MARKET_RELAY_PORT=8788` on the bot host.
- Publish that local service to a hostname such as `market-api.aether-app.online` using a Cloudflare Tunnel or an HTTPS reverse proxy. Do not expose port 8788 directly to the public internet.
- Set the Worker variable `MARKET_RELAY_URL` to `https://market-api.aether-app.online/api/market` (or the chosen relay base URL), then set the Worker secret `MARKET_RELAY_TOKEN` to the same secret used by the bot.

The relay exposes only read-only item, top-order and recent-order routes. ORDIS is an unofficial fan project and is not affiliated with Warframe.market, riven.market or Digital Extremes.

Set optional Worker API keys without adding them to `wrangler.toml`:

```sh
npx wrangler secret put MICROLINK_API_KEY
```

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
