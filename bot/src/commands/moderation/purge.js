import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { PURGE_MAX_AGE_MS } from "../../modules/moderation/policy.js";
import { checkChannelAction, fail, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

const SCAN_LIMIT = 100;

export default {
  data: new SlashCommandBuilder()
    .setName("purge")
    .setDescription("Delete recent messages from this channel.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption(option => option
      .setName("amount")
      .setDescription("How many messages to delete, from the latest 100 scanned.")
      .setRequired(true)
      .setMinValue(1)
      .setMaxValue(SCAN_LIMIT))
    .addUserOption(option => option.setName("user").setDescription("Only delete messages from this user.")),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    const channel = interaction.channel;
    const problem = checkChannelAction(actors, channel, PermissionFlagsBits.ManageMessages);
    if (problem) return fail(interaction, problem);

    const amount = interaction.options.getInteger("amount", true);
    const user = interaction.options.getUser("user");
    const cutoff = Date.now() - PURGE_MAX_AGE_MS;

    const scanned = await channel.messages.fetch({ limit: SCAN_LIMIT });
    const selected = [...scanned.values()]
      .filter(message => message.createdTimestamp > cutoff)
      .filter(message => !user || message.author.id === user.id)
      .slice(0, amount);
    if (selected.length === 0) {
      return fail(interaction, "No matching messages from the latest 100 are less than 14 days old.");
    }

    const deleted = await channel.bulkDelete(selected, true);
    const caseNumber = await recordCase(context, actors.guild, {
      action: "purge", targetId: channel.id, targetText: `<#${channel.id}>`, moderatorId: interaction.user.id,
      details: { deleted: deleted.size, scanned: scanned.size, userId: user?.id ?? null }
    });

    return succeed(interaction, {
      title: "MESSAGES PURGED",
      description: `Deleted ${deleted.size} message(s) in <#${channel.id}>. Case #${caseNumber}.`
    });
  }
};
