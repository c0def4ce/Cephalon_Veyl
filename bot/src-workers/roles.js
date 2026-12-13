import { discord } from "./discord.js";
import { getGuildSettings } from "./storage.js";

export function emojiKey(emoji) {
  return emoji.id ? `${emoji.name}:${emoji.id}` : emoji.name;
}

export function parseEmoji(input) {
  const text = String(input).trim();
  const custom = /^<a?:(\w+):(\d+)>$/.exec(text);
  if (custom) return { id: custom[2], name: custom[1] };
  return { id: null, name: text };
}

export function emojiPathSegment(emoji) {
  return emoji.id ? encodeURIComponent(`${emoji.name}:${emoji.id}`) : encodeURIComponent(emoji.name);
}

export async function grantRole(env, guildId, userId, roleId, reason) {
  await discord(env, "PUT", `/guilds/${guildId}/members/${userId}/roles/${roleId}`, { reason });
}

export async function revokeRole(env, guildId, userId, roleId, reason) {
  await discord(env, "DELETE", `/guilds/${guildId}/members/${userId}/roles/${roleId}`, { reason });
}

function reactionKey(guildId, messageId) {
  return `rr:${guildId}:${messageId}`;
}

export async function getReactionRoles(kv, guildId, messageId) {
  return (await kv.get(reactionKey(guildId, messageId), { type: "json" })) ?? {};
}

export async function setReactionRole(kv, guildId, messageId, key, entry) {
  const map = await getReactionRoles(kv, guildId, messageId);
  map[key] = entry;
  await kv.put(reactionKey(guildId, messageId), JSON.stringify(map));
}

export async function removeReactionRole(kv, guildId, messageId, key) {
  const map = await getReactionRoles(kv, guildId, messageId);
  if (!(key in map)) return false;
  delete map[key];
  if (Object.keys(map).length === 0) await kv.delete(reactionKey(guildId, messageId));
  else await kv.put(reactionKey(guildId, messageId), JSON.stringify(map));
  return true;
}

export async function handleMemberJoin(env, data) {
  if (data.user?.bot) return;
  const settings = await getGuildSettings(env.ORDIS_KV, data.guild_id);
  if (!settings.joinRoleId) return;
  await grantRole(env, data.guild_id, data.user.id, settings.joinRoleId, "CEPHALON VEYL join role");
}

export async function handleReaction(env, data, added) {
  if (data.user_id === env.DISCORD_CLIENT_ID) return;
  const map = await getReactionRoles(env.ORDIS_KV, data.guild_id, data.message_id);
  const key = emojiKey(data.emoji);
  const entry = map[key];
  if (!entry) return;
  if (added) {
    await grantRole(env, data.guild_id, data.user_id, entry.roleId, "CEPHALON VEYL reaction role");
    const rolesToReplace = new Set(
      (Array.isArray(entry.replaceRoleIds) ? entry.replaceRoleIds : [])
        .map(roleId => String(roleId))
        .filter(roleId => roleId !== String(entry.roleId))
    );
    if (entry.replaceRoles === true) {
      for (const [siblingKey, sibling] of Object.entries(map)) {
        if (siblingKey !== key && sibling.roleId && sibling.roleId !== entry.roleId) {
          rolesToReplace.add(String(sibling.roleId));
        }
      }
    }
    await Promise.all([...rolesToReplace].map(roleId =>
      revokeRole(env, data.guild_id, data.user_id, roleId, "CEPHALON VEYL exclusive reaction role")
    ));
  }
  else await revokeRole(env, data.guild_id, data.user_id, entry.roleId, "CEPHALON VEYL reaction role");
}
