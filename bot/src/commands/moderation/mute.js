import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { REASON_MAX_LENGTH } from "../../modules/moderation/policy.js";
import { checkMemberAction, fail, fetchMember, reasonFor, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("mute")
    .setDescription("Server-mute a member who is in a voice channel.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.MuteMembers)
    .addUserOption(option => option.setName("user").setDescription("Member to mute.").setRequired(true))
    .addStringOption(option => option.setName("reason").setDescription("Why the member is muted.").setMaxLength(REASON_MAX_LENGTH)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    const user = interaction.options.getUser("user", true);
    const member = await fetchMember(actors.guild, user.id);
    const verdict = checkMemberAction(actors, {
      targetId: user.id, member, permission: PermissionFlagsBits.MuteMembers, botPermission: PermissionFlagsBits.MuteMembers
    });
    if (!verdict.ok) return fail(interaction, verdict.message);
    if (!member) return fail(interaction, "That user is not a member of this server.");
    if (!member.voice.channelId) return fail(interaction, "That member is not in a voice channel. Voice mute only applies to members in voice.");

    const reason = interaction.options.getString("reason");
    if (member.voice.serverMute) return fail(interaction, "That member is already server-muted.");
    await member.voice.setMute(true, reasonFor(interaction, reason));
    const caseNumber = await recordCase(context, actors.guild, {
      action: "mute", targetId: user.id, targetText: `<@${user.id}>`, moderatorId: interaction.user.id, reason
    });

    return succeed(interaction, {
      title: "MEMBER MUTED",
      description: `<@${user.id}> is server-muted in voice. Case #${caseNumber}.`
    });
  }
};
