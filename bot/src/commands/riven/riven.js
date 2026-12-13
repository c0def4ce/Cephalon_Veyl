import { InteractionContextType, MessageFlags, SlashCommandBuilder } from "discord.js";
import { errorEmbed, veylEmbed, WARNING_COLOUR } from "../../core/embeds.js";
import { truncate } from "../../core/format.js";
import { MarketUnavailableError } from "../../modules/market/client.js";
import { findItems, resolveItem } from "../../modules/market/search.js";
import { RIVEN_WATCH_LIMIT } from "../../modules/riven/repository.js";

const MAX_PLATINUM = 900_000;
const MAX_POSITIVE_STATS = 3;
const SOURCE_NOTE = "Reference data: warframe.market public API · not affiliated with warframe.market";
const ALERTS_NOTE = "Listing alerts are not available yet. warframe.market's public v2 API does not provide riven auction listings, so CEPHALON VEYL cannot match listings to your entries. Your entries are saved and will be used once a listing source is available.";

async function reference(interaction, load) {
  try {
    return await load();
  } catch (error) {
    if (error instanceof MarketUnavailableError) {
      await interaction.editReply({ embeds: [errorEmbed("The market reference data is unavailable right now. Try again shortly.")] });
      return null;
    }
    throw error;
  }
}

function statOption(option) {
  return option.setAutocomplete(true).setRequired(false);
}

