import { InteractionContextType, SlashCommandBuilder, PermissionFlagsBits } from "discord.js";
import { errorEmbed, ordisEmbed } from "../../core/embeds.js";
import { checkAdminRole, resolveActors, ensureOrdislCategory } from "../../modules/moderation/shared.js";

export default {
  data: new SlashCommandBuilder()
    .setName("announce")
    .setDescription("Send a message to a channel (Admin/Founder only)")
    .setContexts([InteractionContextType.Guild])
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption(option => option.setName("channel").setDescription("Channel to send the message to").setRequired(true))
    .addStringOption(option => option.setName("message").setDescription("Message to send").setRequired(true)),

  async execute(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);

    // Check admin/founder role
    const adminCheck = checkAdminRole(actors);
    if (adminCheck) return interaction.editReply({ embeds: [errorEmbed(adminCheck)] });

    const channel = interaction.options.getChannel("channel", true);
    const message = interaction.options.getString("message", true);

    try {
      await channel.send({
        allowedMentions: { parse: [] },
        embeds: [ordisEmbed({
          title: "ORDIS // ANNOUNCE",
          description: `**${interaction.user.username}** issued an announcement:`,
          fields: [{ name: "MESSAGE", value: message, inline: false }],
          timestamp: new Date()
        })]
      });
      return interaction.editReply({ embeds: [ordisEmbed({ title: "ANNOUNCEMENT SENT", description: `Message sent to ${channel}.` })] });
    } catch (err) {
      context.logger.warn("Announce failed", { error: err });
      return interaction.editReply({ embeds: [errorEmbed("Failed to send message to the selected channel.")] });
    }
  },

  /** Organize ORDIS category channels */
  async organizeOrdislCategory(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);

    // Check admin/founder role
    const adminCheck = checkAdminRole(actors);
    if (adminCheck) return interaction.editReply({ embeds: [errorEmbed(adminCheck)] });

    const guild = interaction.guild;
    const category = await ensureOrdislCategory(guild);
    if (!category) {
      return interaction.editReply({ embeds: [errorEmbed("Failed to create ORDIS category. Check logs.")] });
    }

    const channelNames = [
      "trading", "liches", "riven", "price-check",
      "builds", "alerts", "void-fissures", "arbitration",
      "invasions", "sorties", "archon-hunt"
    ];

    const results = {};
    for (const chName of channelNames) {
      const channel = category.channels.cache.find(c => c.name === chName);
      results[chName] = {
        name: channel.name,
        id: channel.id,
        type: channel.type,
        position: channel.position,
        topic: channel.topic
      };
    }

    return interaction.editReply({
      embeds: [ordisEmbed({
        title: "ORDIS // CATEGORY ORGANIZED",
        description: `ORDIS category created/verified with 11 channels.`,
        fields: [
          { name: "CATEGORY", value: category.name, inline: true },
          { name: "CHANNELS", value: Object.keys(results).join(", "), inline: false }
        ],
        timestamp: new Date()
      })]
    });
  }
};