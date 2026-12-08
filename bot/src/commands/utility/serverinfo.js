import { InteractionContextType, SlashCommandBuilder } from "discord.js";
import { ordisEmbed } from "../../core/embeds.js";
import { discordTimestamp } from "../../core/format.js";

export default {
  data: new SlashCommandBuilder()
    .setName("serverinfo")
    .setDescription("Show information about this server.")
    .setContexts([InteractionContextType.Guild]),

  async execute(interaction) {
    const guild = interaction.guild;
    const owner = await guild.fetchOwner().catch(() => null);

    await interaction.reply({
      embeds: [ordisEmbed({
        title: guild.name.toUpperCase(),
        thumbnail: guild.iconURL({ size: 256 }),
        fields: [
          { name: "SERVER ID", value: guild.id, inline: true },
          { name: "OWNER", value: owner ? `<@${owner.id}>` : `<@${guild.ownerId}>`, inline: true },
          { name: "MEMBERS", value: String(guild.memberCount), inline: true },
          { name: "CHANNELS", value: String(guild.channels.cache.size), inline: true },
          { name: "ROLES", value: String(guild.roles.cache.size), inline: true },
          { name: "BOOST TIER", value: String(guild.premiumTier), inline: true },
          { name: "CREATED", value: discordTimestamp(guild.createdAt), inline: false }
        ]
      })]
    });
  }
};
