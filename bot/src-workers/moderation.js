import { discord, discordOrNull } from "./discord.js";
import { getGuildSettings, saveCase } from "./storage.js";
import { evaluateModeration } from "../src/modules/moderation/policy.js";
import { veylEmbed, errorEmbed } from "./commands/embeds.js";

export const PERMS = Object.freeze({
  KickMembers: 1n << 1n,
  BanMembers: 1n << 2n,
  Administrator: 1n << 3n,
  ManageChannels: 1n << 4n,
  ManageGuild: 1n << 5n,
  ManageRoles: 1n << 28n,
  ViewChannel: 1n << 10n,
  SendMessages: 1n << 11n,
  ManageMessages: 1n << 13n,
  EmbedLinks: 1n << 14n,
  MuteMembers: 1n << 22n,
  ModerateMembers: 1n << 40n
});

const ALL_PERMISSIONS = (1n << 62n) - 1n;

export function hasPermission(bits, flag) {
  const value = BigInt(bits || 0);
  return (value & PERMS.Administrator) === PERMS.Administrator || (value & flag) === flag;
}

function highestPosition(roleIds, roles, guildId) {
  let top = roles.get(guildId)?.position ?? 0;
  for (const id of roleIds) top = Math.max(top, roles.get(id)?.position ?? 0);
  return top;
}

function basePermissions(guildId, roleIds, roles) {
  let bits = BigInt(roles.get(guildId)?.permissions ?? 0);
  for (const id of roleIds) bits |= BigInt(roles.get(id)?.permissions ?? 0);
  return bits;
}

export function channelPermissions({ guildId, memberId, roleIds, guildBits, overwrites = [] }) {
  if ((guildBits & PERMS.Administrator) === PERMS.Administrator) return ALL_PERMISSIONS;
  let perms = guildBits;
  const everyone = overwrites.find(o => o.id === guildId);
  if (everyone) perms = (perms & ~BigInt(everyone.deny)) | BigInt(everyone.allow);

  let allow = 0n;
  let deny = 0n;
  for (const o of overwrites) {
    if (o.type === 0 && roleIds.includes(o.id)) {
      allow |= BigInt(o.allow);
      deny |= BigInt(o.deny);
    }
  }
  perms = (perms & ~deny) | allow;

  const member = overwrites.find(o => o.type === 1 && o.id === memberId);
  if (member) perms = (perms & ~BigInt(member.deny)) | BigInt(member.allow);
  return perms;
}

export async function loadRoles(env, guildId) {
  const list = await discord(env, "GET", `/guilds/${guildId}/roles`);
  return new Map(list.map(role => [role.id, role]));
}

function describeMember(member, guildId, roles) {
  const roleIds = member.roles ?? [];
  return {
    id: member.user?.id ?? member.id,
    roleIds,
    top: highestPosition(roleIds, roles, guildId),
    perms: basePermissions(guildId, roleIds, roles)
  };
}

export async function loadActors(env, interaction) {
  const guildId = interaction.guild_id;
  const [guild, roles, botMember] = await Promise.all([
    discord(env, "GET", `/guilds/${guildId}`),
    loadRoles(env, guildId),
    discord(env, "GET", `/guilds/${guildId}/members/${env.DISCORD_CLIENT_ID}`)
  ]);

  const invoker = interaction.member;
  const moderatorRoleIds = invoker.roles ?? [];
  const moderator = {
    id: interaction.user?.id ?? invoker.user?.id,
    roleIds: moderatorRoleIds,
    top: highestPosition(moderatorRoleIds, roles, guildId),
    perms: BigInt(invoker.permissions || 0)
  };
  const bot = describeMember({ ...botMember, id: env.DISCORD_CLIENT_ID }, guildId, roles);

  return { guild, roles, moderator, bot, guildId };
}

export async function loadTarget(env, actors, userId) {
  const member = await discordOrNull(env, "GET", `/guilds/${actors.guildId}/members/${userId}`);
  return member ? { member, top: highestPosition(member.roles ?? [], actors.roles, actors.guildId) } : null;
}

export function checkMemberAction(actors, target, { targetId, permission, botPermission = null }) {
  return evaluateModeration({
    moderatorId: actors.moderator.id,
    moderatorTop: actors.moderator.top,
    moderatorHasPermission: hasPermission(actors.moderator.perms, permission),
    botId: actors.bot.id,
    botTop: actors.bot.top,
    botHasPermission: botPermission ? hasPermission(actors.bot.perms, botPermission) : null,
    ownerId: actors.guild.owner_id,
    targetId,
    targetTop: target ? target.top : null
  });
}

export function checkAdminRole(actors) {
  const names = new Set();
  for (const id of actors.moderator.roleIds) {
    const role = actors.roles.get(id);
    if (role) names.add(role.name.toLowerCase());
  }
  return names.has("admin") || names.has("founder")
    ? null
    : "You need the Admin or Founder role to use this command.";
}

export async function checkChannelAction(env, actors, channel, permission) {
  const memberId = actors.moderator.id;
  const botPerms = channelPermissions({
    guildId: actors.guildId,
    memberId: actors.bot.id,
    roleIds: actors.bot.roleIds,
    guildBits: actors.bot.perms,
    overwrites: channel.permission_overwrites
  });
  if ((botPerms & PERMS.ViewChannel) !== PERMS.ViewChannel || (botPerms & PERMS.SendMessages) !== PERMS.SendMessages) {
    return "CEPHALON VEYL lacks View Channel or Send Messages in that channel.";
  }
  const userPerms = channelPermissions({
    guildId: actors.guildId,
    memberId,
    roleIds: actors.moderator.roleIds,
    guildBits: actors.moderator.perms,
    overwrites: channel.permission_overwrites
  });
  if (!hasPermission(userPerms, permission)) {
    return "You do not have the permission needed for this action.";
  }
  return null;
}

export async function recordCase(env, guildId, { action, targetId, targetText, moderatorId, reason = null, details = null }) {
  const caseNumber = await saveCase(env.ORDIS_KV, guildId, { action, targetId, moderatorId, reason, details });
  const settings = await getGuildSettings(env.ORDIS_KV, guildId);
  if (settings.logChannelId) {
    await discord(env, "POST", `/channels/${settings.logChannelId}/messages`, {
      body: {
        allowed_mentions: { parse: [] },
        embeds: [veylEmbed({
          title: `CASE ${caseNumber} // ${action.toUpperCase()}`,
          fields: [
            { name: "TARGET", value: targetText, inline: true },
            { name: "MODERATOR", value: `<@${moderatorId}>`, inline: true },
            { name: "REASON", value: reason || "No reason given", inline: false },
            { name: "TIME", value: `<t:${Math.floor(Date.now() / 1000)}:F>`, inline: false }
          ]
        })]
      }
    }).catch(() => null);
  }
  return caseNumber;
}

export function reasonFor(interaction, reason) {
  return `${reason || "No reason given"} · by ${interaction.member?.user?.username ?? interaction.user?.username ?? "unknown"}`;
}

export function succeed(title, description, fields = []) {
  return { allowed_mentions: { parse: [] }, embeds: [veylEmbed({ title, description, fields })] };
}

export function fail(message) {
  return { allowed_mentions: { parse: [] }, embeds: [errorEmbed(message)] };
}

export const NO_MEMBER = "That user is not a member of this server.";
