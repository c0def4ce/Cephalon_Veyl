import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { discordTimestamp } from "../../core/format.js";
import { parseDuration, REASON_MAX_LENGTH, TIMEOUT_MAX_MS } from "../../modules/moderation/policy.js";
import { checkMemberAction, fail, fetchMember, reasonFor, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("timeout")
    .setDescription("Temporarily stop a member from chatting.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(option => option.setName("user").setDescription("Member to time out.").setRequired(true))
    .addStringOption(option => option.setName("duration").setDescription("For example 10m, 2h or 3d. Maximum 28d.").setRequired(true))
    .addStringOption(option => option.setName("reason").setDescription("Why the timeout is applied.").setMaxLength(REASON_MAX_LENGTH)),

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

    const durationMs = parseDuration(interaction.options.getString("duration", true));
    if (durationMs === null || durationMs > TIMEOUT_MAX_MS) {
      return fail(interaction, "Duration must look like 10m, 2h or 3d, and cannot exceed 28d.");
    }

    const reason = interaction.options.getString("reason");
    await member.timeout(durationMs, reasonFor(interaction, reason));
    const until = new Date(Date.now() + durationMs);
    const caseNumber = await recordCase(context, actors.guild, {
      action: "timeout", targetId: user.id, targetText: `<@${user.id}>`, moderatorId: interaction.user.id, reason,
      details: { until: until.toISOString() }
    });

    return succeed(interaction, {
      title: "TIMEOUT APPLIED",
      description: `<@${user.id}> is timed out until ${discordTimestamp(until)}. Case #${caseNumber}.`
    });
  }
};
