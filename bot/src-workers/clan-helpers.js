import { PERMS, hasPermission as hasDiscordPerm, loadActors } from "./moderation.js";
import { grantRole, revokeRole } from "./roles.js";
import { CLAN_PERMS } from "./clan.js";

const DISCORD_ROLE_AUTHORITY = new Set([
  CLAN_PERMS.VERIFY,
  CLAN_PERMS.MANAGE_MEMBERS,
  CLAN_PERMS.MANAGE_RANKS
]);

export function actorIdOf(interaction) {
  return interaction.member?.user?.id ?? interaction.user?.id ?? null;
}

export async function hasClanAuthority(interaction, store, guildId, actorId, permKey) {
  const perms = BigInt(interaction.member?.permissions || 0);
  if (hasDiscordPerm(perms, PERMS.Administrator) || hasDiscordPerm(perms, PERMS.ManageGuild)) return true;
  if (DISCORD_ROLE_AUTHORITY.has(permKey) && hasDiscordPerm(perms, PERMS.ManageRoles)) return true;
  return await store.hasClanPermission(guildId, actorId, permKey);
}

export function canManageDiscordRole(actors, roleId) {
  const target = actors.roles.get(roleId);
  if (!target) return { ok: false, message: "That Discord role does not exist in this server." };
  if (roleId === actors.guildId) return { ok: false, message: "The @everyone role cannot be used as a clan rank role." };
  if (target.managed) return { ok: false, message: "That Discord role is managed by an integration and cannot be assigned." };
  if (target.position >= actors.bot.top) return { ok: false, message: "Cephalon Veyl's highest role must be above that Discord role." };
  if (actors.moderator.id !== actors.guild.owner_id && target.position >= actors.moderator.top) {
    return { ok: false, message: "Your highest role must be above that Discord role." };
  }
  return { ok: true, role: target };
}

export async function syncRankRoles(env, guildId, targetDiscordUserId, { removeRoleIds = [], addRoleId = null }, reason) {
  const uniqueRemove = [...new Set(removeRoleIds.filter(Boolean).filter(id => id !== addRoleId))];
  for (const roleId of uniqueRemove) {
    try {
      await revokeRole(env, guildId, targetDiscordUserId, roleId, reason);
    } catch {
      // A missing member/role state should not block the remaining role sync.
    }
  }
  if (addRoleId) await grantRole(env, guildId, targetDiscordUserId, addRoleId, reason);
}

export async function applyDefaultRankAfterVerify(env, interaction, store, guildId, verifierId, targetDiscordUserId, reason = "Cephalon Veyl: verified clan link (default rank)") {
  const def = await store.getDefaultRank(guildId);
  if (!def) return "No default rank role configured.";

  await store.setMemberRank(guildId, verifierId, targetDiscordUserId, def.rank_key);
  if (!def.discord_role_id) return `Default rank **${def.name}** recorded (no Discord role mapped).`;

  const actors = await loadActors(env, interaction);
  const check = canManageDiscordRole(actors, def.discord_role_id);
  if (!hasDiscordPerm(actors.bot.permissions, PERMS.ManageRoles)) {
    return `Default rank **${def.name}** recorded, but Discord role not assigned: bot lacks Manage Roles`;
  }
  if (!check.ok) return `Default rank **${def.name}** recorded, but Discord role not assigned: ${check.message}`;

  await grantRole(env, guildId, targetDiscordUserId, def.discord_role_id, reason);
  return `Default rank **${def.name}** assigned (<@&${def.discord_role_id}>).`;
}
