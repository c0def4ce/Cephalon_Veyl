import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { REASON_MAX_LENGTH } from "../../modules/moderation/policy.js";
import { checkMemberAction, fail, fetchMember, reasonFor, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("ban")
    .setDescription("Ban a user from the server, whether or not they are a member.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption(option => option.setName("user").setDescription("User to ban.").setRequired(true))
    .addStringOption(option => option.setName("reason").setDescription("Why the user is banned.").setMaxLength(REASON_MAX_LENGTH))
    .addIntegerOption(option => option
      .setName("delete_days")
      .setDescription("Days of recent messages to delete (0 to 7).")
      .setMinValue(0)
      .setMaxValue(7)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    const user = interaction.options.getUser("user", true);
    const member = await fetchMember(actors.guild, user.id);
    const verdict = checkMemberAction(actors, {
      targetId: user.id, member, permission: PermissionFlagsBits.BanMembers, botPermission: PermissionFlagsBits.BanMembers
    });
    if (!verdict.ok) return fail(interaction, verdict.message);

    const reason = interaction.options.getString("reason");
    const deleteDays = interaction.options.getInteger("delete_days") ?? 0;
    await actors.guild.members.ban(user.id, {
      reason: reasonFor(interaction, reason),
      deleteMessageSeconds: deleteDays * 24 * 60 * 60
    });
    const caseNumber = await recordCase(context, actors.guild, {
      action: "ban", targetId: user.id, targetText: `<@${user.id}>`, moderatorId: interaction.user.id, reason,
      details: { deleteDays }
    });

    return succeed(interaction, {
      title: "USER BANNED",
      description: `<@${user.id}> is banned. Case #${caseNumber}.`
    });
  }
};
