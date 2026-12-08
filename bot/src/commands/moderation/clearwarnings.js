import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { checkMemberAction, fail, fetchMember, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("clearwarnings")
    .setDescription("Clear a member's active warnings. History is kept.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(option => option.setName("user").setDescription("Member whose warnings to clear.").setRequired(true)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    const user = interaction.options.getUser("user", true);
    const member = await fetchMember(actors.guild, user.id);
    const verdict = checkMemberAction(actors, { targetId: user.id, member, permission: PermissionFlagsBits.ModerateMembers });
    if (!verdict.ok) return fail(interaction, verdict.message);

    const cleared = context.repositories.moderation.clearActiveWarnings(actors.guild.id, user.id);
    const caseNumber = await recordCase(context, actors.guild, {
      action: "clearwarnings", targetId: user.id, targetText: `<@${user.id}>`, moderatorId: interaction.user.id,
      details: { cleared }
    });

    return succeed(interaction, {
      title: "WARNINGS CLEARED",
      description: `Cleared ${cleared} active warning(s) for <@${user.id}>. Case #${caseNumber}.`
    });
  }
};
