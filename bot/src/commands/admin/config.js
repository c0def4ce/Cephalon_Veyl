import {
  ChannelType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder
} from "discord.js";
import { errorEmbed, veylEmbed, WARNING_COLOUR } from "../../core/embeds.js";
import { getLogChannelId, setLogChannelId } from "../../core/guild-settings.js";

const REQUIRED_BOT_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks
];

export default {
  data: new SlashCommandBuilder()
    .setName("config")
    .setDescription("View or change CEPHALON VEYL settings for this server.")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub => sub
      .setName("show")
      .setDescription("Show this server's CEPHALON VEYL settings."))
    .addSubcommand(sub => sub
      .setName("logchannel")
      .setDescription("Set or clear the channel used for moderation logs.")
      .addChannelOption(option => option
        .setName("channel")
        .setDescription("Text channel for logs. Leave empty to clear.")
        .addChannelTypes(ChannelType.GuildText))),

  async execute(interaction, context) {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      await interaction.reply({
        embeds: [errorEmbed("You need the Manage Server permission to change CEPHALON VEYL settings.")],
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const guild = interaction.guild;
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "show") {
      const logChannelId = getLogChannelId(context.repositories.guilds, guild.id);
      await interaction.reply({
        embeds: [veylEmbed({
          title: "SERVER CONFIGURATION",
          fields: [
            { name: "MODERATION LOG CHANNEL", value: logChannelId ? `<#${logChannelId}>` : "Not set", inline: false }
          ]
        })],
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (subcommand === "logchannel") {
      const channel = interaction.options.getChannel("channel");

      if (!channel) {
        setLogChannelId(context.repositories.guilds, guild.id, null);
        context.logger.info("Moderation log channel cleared", { guildId: guild.id, by: interaction.user.id });
        await interaction.reply({
          embeds: [veylEmbed({ title: "SETTINGS SAVED", description: "Moderation log channel cleared." })],
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      const botMember = guild.members.me;
      const botPermissions = botMember ? channel.permissionsFor(botMember) : null;
      const missing = REQUIRED_BOT_PERMISSIONS.filter(flag => !botPermissions?.has(flag));
      if (missing.length > 0) {
        await interaction.reply({
          embeds: [veylEmbed({
            title: "CHANNEL NOT USABLE",
            description: `CEPHALON VEYL needs View Channel, Send Messages and Embed Links in <#${channel.id}> before it can log there.`,
            colour: WARNING_COLOUR
          })],
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      setLogChannelId(context.repositories.guilds, guild.id, channel.id);
      context.logger.info("Moderation log channel set", { guildId: guild.id, channelId: channel.id, by: interaction.user.id });
      await interaction.reply({
        embeds: [veylEmbed({ title: "SETTINGS SAVED", description: `Moderation logs will be sent to <#${channel.id}>.` })],
        flags: MessageFlags.Ephemeral
      });
    }
  }
};
