import { InteractionContextType, SlashCommandBuilder } from "discord.js";
import { ordisEmbed } from "../../core/embeds.js";
import { discordTimestamp, truncate } from "../../core/format.js";

export default {
  data: new SlashCommandBuilder()
    .setName("userinfo")
    .setDescription("Show information about a user.")
    .setContexts([InteractionContextType.Guild])
    .addUserOption(option => option
      .setName("user")
      .setDescription("The user to inspect. Defaults to you.")),

  async execute(interaction) {
    const user = interaction.options.getUser("user") ?? interaction.user;
    const member = interaction.options.getMember("user")
      ?? await interaction.guild.members.fetch(user.id).catch(() => null);

    const roles = member
      ? member.roles.cache.filter(role => role.id !== interaction.guild.id).sort((a, b) => b.position - a.position).map(role => `<@&${role.id}>`)
      : [];

    const timedOut = member?.communicationDisabledUntil && member.communicationDisabledUntil > new Date();

    await interaction.reply({
      embeds: [ordisEmbed({
        title: user.username.toUpperCase(),
        thumbnail: user.displayAvatarURL({ size: 256 }),
        fields: [
          { name: "USER ID", value: user.id, inline: true },
          { name: "BOT", value: user.bot ? "Yes" : "No", inline: true },
          { name: "TIMED OUT", value: timedOut ? `Until ${discordTimestamp(member.communicationDisabledUntil, "R")}` : "No", inline: true },
          { name: "ACCOUNT CREATED", value: discordTimestamp(user.createdAt), inline: false },
          { name: "JOINED SERVER", value: member?.joinedAt ? discordTimestamp(member.joinedAt) : "Not a member of this server", inline: false },
          { name: `ROLES (${roles.length})`, value: truncate(roles.join(" ") || "None"), inline: false }
        ]
      })]
    });
  }
};
