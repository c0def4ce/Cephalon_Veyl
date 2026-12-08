# ORDIS

ORDIS is a Warframe companion dashboard and Discord bot project.

## Cloudflare Worker website

The Worker serves the files in the project root through Cloudflare Workers Static Assets. Its `/api/worldstate` endpoint relays the current PC world state from [WarframeStatus](https://docs.warframestat.us/). The dashboard refreshes this feed every minute.

Deploy the Worker from this directory with Wrangler:

```sh
wrangler deploy
```

The static page and world-state endpoint do not require a Discord token or KV namespace. Market listings, Riven and Lich listings, Overframe builds, Discord channel posting, and the `/pc` command still require their respective integrations and Discord application configuration; they are not enabled by the world-state endpoint.

### Warframe image assets

The local item icons in `assets/warframe/` come from Warframe's Public Export, with item/image filename mappings sourced through WarframeStatus. See [asset attribution](assets/warframe/ATTRIBUTION.md) for source links and the applicable [Warframe Content Policy](https://www.warframe.com/en/contentpolicy). Digital Extremes owns Warframe and its game artwork; ORDIS is an unofficial fan project and is not endorsed by Digital Extremes.

## Discord bot source

The `bot/src` directory contains the Node.js Discord bot and its slash commands. It is a separate runtime from the Cloudflare Worker website entry point in `bot/src-workers/index.js`.

Install the bot dependencies from `bot/` and use its `start` script to run the gateway bot. Configure the Discord application credentials and any channel routing in the runtime environment; never commit bot tokens.
