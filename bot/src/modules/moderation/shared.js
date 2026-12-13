import { errorEmbed, veylEmbed } from "../../core/embeds.js";
import { getLogChannelId } from "../../core/guild-settings.js";
import { discordTimestamp } from "../../core/format.js";
import { evaluateModeration } from "./policy.js";

export async function resolveActors(interaction) {
  const guild = interaction.guild;
  const moderator = await guild.members.fetch(interaction.user.id);
  const bot = await guild.members.fetchMe();
  return { guild, moderator, bot };
}

export async function fetchMember(guild, userId) {
  return guild.members.fetch(userId).catch(() => null);
}

export function checkMemberAction(actors, { targetId, member, permission, botPermission = null }) {
  return evaluateModeration({
    moderatorId: actors.moderator.id,
    moderatorTop: actors.moderator.roles.highest.position,
    moderatorHasPermission: actors.moderator.permissions.has(permission),
    botId: actors.bot.id,
    botTop: actors.bot.roles.highest.position,
    botHasPermission: botPermission ? actors.bot.permissions.has(botPermission) : null,
    ownerId: actors.guild.ownerId,
    targetId,
    targetTop: member ? member.roles.highest.position : null
  });
}

export function checkChannelAction(actors, channel, permission) {
  if (!channel || typeof channel.permissionsFor !== "function") return "That channel is not available.";
  const moderatorPermissions = channel.permissionsFor(actors.moderator);
  const botPermissions = channel.permissionsFor(actors.bot);
  if (!moderatorPermissions?.has(permission)) return "You do not have permission to manage that channel.";
  if (!botPermissions?.has(permission)) return "CEPHALON VEYL is missing the required permission in that channel.";
  return null;
}

export function checkAdminRole(actors) {  const adminRole = actors.guild.roles.cache.find(r => r.name.toLowerCase() === "admin");
  const founderRole = actors.guild.roles.cache.find(r => r.name.toLowerCase() === "founder");
  const hasAdmin = actors.moderator.roles.cache.has(adminRole?.id ?? "");
  const hasFounder = actors.moderator.roles.cache.has(founderRole?.id ?? "");
  return hasAdmin || hasFounder ? null : "You need the Admin or Founder role to use this command.";
}

export async function recordCase(context, guild, { action, targetId, targetText, moderatorId, reason = null, details = null }) {
  const caseNumber = context.repositories.moderation.addCase({ guildId: guild.id, action, targetId, moderatorId, reason, details });

  const logChannelId = getLogChannelId(context.repositories.guilds, guild.id);
  if (logChannelId) {
    const channel = await guild.channels.fetch(logChannelId).catch(() => null);
    if (channel?.isTextBased()) {
      await channel.send({
        allowedMentions: { parse: [] },
        embeds: [veylEmbed({
          title: `CASE ${caseNumber} // ${action.toUpperCase()}`,
          fields: [
            { name: "TARGET", value: targetText, inline: true },
            { name: "MODERATOR", value: `<@${moderatorId}>`, inline: true },
            { name: "REASON", value: reason || "No reason given", inline: false },
            { name: "TIME", value: discordTimestamp(new Date()), inline: false }
          ]
        })]
      }).catch(error => context.logger.warn("Could not post moderation log", { guildId: guild.id, error }));
    } else {
      context.logger.warn("Moderation log channel unavailable", { guildId: guild.id, channelId: logChannelId });
    }
  }

  return caseNumber;
}

const NO_MENTIONS = { parse: [] };

export function succeed(interaction, { title, description, fields = [] }) {
  return interaction.editReply({ allowedMentions: NO_MENTIONS, embeds: [veylEmbed({ title, description, fields })] });
}

export function fail(interaction, message) {
  return interaction.editReply({ allowedMentions: NO_MENTIONS, embeds: [errorEmbed(message)] });
}

export function reasonFor(interaction, reason) {
  return `${reason || "No reason given"} · by ${interaction.user.username}`;
}

/** Ensure CEPHALON VEYL category and all required channels exist */
export async function ensureVeylCategory(guild) {
  const categoryName = "CEPHALON VEYL";
  const channelNames = [
    "trading", "liches", "riven", "price-check",
    "builds", "alerts", "void-fissures", "arbitration",
    "invasions", "sorties", "archon-hunt"
  ];

  // Find or create the CEPHALON VEYL category
  let category = guild.channels.cache.find(
    c => c.type === 4 && c.name === categoryName  // type 4 = category
  );
  if (!category) {
    try {
      const overwrites = {
        VIEW_CHANNEL: { role: guild.roles.everyone, allow: [] },
        SEND_MESSAGES: { role: guild.roles.everyone, deny: [] }
      };
      category = await guild.channels.create(categoryName, {
        type: 4, // GUILD_CATEGORY
        permissionOverwrites: overwrites
      });
    } catch (err) {
      console.error("Could not create CEPHALON VEYL category:", err);
      return null;
    }
  }

  // Ensure all required channels exist within the category
  const createdChannels = {};
  for (const chName of channelNames) {
    let channel = category.channels.cache.find(c => c.name === chName);
    if (!channel) {
      try {
        channel = await category.channels.create(chName, {
          type: 0, // GUILD_TEXT
          topic: `CEPHALON VEYL · ${chName.replace(/-/g, " ")}`
        });
      } catch (err) {
        console.error(`Could not create channel ${chName}:`, err);
        continue;
      }
    }
    createdChannels[chName] = channel;
  }

  return category;
}
