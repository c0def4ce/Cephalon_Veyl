import { InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { ordisEmbed } from "../../core/embeds.js";
import { discordTimestamp, truncate } from "../../core/format.js";
import { fail, resolveActors } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("warnings")
    .setDescription("List a member's active warnings.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(option => option.setName("user").setDescription("Member to check.").setRequired(true)),

  async execute(interaction, context) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const actors = await resolveActors(interaction);
    if (!actors.moderator.permissions.has(PermissionFlagsBits.ModerateMembers)) {
      return fail(interaction, "You do not have the permission needed for this action.");
    }
    const user = interaction.options.getUser("user", true);

    const warnings = context.repositories.moderation.listActiveWarnings(actors.guild.id, user.id);
    const total = context.repositories.moderation.countActiveWarnings(actors.guild.id, user.id);
    const lines = warnings.map(w => `**#${w.id}** · ${discordTimestamp(new Date(w.created_at), "d")} · <@${w.moderator_id}>\n${w.reason}`);

    await interaction.editReply({
      embeds: [ordisEmbed({
        title: `WARNINGS // ${user.username.toUpperCase()}`,
        description: total === 0
          ? "No active warnings."
          : truncate(`${total} active warning(s). Showing the latest ${warnings.length}.\n\n${lines.join("\n\n")}`, 4000)
      })]
    });
  }
};
