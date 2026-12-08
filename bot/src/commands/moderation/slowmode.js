import { ChannelType, InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";
import { checkChannelAction, fail, recordCase, resolveActors, succeed } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("slowmode")
    .setDescription("Set the message cooldown for a channel.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addIntegerOption(option => option
      .setName("seconds")
      .setDescription("Cooldown in seconds. 0 turns slowmode off.")
      .setRequired(true)
      .setMinValue(0)
      .setMaxValue(21600))
    .addChannelOption(option => option
      .setName("channel")
      .setDescription("Channel to change. Defaults to this channel.")
      .addChannelTypes(ChannelType.GuildText)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);
    const channel = interaction.options.getChannel("channel") ?? interaction.channel;
    const problem = checkChannelAction(actors, channel, PermissionFlagsBits.ManageChannels);
    if (problem) return fail(interaction, problem);

    const seconds = interaction.options.getInteger("seconds", true);
    await channel.setRateLimitPerUser(seconds, `Slowmode ${seconds}s · by ${interaction.user.username}`);
    const caseNumber = await recordCase(context, actors.guild, {
      action: "slowmode", targetId: channel.id, targetText: `<#${channel.id}>`, moderatorId: interaction.user.id,
      details: { seconds }
    });

    return succeed(interaction, {
      title: "SLOWMODE UPDATED",
      description: seconds === 0
        ? `Slowmode is off in <#${channel.id}>. Case #${caseNumber}.`
        : `Slowmode in <#${channel.id}> is ${seconds} second(s). Case #${caseNumber}.`
    });
  }
};
