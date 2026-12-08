import { InteractionContextType, MessageFlags, SlashCommandBuilder } from "discord.js";
import { errorEmbed, ordisEmbed, WARNING_COLOUR } from "../../core/embeds.js";
import { discordTimestamp, truncate } from "../../core/format.js";
import { assetUrl, MarketNotFoundError, MarketUnavailableError } from "../../modules/market/client.js";
import { findItems, resolveItem } from "../../modules/market/search.js";
import { WATCHLIST_LIMIT } from "../../modules/market/watchlist.js";

const SOURCE_NOTE = "Source: warframe.market public API · PC · not affiliated with warframe.market";
const MAX_PLATINUM = 900_000;

function freshness(snapshot) {
  const when = discordTimestamp(new Date(snapshot.fetchedAt), "R");
  return snapshot.stale ? `⚠ Live source unavailable. Showing data fetched ${when}.` : `Fetched ${when}.`;
}

function itemOptions(builder) {
  return builder.setName("item").setDescription("Item name or slug.").setRequired(true).setAutocomplete(true);
}

function sellerLine(order) {
  const rep = order.seller.reputation === null ? "" : ` · rep ${order.seller.reputation}`;
  return `${order.platinum}p × ${order.quantity} · ${order.seller.name} (${order.seller.status})${rep}`;
}

async function resolveOrFail(interaction, context, query) {
  let items;
  try {
    items = (await context.services.market.items()).data;
  } catch (error) {
    if (error instanceof MarketUnavailableError) {
      await interaction.editReply({ embeds: [errorEmbed("The market source is unavailable right now. Try again shortly.")] });
      return null;
    }
    throw error;
  }

  const result = resolveItem(items, query);
  if (result.item) return result.item;

  const description = result.ambiguous
    ? `More than one item matches. Did you mean: ${result.ambiguous.map(i => i.name).join(", ")}?`
    : "No item matches that name. Try /market search to find it.";
  await interaction.editReply({ embeds: [errorEmbed(description)] });
  return null;
}

async function withFetch(interaction, load) {
  try {
    return await load();
  } catch (error) {
    if (error instanceof MarketNotFoundError) {
      await interaction.editReply({ embeds: [errorEmbed("warframe.market has no data for that item.")] });
      return null;
    }
    if (error instanceof MarketUnavailableError) {
      await interaction.editReply({ embeds: [errorEmbed("The market source is unavailable right now. Try again shortly.")] });
      return null;
    }
    throw error;
  }
}

