import { ChannelType, InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { checkChannelAction, fail, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("unlock")
    .setDescription("Restore the default send permission for @everyone in a channel.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption(option => option
      .setName("channel")
      .setDescription("Channel to unlock. Defaults to this channel.")
      .addChannelTypes(ChannelType.GuildText)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    const channel = interaction.options.getChannel("channel") ?? interaction.channel;
    const problem = checkChannelAction(actors, channel, PermissionFlagsBits.ManageChannels);
    if (problem) return fail(interaction, problem);

    await channel.permissionOverwrites.edit(actors.guild.roles.everyone, { SendMessages: null }, { reason: `Unlock · by ${interaction.user.username}` });
    const caseNumber = await recordCase(context, actors.guild, {
      action: "unlock", targetId: channel.id, targetText: `<#${channel.id}>`, moderatorId: interaction.user.id
    });

    return succeed(interaction, {
      title: "CHANNEL UNLOCKED",
      description: `<#${channel.id}> uses its default send permissions again. Case #${caseNumber}.`
    });
  }
};
