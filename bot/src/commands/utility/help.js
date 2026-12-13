import { SlashCommandBuilder } from "discord.js";
import { veylEmbed } from "../../core/embeds.js";
import { truncate } from "../../core/format.js";

export function groupCommandsByModule(commands) {
  const groups = new Map();
  for (const command of commands.values()) {
    const moduleName = command.module ?? "other";
    if (!groups.has(moduleName)) groups.set(moduleName, []);
    groups.get(moduleName).push(`\`/${command.data.name}\` — ${command.data.description}`);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export default {
  data: new SlashCommandBuilder()
    .setName("help")
    .setDescription("List CEPHALON VEYL commands."),

  async execute(interaction) {
    const groups = groupCommandsByModule(interaction.client.commands);

    await interaction.reply({
      embeds: [veylEmbed({
        title: "CEPHALON VEYL // COMMAND INDEX",
        description: "Available commands, grouped by module.",
        fields: groups.map(([moduleName, lines]) => ({
          name: moduleName.toUpperCase(),
          value: truncate(lines.join("\n")),
          inline: false
        }))
      })]
    });
  }
};
