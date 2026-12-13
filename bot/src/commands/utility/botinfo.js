import { SlashCommandBuilder, version as discordJsVersion } from "discord.js";
import { veylEmbed } from "../../core/embeds.js";
import { formatDuration } from "../../core/format.js";

export default {
  data: new SlashCommandBuilder()
    .setName("botinfo")
    .setDescription("Show CEPHALON VEYL runtime information."),

  async execute(interaction, context) {
    const client = interaction.client;

    await interaction.reply({
      embeds: [veylEmbed({
        title: "CEPHALON VEYL // SYSTEM STATUS",
        fields: [
          { name: "SERVERS", value: String(client.guilds.cache.size), inline: true },
          { name: "COMMANDS", value: String(client.commands.size), inline: true },
          { name: "UPTIME", value: formatDuration(client.uptime), inline: true },
          { name: "GATEWAY LATENCY", value: client.ws.ping >= 0 ? `${Math.round(client.ws.ping)} ms` : "Unavailable", inline: true },
          { name: "NODE.JS", value: process.version, inline: true },
          { name: "DISCORD.JS", value: discordJsVersion, inline: true }
        ]
      })]
    });
  }
};
