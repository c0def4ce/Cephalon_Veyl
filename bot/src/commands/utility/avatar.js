import { InteractionContextType, SlashCommandBuilder } from "discord.js";
import { ordisEmbed } from "../../core/embeds.js";

export default {
  data: new SlashCommandBuilder()
    .setName("avatar")
    .setDescription("Show a user's avatar.")
    .setContexts([InteractionContextType.Guild])
    .addUserOption(option => option
      .setName("user")
      .setDescription("The user whose avatar to show. Defaults to you.")),

  async execute(interaction) {
    const user = interaction.options.getUser("user") ?? interaction.user;
    const url = user.displayAvatarURL({ size: 1024 });

    await interaction.reply({
      embeds: [ordisEmbed({
        title: `${user.username.toUpperCase()} // AVATAR`,
        description: `[Open full size](${url})`,
        image: url
      })]
    });
  }
};