export default {
  data: new SlashCommandBuilder()
    .setName("market")
    .setDescription("Warframe.market prices and watchlists.")
    .setContexts([InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel])
    .addSubcommand(sub => sub
      .setName("search")
      .setDescription("Search tradable items.")
      .addStringOption(option => option.setName("query").setDescription("Part of an item name.").setRequired(true)))
    .addSubcommand(sub => sub
      .setName("item")
      .setDescription("Show details for an item.")
      .addStringOption(opt => itemOptions(opt)))
    .addSubcommand(sub => sub
      .setName("price")
      .setDescription("Lowest sell and highest buy for an item.")
      .addStringOption(opt => itemOptions(opt)))
    .addSubcommand(sub => sub
      .setName("orders")
      .setDescription("Top five sell and buy orders for an item.")
      .addStringOption(opt => itemOptions(opt)))
    .addSubcommand(sub => sub
      .setName("watch")
      .setDescription("Add an item to your watchlist.")
      .addStringOption(opt => itemOptions(opt))
      .addIntegerOption(option => option
        .setName("target")
        .setDescription("Optional platinum price you want to reach.")
        .setMinValue(1)
        .setMaxValue(MAX_PLATINUM)))
    .addSubcommand(sub => sub
      .setName("unwatch")
      .setDescription("Remove an item from your watchlist.")
      .addStringOption(opt => itemOptions(opt)))
    .addSubcommand(sub => sub
      .setName("watchlist")
      .setDescription("Show your watchlist (only you can see it).")),

  async autocomplete(interaction, context) {
    const focused = interaction.options.getFocused();
    const items = context.services.market.cachedItems() ?? [];
    const choices = findItems(items, focused, 25).map(item => ({
      name: truncate(item.name, 100),
      value: item.slug
    }));
    await interaction.respond(choices);
  },

  async execute(interaction, context) {
    const subcommand = interaction.options.getSubcommand();
    const ephemeral = subcommand === "watchlist";
    await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});

    const market = context.services.market;
    const userId = interaction.user.id;

    if (subcommand === "watchlist") {
      const rows = context.repositories.watchlist.list(userId);
      const lines = rows.map(r => `**${r.item_name}**${r.target_platinum ? ` · target ${r.target_platinum}p` : ""}`);
      return interaction.editReply({
        embeds: [ordisEmbed({
          title: "MARKET // WATCHLIST",
          description: rows.length === 0
            ? "Your watchlist is empty. Use /market watch to add an item."
            : truncate(`${rows.length}/${WATCHLIST_LIMIT} items\n\n${lines.join("\n")}`, 4000)
        })]
      });
    }

    if (subcommand === "search") {
      const query = interaction.options.getString("query", true);
      const items = await withFetch(interaction, () => market.items());
      if (!items) return;
      const matches = findItems(items.data, query, 10);
      return interaction.editReply({
        embeds: [ordisEmbed({
          title: "MARKET // SEARCH",
          description: matches.length === 0
            ? `No items match "${truncate(query, 60)}".`
            : matches.map(item => `**${item.name}** · \`${item.slug}\``).join("\n")
        })]
      });
    }

    const item = await resolveOrFail(interaction, context, interaction.options.getString("item", true));
    if (!item) return;

    if (subcommand === "watch") {
      const target = interaction.options.getInteger("target");
      const result = context.repositories.watchlist.add({ userId, slug: item.slug, name: item.name, targetPlatinum: target });
      if (result === "limit") {
        return interaction.editReply({ embeds: [errorEmbed(`Your watchlist is full (${WATCHLIST_LIMIT} items). Remove one with /market unwatch.`)] });
      }
      return interaction.editReply({
        embeds: [ordisEmbed({
          title: result === "added" ? "WATCHLIST // ADDED" : "WATCHLIST // UPDATED",
          description: `**${item.name}** is on your watchlist${target ? ` with a target of ${target}p` : ""}.`
        })]
      });
    }

    if (subcommand === "unwatch") {
      const removed = context.repositories.watchlist.remove(userId, item.slug);
      return interaction.editReply({
        embeds: [removed
          ? ordisEmbed({ title: "WATCHLIST // REMOVED", description: `**${item.name}** was removed from your watchlist.` })
          : errorEmbed(`**${item.name}** is not on your watchlist.`)]
      });
    }

    if (subcommand === "item") {
      const detail = await withFetch(interaction, () => market.item(item.slug));
      if (!detail) return;
      const data = detail.data;
      const fields = [
        { name: "DUCATS", value: data.ducats === null ? "—" : String(data.ducats), inline: true },
        { name: "VAULTED", value: data.vaulted === null ? "—" : data.vaulted ? "Yes" : "No", inline: true },
        { name: "MASTERY RANK", value: data.reqMasteryRank === null ? "—" : String(data.reqMasteryRank), inline: true },
        { name: "TAGS", value: data.tags.length ? truncate(data.tags.join(", ")) : "None", inline: false },
        { name: "SOURCE", value: SOURCE_NOTE, inline: false }
      ];
      const description = [freshness(detail), data.description ? truncate(data.description, 400) : null, data.wikiLink ? `[Wiki](${data.wikiLink})` : null]
        .filter(Boolean).join("\n");
      return interaction.editReply({
        embeds: [ordisEmbed({ title: data.name.toUpperCase(), description, fields, thumbnail: assetUrl(data.thumb) ?? undefined })]
      });
    }

    const top = await withFetch(interaction, () => market.topOrders(item.slug));
    if (!top) return;
    const orders = top.data;

    if (subcommand === "price") {
      const lowestSell = orders.sell.length ? Math.min(...orders.sell.map(o => o.platinum)) : null;
      const highestBuy = orders.buy.length ? Math.max(...orders.buy.map(o => o.platinum)) : null;
      return interaction.editReply({
        embeds: [ordisEmbed({
          title: `MARKET // ${item.name.toUpperCase()}`,
          description: freshness(top),
          colour: top.stale ? WARNING_COLOUR : undefined,
          thumbnail: assetUrl(item.thumb) ?? undefined,
          fields: [
            { name: "LOWEST SELL", value: lowestSell === null ? "No online sellers" : `${lowestSell}p`, inline: true },
            { name: "HIGHEST BUY", value: highestBuy === null ? "No online buyers" : `${highestBuy}p`, inline: true },
            { name: "SOURCE", value: SOURCE_NOTE, inline: false }
          ]
        })]
      });
    }

    return interaction.editReply({
      embeds: [ordisEmbed({
        title: `MARKET // ORDERS · ${item.name.toUpperCase()}`,
        description: freshness(top),
        colour: top.stale ? WARNING_COLOUR : undefined,
        fields: [
          { name: "SELL ORDERS", value: truncate(orders.sell.length ? orders.sell.map(sellerLine).join("\n") : "None online"), inline: false },
          { name: "BUY ORDERS", value: truncate(orders.buy.length ? orders.buy.map(sellerLine).join("\n") : "None online"), inline: false },
          { name: "SOURCE", value: SOURCE_NOTE, inline: false }
        ]
      })]
    });
  }
};
