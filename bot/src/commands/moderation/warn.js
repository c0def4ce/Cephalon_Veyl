import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { REASON_MAX_LENGTH } from "../../modules/moderation/policy.js";
import { checkMemberAction, fail, fetchMember, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("warn")
    .setDescription("Record a warning against a member.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(option => option.setName("user").setDescription("Member to warn.").setRequired(true))
    .addStringOption(option => option.setName("reason").setDescription("Why the warning is given.").setRequired(true).setMaxLength(REASON_MAX_LENGTH)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    const user = interaction.options.getUser("user", true);
    const member = await fetchMember(actors.guild, user.id);
    const verdict = checkMemberAction(actors, { targetId: user.id, member, permission: PermissionFlagsBits.ModerateMembers });
    if (!verdict.ok) return fail(interaction, verdict.message);

    const reason = interaction.options.getString("reason", true);
    context.repositories.moderation.addWarning({ guildId: actors.guild.id, userId: user.id, moderatorId: interaction.user.id, reason });
    const total = context.repositories.moderation.countActiveWarnings(actors.guild.id, user.id);
    const caseNumber = await recordCase(context, actors.guild, {
      action: "warn", targetId: user.id, targetText: `<@${user.id}>`, moderatorId: interaction.user.id, reason
    });

    return succeed(interaction, {
      title: "WARNING RECORDED",
      description: `<@${user.id}> has been warned. Case #${caseNumber}.`,
      fields: [{ name: "ACTIVE WARNINGS", value: String(total), inline: true }, { name: "REASON", value: reason, inline: false }]
    });
  }
};
