import { ordisEmbed, errorEmbed, WARNING_COLOUR } from "./embeds.js";
import { command, str, int, CONTEXT } from "../options.js";
import { subcommandOf, argsOf, focusedOf } from "../parse.js";
import { createMarket, assetUrl, MarketError } from "../market.js";
import { getWatchlist, upsertWatch, removeWatch, WATCHLIST_LIMIT } from "../storage.js";
import { findItems, resolveItem } from "../../src/modules/market/search.js";
import { stamp } from "./utility.js";

const MAX_PLATINUM = 900_000;
const SOURCE_NOTE = "Source: warframe.market public API · PC · not affiliated with warframe.market";

function truncate(text, max = 1024) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function sellerLine(order) {
  const rep = order.seller.reputation === null ? "" : ` · rep ${order.seller.reputation}`;
  return `${order.platinum}p × ${order.quantity} · ${order.seller.name} (${order.seller.status})${rep}`;
}

async function resolveOrFail(market, query) {
  const items = await market.items();
  const result = resolveItem(items, query);
  if (result.item) return { item: result.item };
  const message = result.ambiguous
    ? `More than one item matches. Did you mean: ${result.ambiguous.map(i => i.name).join(", ")}?`
    : "No item matches that name. Try /market search to find it.";
  return { error: message };
}

function unavailable() {
  return errorEmbed("The market source is unavailable right now. Try again shortly.");
}

const pcCommand = {
  definition: command("pc", "Check current direct-sale prices for a Warframe Market item.", {
    contexts: CONTEXT.ALL,
    options: [str("item", "Item name, such as Soma Prime.", { required: true, autocomplete: true })]
  }),
  module: "market",
  async autocomplete(interaction, env) {
    const focus = focusedOf(interaction);
    if (!focus) return [];
    const items = await createMarket(env).items();
    return findItems(items, focus.value, 25).map(item => ({ name: item.name.slice(0, 100), value: item.slug }));
  },
  async execute(interaction, env) {
    const market = createMarket(env);
    const query = argsOf(interaction).item;
    try {
      const resolved = await resolveOrFail(market, query);
      if (resolved.error) return { embeds: [errorEmbed(resolved.error)] };
      const snapshot = await market.topOrders(resolved.item.slug);
      const sellers = snapshot.sell
        .filter(order => Number.isFinite(order.platinum) && order.platinum > 0)
        .sort((a, b) => a.platinum - b.platinum);
      const low = sellers[0]?.platinum;
      const high = sellers.at(-1)?.platinum;
      const range = low === undefined ? "No current online sell orders" : low === high ? `${low}p` : `${low}p – ${high}p`;
      return {
        embeds: [ordisEmbed({
          title: `PRICE CHECK // ${resolved.item.name.toUpperCase()}`,
          description: `${range}\nBased on the current direct-sale listings from online sellers.\n\nFetched ${stamp(snapshot.fetchedAt, "R")} · ${SOURCE_NOTE}`
        })]
      };
    } catch (error) {
      if (error instanceof MarketError && error.status === 404) return { embeds: [errorEmbed("warframe.market has no current data for that item.")] };
      if (error instanceof MarketError) return { embeds: [unavailable()] };
      throw error;
    }
  }
};