export default {
  data: new SlashCommandBuilder()
    .setName("riven")
    .setDescription("Riven weapon reference and tracking.")
    .setContexts([InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel])
    .addSubcommand(sub => sub
      .setName("weapons")
      .setDescription("Search riven-compatible weapons.")
      .addStringOption(option => option.setName("query").setDescription("Part of a weapon name.").setRequired(true)))
    .addSubcommand(sub => sub
      .setName("stats")
      .setDescription("Search riven stat attributes.")
      .addStringOption(option => option.setName("query").setDescription("Part of a stat name.").setRequired(true)))
    .addSubcommand(sub => sub
      .setName("track")
      .setDescription("Save a riven you want to track (only you can see it).")
      .addStringOption(option => option.setName("weapon").setDescription("Weapon name or slug.").setRequired(true).setAutocomplete(true))
      .addStringOption(option => statOption(option.setName("stat_1").setDescription("Positive stat.")))
      .addStringOption(option => statOption(option.setName("stat_2").setDescription("Positive stat.")))
      .addStringOption(option => statOption(option.setName("stat_3").setDescription("Positive stat.")))
      .addIntegerOption(option => option.setName("max_price").setDescription("Highest platinum you would pay.").setMinValue(1).setMaxValue(MAX_PLATINUM))
      .addStringOption(option => option.setName("note").setDescription("Personal note (max 100 characters).").setMaxLength(100)))
    .addSubcommand(sub => sub
      .setName("list")
      .setDescription("List your tracked rivens (only you can see it)."))
    .addSubcommand(sub => sub
      .setName("untrack")
      .setDescription("Remove a tracked riven by its ID.")
      .addIntegerOption(option => option.setName("id").setDescription("ID shown by /riven list.").setRequired(true).setMinValue(1)))
    .addSubcommand(sub => sub
      .setName("alerts")
      .setDescription("Check whether listing alerts are available.")),

  async autocomplete(interaction, context) {
    const focused = interaction.options.getFocused(true);
    const market = context.services.market;
    const source = focused.name === "weapon" ? market.cachedRivenWeapons() : market.cachedRivenAttributes();
    const choices = findItems(source ?? [], focused.value, 25).map(item => ({
      name: truncate(item.name, 100),
      value: item.slug
    }));
    await interaction.respond(choices);
  },

  async execute(interaction, context) {
    const subcommand = interaction.options.getSubcommand();
    const privateReply = ["track", "list", "untrack", "alerts"].includes(subcommand);
    await interaction.deferReply(privateReply ? { flags: MessageFlags.Ephemeral } : {});

    const market = context.services.market;
    const userId = interaction.user.id;

    if (subcommand === "weapons") {
      const weapons = await reference(interaction, () => market.rivenWeapons());
      if (!weapons) return;
      const matches = findItems(weapons.data, interaction.options.getString("query", true), 10);
      return interaction.editReply({
        embeds: [veylEmbed({
          title: "RIVEN // WEAPONS",
          description: matches.length === 0
            ? "No riven weapons match that name."
            : matches.map(w => `**${w.name}** · ${w.rivenType ?? "type unknown"} · disposition ${w.disposition ?? "—"} · mastery ${w.reqMasteryRank ?? "—"}`).join("\n"),
          fields: [{ name: "SOURCE", value: SOURCE_NOTE, inline: false }]
        })]
      });
    }

    if (subcommand === "stats") {
      const attributes = await reference(interaction, () => market.rivenAttributes());
      if (!attributes) return;
      const matches = findItems(attributes.data, interaction.options.getString("query", true), 10);
      return interaction.editReply({
        embeds: [veylEmbed({
          title: "RIVEN // STATS",
          description: matches.length === 0
            ? "No riven stats match that name."
            : matches.map(a => `**${a.name}** · \`${a.slug}\` · ${a.unit ?? "flat"}${a.negativeOnly ? " · negative only" : ""}`).join("\n"),
          fields: [{ name: "SOURCE", value: SOURCE_NOTE, inline: false }]
        })]
      });
    }

    if (subcommand === "track") {
      const weapons = await reference(interaction, () => market.rivenWeapons());
      if (!weapons) return;
      const attributes = await reference(interaction, () => market.rivenAttributes());
      if (!attributes) return;

      const weaponResult = resolveItem(weapons.data, interaction.options.getString("weapon", true));
      if (!weaponResult.item) {
        const hint = weaponResult.ambiguous ? `Did you mean: ${weaponResult.ambiguous.map(w => w.name).join(", ")}?` : "No riven weapon matches that name.";
        return interaction.editReply({ embeds: [errorEmbed(hint)] });
      }
      const weapon = weaponResult.item;

      const positive = [];
      for (const name of ["stat_1", "stat_2", "stat_3"]) {
        const value = interaction.options.getString(name);
        if (!value) continue;
        const result = resolveItem(attributes.data, value);
        if (!result.item) {
          return interaction.editReply({ embeds: [errorEmbed(`"${truncate(value, 60)}" is not a known riven stat. Use /riven stats to search.`)] });
        }
        const stat = result.item;
        if (stat.negativeOnly) {
          return interaction.editReply({ embeds: [errorEmbed(`${stat.name} can only appear as a negative stat, so it cannot be tracked as positive.`)] });
        }
        if (stat.exclusiveTo.length > 0 && weapon.rivenType && !stat.exclusiveTo.includes(weapon.rivenType)) {
          return interaction.editReply({ embeds: [errorEmbed(`${stat.name} does not apply to ${weapon.rivenType} rivens.`)] });
        }
        if (positive.some(s => s.slug === stat.slug)) {
          return interaction.editReply({ embeds: [errorEmbed(`${stat.name} is listed more than once.`)] });
        }
        positive.push({ slug: stat.slug, name: stat.name });
      }
      if (positive.length > MAX_POSITIVE_STATS) {
        return interaction.editReply({ embeds: [errorEmbed(`Choose at most ${MAX_POSITIVE_STATS} positive stats.`)] });
      }

      const maxPrice = interaction.options.getInteger("max_price");
      const note = interaction.options.getString("note");
      const id = context.repositories.riven.add({
        userId, weaponSlug: weapon.slug, weaponName: weapon.name, positive, maxPrice, note
      });
      if (id === null) {
        return interaction.editReply({ embeds: [errorEmbed(`You can track up to ${RIVEN_WATCH_LIMIT} rivens. Remove one with /riven untrack.`)] });
      }

      return interaction.editReply({
        embeds: [veylEmbed({
          title: "RIVEN // TRACKING SAVED",
          description: `Entry #${id} saved for **${weapon.name}**.`,
          fields: [
            { name: "POSITIVE STATS", value: positive.length ? positive.map(s => s.name).join(", ") : "Any", inline: false },
            { name: "MAX PRICE", value: maxPrice ? `${maxPrice}p` : "Not set", inline: true },
            { name: "ALERTS", value: ALERTS_NOTE, inline: false }
          ]
        })],
        flags: MessageFlags.Ephemeral
      });
    }

    if (subcommand === "list") {
      const rows = context.repositories.riven.list(userId);
      const lines = rows.map(r => {
        const stats = r.positive.length ? r.positive.map(s => s.name).join(", ") : "Any";
        return `**#${r.id}** ${r.weapon_name} · ${stats}${r.max_price ? ` · max ${r.max_price}p` : ""}${r.note ? ` · ${r.note}` : ""}`;
      });
      return interaction.editReply({
        embeds: [veylEmbed({
          title: "RIVEN // TRACKED",
          description: rows.length === 0
            ? "You are not tracking any rivens. Use /riven track to add one."
            : truncate(`${rows.length}/${RIVEN_WATCH_LIMIT} entries\n\n${lines.join("\n")}`, 4000)
        })]
      });
    }

    if (subcommand === "untrack") {
      const id = interaction.options.getInteger("id", true);
      const removed = context.repositories.riven.remove(userId, id);
      return interaction.editReply({
        embeds: [removed
          ? veylEmbed({ title: "RIVEN // UNTRACKED", description: `Entry #${id} was removed.` })
          : errorEmbed(`No tracked entry #${id} belongs to you.`)]
      });
    }

    const count = context.repositories.riven.list(userId).length;
    return interaction.editReply({
      embeds: [veylEmbed({
        title: "RIVEN // ALERT STATUS",
        description: ALERTS_NOTE,
        colour: WARNING_COLOUR,
        fields: [{ name: "YOUR ENTRIES", value: String(count), inline: true }]
      })]
    });
  }
};
