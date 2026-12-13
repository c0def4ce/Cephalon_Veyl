import { SlashCommandBuilder } from "discord.js";
import { veylEmbed } from "../../core/embeds.js";

export default {
  data: new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check the CEPHALON VEYL relay connection."),

  async execute(interaction) {
    const latency = interaction.client.ws.ping;
    const latencyText = latency >= 0 ? `${Math.round(latency)} ms` : "Unavailable";

    await interaction.reply({
      embeds: [veylEmbed({
        title: "RELAY ONLINE",
        description: "Cephalon link is stable.",
        fields: [{ name: "GATEWAY LATENCY", value: latencyText, inline: true }]
      })]
    });
  }
};
