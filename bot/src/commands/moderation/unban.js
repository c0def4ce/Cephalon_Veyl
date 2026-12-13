import { InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { REASON_MAX_LENGTH } from "../../modules/moderation/policy.js";
import { fail, reasonFor, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

const SNOWFLAKE = /^\d{17,20}$/;

export default {
  data: new SlashCommandBuilder()
    .setName("unban")
    .setDescription("Lift a ban using the user's ID.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption(option => option.setName("user_id").setDescription("Discord ID of the banned user.").setRequired(true))
    .addStringOption(option => option.setName("reason").setDescription("Why the ban is lifted.").setMaxLength(REASON_MAX_LENGTH)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    if (!actors.moderator.permissions.has(PermissionFlagsBits.BanMembers)) {
      return fail(interaction, "You do not have the permission needed for this action.");
    }
    if (!actors.bot.permissions.has(PermissionFlagsBits.BanMembers)) {
      return fail(interaction, "CEPHALON VEYL lacks the Discord permission needed for this action.");
    }

    const userId = interaction.options.getString("user_id", true).trim();
    if (!SNOWFLAKE.test(userId)) return fail(interaction, "User ID must be a numeric Discord ID.");

    const ban = await actors.guild.bans.fetch(userId).catch(() => null);
    if (!ban) return fail(interaction, "That user is not banned from this server.");

    const reason = interaction.options.getString("reason");
    await actors.guild.bans.remove(userId, reasonFor(interaction, reason));
    const caseNumber = await recordCase(context, actors.guild, {
      action: "unban", targetId: userId, targetText: `<@${userId}>`, moderatorId: interaction.user.id, reason
    });

    return succeed(interaction, {
      title: "BAN LIFTED",
      description: `<@${userId}> can rejoin the server. Case #${caseNumber}.`
    });
  }
};
