import { InteractionContextType, SlashCommandBuilder, PermissionFlagsBits } from "discord.js";
import { errorEmbed, veylEmbed } from "../../core/embeds.js";
import { checkAdminRole, resolveActors, ensureVeylCategory } from "../../modules/moderation/shared.js";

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
        embeds: [veylEmbed({
          title: "CEPHALON VEYL // ANNOUNCE",
          description: `**${interaction.user.username}** issued an announcement:`,
          fields: [{ name: "MESSAGE", value: message, inline: false }],
          timestamp: new Date()
        })]
      });
      return interaction.editReply({ embeds: [veylEmbed({ title: "ANNOUNCEMENT SENT", description: `Message sent to ${channel}.` })] });
    } catch (err) {
      context.logger.warn("Announce failed", { error: err });
      return interaction.editReply({ embeds: [errorEmbed("Failed to send message to the selected channel.")] });
    }
  },

  /** Organize CEPHALON VEYL category channels */
  async organizeVeylCategory(interaction, context) {
    await interaction.deferReply();
    const actors = await resolveActors(interaction);

    // Check admin/founder role
    const adminCheck = checkAdminRole(actors);
    if (adminCheck) return interaction.editReply({ embeds: [errorEmbed(adminCheck)] });

    const guild = interaction.guild;
    const category = await ensureVeylCategory(guild);
    if (!category) {
      return interaction.editReply({ embeds: [errorEmbed("Failed to create CEPHALON VEYL category. Check logs.")] });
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
      embeds: [veylEmbed({
        title: "CEPHALON VEYL // CATEGORY ORGANIZED",
        description: `CEPHALON VEYL category created/verified with 11 channels.`,
        fields: [
          { name: "CATEGORY", value: category.name, inline: true },
          { name: "CHANNELS", value: Object.keys(results).join(", "), inline: false }
        ],
        timestamp: new Date()
      })]
    });
  }
};