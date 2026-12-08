import { InteractionContextType, SlashCommandBuilder } from "discord.js";
import { errorEmbed, ordisEmbed, WARNING_COLOUR } from "../../core/embeds.js";
import { discordTimestamp } from "../../core/format.js";
import { MarketNotFoundError, MarketUnavailableError } from "../../modules/market/client.js";
import { findItems, resolveItem } from "../../modules/market/search.js";

const SOURCE = "Source: warframe.market public API · PC";

export default {
  data: new SlashCommandBuilder()
    .setName("pc")
    .setDescription("Check current direct-sale prices for a Warframe Market item.")
    .setContexts([InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel])
    .addStringOption(option => option
      .setName("item")
      .setDescription("Item name, such as Soma Prime.")
      .setRequired(true)
      .setAutocomplete(true)),

  async autocomplete(interaction, context) {
    const items = context.services.market.cachedItems() ?? [];
    await interaction.respond(findItems(items, interaction.options.getFocused(), 25).map(item => ({
      name: item.name.slice(0, 100),
      value: item.slug
    })));
  },

  async execute(interaction, context) {
    await interaction.deferReply();
    const market = context.services.market;
    const query = interaction.options.getString("item", true);

    try {
      const items = (await market.items()).data;
      const match = resolveItem(items, query);
      if (!match.item) {
        const choices = match.ambiguous?.map(item => item.name).join(", ");
        return interaction.editReply({ embeds: [errorEmbed(choices
          ? `Several items match. Choose one of: ${choices}`
          : `No market item matches “${query}”.`)] });
      }

      const snapshot = await market.topOrders(match.item.slug);
      const sellers = snapshot.data.sell
        .filter(order => Number.isFinite(order.platinum) && order.platinum > 0)
        .sort((a, b) => a.platinum - b.platinum);
      const low = sellers[0]?.platinum;
      const high = sellers.at(-1)?.platinum;
      const saleRange = low === undefined ? "No current online sell orders" : low === high ? `${low}p` : `${low}p – ${high}p`;

      return interaction.editReply({ embeds: [ordisEmbed({
        title: `PRICE CHECK // ${match.item.name.toUpperCase()}`,
        description: `${saleRange}\nBased on the current direct-sale listings from online sellers.\n\nFetched ${discordTimestamp(new Date(snapshot.fetchedAt), "R")} · ${snapshot.stale ? "Showing cached data because the market is unavailable." : SOURCE}`,
        colour: snapshot.stale ? WARNING_COLOUR : undefined
      })] });
    } catch (error) {
      if (error instanceof MarketNotFoundError) {
        return interaction.editReply({ embeds: [errorEmbed("warframe.market has no current data for that item.")] });
      }
      if (error instanceof MarketUnavailableError) {
        return interaction.editReply({ embeds: [errorEmbed("warframe.market is unavailable right now. Try again shortly.")] });
      }
      throw error;
    }
  }
};
