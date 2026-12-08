import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { REASON_MAX_LENGTH } from "../../modules/moderation/policy.js";
import { checkMemberAction, fail, fetchMember, reasonFor, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("kick")
    .setDescription("Remove a member from the server. They can rejoin.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption(option => option.setName("user").setDescription("Member to kick.").setRequired(true))
    .addStringOption(option => option.setName("reason").setDescription("Why the member is removed.").setMaxLength(REASON_MAX_LENGTH)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    const user = interaction.options.getUser("user", true);
    const member = await fetchMember(actors.guild, user.id);
    const verdict = checkMemberAction(actors, {
      targetId: user.id, member, permission: PermissionFlagsBits.KickMembers, botPermission: PermissionFlagsBits.KickMembers
    });
    if (!verdict.ok) return fail(interaction, verdict.message);
    if (!member) return fail(interaction, "That user is not a member of this server.");

    const reason = interaction.options.getString("reason");
    await member.kick(reasonFor(interaction, reason));
    const caseNumber = await recordCase(context, actors.guild, {
      action: "kick", targetId: user.id, targetText: `<@${user.id}>`, moderatorId: interaction.user.id, reason
    });

    return succeed(interaction, {
      title: "MEMBER KICKED",
      description: `<@${user.id}> was removed from the server. Case #${caseNumber}.`
    });
  }
};
