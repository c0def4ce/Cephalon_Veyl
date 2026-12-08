import { ChannelType, InteractionContextType, SlashCommandBuilder } from "discord.js";
import { ordisEmbed } from "../../core/embeds.js";
import { discordTimestamp, truncate } from "../../core/format.js";

const TYPE_LABELS = {
  [ChannelType.GuildText]: "Text",
  [ChannelType.GuildVoice]: "Voice",
  [ChannelType.GuildAnnouncement]: "Announcement",
  [ChannelType.GuildForum]: "Forum",
  [ChannelType.GuildStageVoice]: "Stage",
  [ChannelType.GuildCategory]: "Category",
  [ChannelType.PublicThread]: "Public thread",
  [ChannelType.PrivateThread]: "Private thread"
};

export default {
  data: new SlashCommandBuilder()
    .setName("channelinfo")
    .setDescription("Show information about a channel.")
    .setContexts([InteractionContextType.Guild])
    .addChannelOption(option => option
      .setName("channel")
      .setDescription("The channel to inspect. Defaults to this channel.")),

  async execute(interaction) {
    const channel = interaction.options.getChannel("channel") ?? interaction.channel;

    const fields = [
      { name: "CHANNEL ID", value: channel.id, inline: true },
      { name: "TYPE", value: TYPE_LABELS[channel.type] ?? "Other", inline: true },
      { name: "CATEGORY", value: channel.parent?.name ?? "None", inline: true },
      { name: "CREATED", value: discordTimestamp(channel.createdAt), inline: false }
    ];
    if ("nsfw" in channel) {
      fields.push({ name: "NSFW", value: channel.nsfw ? "Yes" : "No", inline: true });
    }
    if ("topic" in channel) {
      fields.push({ name: "TOPIC", value: truncate(channel.topic || "None", 1024), inline: false });
    }

    await interaction.reply({
      embeds: [ordisEmbed({
        title: `#${channel.name ?? "unknown"}`.toUpperCase(),
        fields
      })]
    });
  }
};
