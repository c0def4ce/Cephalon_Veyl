import { MessageFlags } from "discord.js";
import { errorEmbed } from "../core/embeds.js";

export default {
  name: "interactionCreate",

  async execute(context, interaction) {
    if (interaction.isAutocomplete()) {
      const command = interaction.client.commands.get(interaction.commandName);
      if (!command?.autocomplete) return;
      try {
        await command.autocomplete(interaction, context);
      } catch (error) {
        context.logger.warn("Autocomplete failed", { command: interaction.commandName, error });
        await interaction.respond([]).catch(() => {});
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    const command = interaction.client.commands.get(interaction.commandName);
    if (!command) {
      context.logger.warn("Received unregistered command", { command: interaction.commandName });
      return;
    }

    try {
      await command.execute(interaction, context);
    } catch (error) {
      context.logger.error("Command failed", {
        command: interaction.commandName,
        guildId: interaction.guildId,
        error
      });

      const payload = {
        embeds: [errorEmbed("CEPHALON VEYL could not complete that request. The fault has been logged.")],
        flags: MessageFlags.Ephemeral
      };
      try {
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp(payload);
        } else {
          await interaction.reply(payload);
        }
      } catch (replyError) {
        context.logger.error("Could not send command error reply", { error: replyError });
      }
    }
  }
};
