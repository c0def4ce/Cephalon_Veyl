import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { REASON_MAX_LENGTH } from "../../modules/moderation/policy.js";
import { checkMemberAction, fail, fetchMember, reasonFor, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("untimeout")
    .setDescription("Remove a member's timeout.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(option => option.setName("user").setDescription("Member to release.").setRequired(true))
    .addStringOption(option => option.setName("reason").setDescription("Why the timeout is removed.").setMaxLength(REASON_MAX_LENGTH)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    const user = interaction.options.getUser("user", true);
    const member = await fetchMember(actors.guild, user.id);
    const verdict = checkMemberAction(actors, {
      targetId: user.id, member, permission: PermissionFlagsBits.ModerateMembers, botPermission: PermissionFlagsBits.ModerateMembers
    });
    if (!verdict.ok) return fail(interaction, verdict.message);
    if (!member) return fail(interaction, "That user is not a member of this server.");
    if (!member.isCommunicationDisabled()) return fail(interaction, "That member is not currently timed out.");

    const reason = interaction.options.getString("reason");
    await member.timeout(null, reasonFor(interaction, reason));
    const caseNumber = await recordCase(context, actors.guild, {
      action: "untimeout", targetId: user.id, targetText: `<@${user.id}>`, moderatorId: interaction.user.id, reason
    });

    return succeed(interaction, {
      title: "TIMEOUT REMOVED",
      description: `<@${user.id}> can chat again. Case #${caseNumber}.`
    });
  }
};