async function marketSubcommand(interaction, env, sub) {
  const market = createMarket(env);
  const args = argsOf(interaction);
  const userId = interaction.member?.user?.id ?? interaction.user?.id;
  const kv = env.ORDIS_KV;

  if (sub === "watchlist") {
    const rows = await getWatchlist(kv, userId);
    const lines = rows.map(r => `**${r.name}**${r.targetPlatinum ? ` · target ${r.targetPlatinum}p` : ""}`);
    return {
      embeds: [ordisEmbed({
        title: "MARKET // WATCHLIST",
        description: rows.length === 0
          ? "Your watchlist is empty. Use /market watch to add an item."
          : truncate(`${rows.length}/${WATCHLIST_LIMIT} items\n\n${lines.join("\n")}`, 4000)
      })]
    };
  }

  if (sub === "search") {
    const items = await market.items();
    const matches = findItems(items, args.query, 10);
    return {
      embeds: [ordisEmbed({
        title: "MARKET // SEARCH",
        description: matches.length === 0
          ? `No items match "${truncate(args.query, 60)}".`
          : matches.map(item => `**${item.name}** · \`${item.slug}\``).join("\n")
      })]
    };
  }

  const resolved = await resolveOrFail(market, args.item);
  if (resolved.error) return { embeds: [errorEmbed(resolved.error)] };
  const item = resolved.item;

  if (sub === "watch") {
    const result = await upsertWatch(kv, userId, { slug: item.slug, name: item.name, targetPlatinum: args.target ?? null });
    if (result === "limit") return { embeds: [errorEmbed(`Your watchlist is full (${WATCHLIST_LIMIT} items). Remove one with /market unwatch.`)] };
    return {
      embeds: [ordisEmbed({
        title: result === "added" ? "WATCHLIST // ADDED" : "WATCHLIST // UPDATED",
        description: `**${item.name}** is on your watchlist${args.target ? ` with a target of ${args.target}p` : ""}.`
      })]
    };
  }

  if (sub === "unwatch") {
    const removed = await removeWatch(kv, userId, item.slug);
    return {
      embeds: [removed
        ? ordisEmbed({ title: "WATCHLIST // REMOVED", description: `**${item.name}** was removed from your watchlist.` })
        : errorEmbed(`**${item.name}** is not on your watchlist.`)]
    };
  }

  if (sub === "item") {
    const data = await market.item(item.slug);
    const fields = [
      { name: "DUCATS", value: data.ducats === null ? "—" : String(data.ducats), inline: true },
      { name: "VAULTED", value: data.vaulted === null ? "—" : data.vaulted ? "Yes" : "No", inline: true },
      { name: "MASTERY RANK", value: data.reqMasteryRank === null ? "—" : String(data.reqMasteryRank), inline: true },
      { name: "TAGS", value: data.tags.length ? truncate(data.tags.join(", ")) : "None", inline: false },
      { name: "SOURCE", value: SOURCE_NOTE, inline: false }
    ];
    const description = [data.description ? truncate(data.description, 400) : null, data.wikiLink ? `[Wiki](${data.wikiLink})` : null]
      .filter(Boolean).join("\n");
    const embed = ordisEmbed({ title: data.name.toUpperCase(), description, fields });
    const thumb = assetUrl(data.thumb);
    if (thumb) embed.thumbnail = { url: thumb };
    return { embeds: [embed] };
  }

  const top = await market.topOrders(item.slug);

  if (sub === "price") {
    const lowestSell = top.sell.length ? Math.min(...top.sell.map(o => o.platinum)) : null;
    const highestBuy = top.buy.length ? Math.max(...top.buy.map(o => o.platinum)) : null;
    return {
      embeds: [ordisEmbed({
        title: `MARKET // ${item.name.toUpperCase()}`,
        description: `Fetched ${stamp(top.fetchedAt, "R")}.`,
        fields: [
          { name: "LOWEST SELL", value: lowestSell === null ? "No online sellers" : `${lowestSell}p`, inline: true },
          { name: "HIGHEST BUY", value: highestBuy === null ? "No online buyers" : `${highestBuy}p`, inline: true },
          { name: "SOURCE", value: SOURCE_NOTE, inline: false }
        ]
      })]
    };
  }

  return {
    embeds: [ordisEmbed({
      title: `MARKET // ORDERS · ${item.name.toUpperCase()}`,
      description: `Fetched ${stamp(top.fetchedAt, "R")}.`,
      fields: [
        { name: "SELL ORDERS", value: truncate(top.sell.length ? top.sell.slice(0, 5).map(sellerLine).join("\n") : "None online"), inline: false },
        { name: "BUY ORDERS", value: truncate(top.buy.length ? top.buy.slice(0, 5).map(sellerLine).join("\n") : "None online"), inline: false },
        { name: "SOURCE", value: SOURCE_NOTE, inline: false }
      ]
    })]
  };
}

const itemOption = () => str("item", "Item name or slug.", { required: true, autocomplete: true });

const marketCommand = {
  definition: command("market", "Warframe.market prices and watchlists.", {
    contexts: CONTEXT.ALL,
    options: [
      { type: 1, name: "search", description: "Search tradable items.", options: [str("query", "Part of an item name.", { required: true })] },
      { type: 1, name: "item", description: "Show details for an item.", options: [itemOption()] },
      { type: 1, name: "price", description: "Lowest sell and highest buy for an item.", options: [itemOption()] },
      { type: 1, name: "orders", description: "Top five sell and buy orders for an item.", options: [itemOption()] },
      {
        type: 1, name: "watch", description: "Add an item to your watchlist.",
        options: [itemOption(), int("target", "Optional platinum price you want to reach.", { min: 1, max: MAX_PLATINUM })]
      },
      { type: 1, name: "unwatch", description: "Remove an item from your watchlist.", options: [itemOption()] },
      { type: 1, name: "watchlist", description: "Show your watchlist (only you can see it).", options: [] }
    ]
  }),
  module: "market",
  ephemeral: interaction => subcommandOf(interaction) === "watchlist",
  async autocomplete(interaction, env) {
    const focus = focusedOf(interaction);
    if (!focus) return [];
    const items = await createMarket(env).items();
    return findItems(items, focus.value, 25).map(item => ({ name: item.name.slice(0, 100), value: item.slug }));
  },
  async execute(interaction, env) {
    const sub = subcommandOf(interaction);
    try {
      return await marketSubcommand(interaction, env, sub);
    } catch (error) {
      if (error instanceof MarketError && error.status === 404) return { embeds: [errorEmbed("warframe.market has no data for that item.")] };
      if (error instanceof MarketError) return { embeds: [unavailable()] };
      throw error;
    }
  }
};

export const marketCommands = [pcCommand, marketCommand];
