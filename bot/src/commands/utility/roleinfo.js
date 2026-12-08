import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { ordisEmbed } from "../../core/embeds.js";
import { discordTimestamp } from "../../core/format.js";

export default {
  data: new SlashCommandBuilder()
    .setName("roleinfo")
    .setDescription("Show information about a role.")
    .setContexts([InteractionContextType.Guild])
    .addRoleOption(option => option
      .setName("role")
      .setDescription("The role to inspect.")
      .setRequired(true)),

  async execute(interaction) {
    const role = interaction.options.getRole("role", true);
    const permissions = role.permissions;
    const isAdmin = permissions.has(PermissionFlagsBits.Administrator);

    await interaction.reply({
      embeds: [ordisEmbed({
        title: role.name.toUpperCase(),
        colour: role.color || undefined,
        fields: [
          { name: "ROLE ID", value: role.id, inline: true },
          { name: "COLOUR", value: role.hexColor, inline: true },
          { name: "POSITION", value: String(role.position), inline: true },
          { name: "MENTIONABLE", value: role.mentionable ? "Yes" : "No", inline: true },
          { name: "DISPLAYED SEPARATELY", value: role.hoist ? "Yes" : "No", inline: true },
          { name: "MANAGED BY INTEGRATION", value: role.managed ? "Yes" : "No", inline: true },
          { name: "ADMINISTRATOR", value: isAdmin ? "Yes" : "No", inline: true },
          { name: "PERMISSIONS GRANTED", value: String(permissions.toArray().length), inline: true },
          { name: "CREATED", value: discordTimestamp(role.createdAt), inline: false }
        ]
      })]
    });
  }
};
