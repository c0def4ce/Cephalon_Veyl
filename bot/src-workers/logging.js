import { discord } from "./discord.js";
import { getGuildSettings } from "./storage.js";
import { ordisEmbed } from "./commands/embeds.js";

export const LOG_EVENTS = Object.freeze({
  messageDelete: "Message deleted",
  messageEdit: "Message edited",
  memberJoin: "Member joined",
  memberLeave: "Member left",
  bans: "Bans and unbans"
});

const CONTENT_LIMIT = 900;

export function eventEnabled(settings, event) {
  return Boolean(settings.logChannelId) && (settings.logEvents?.[event] ?? true);
}

export function stamp(date = new Date()) {
  return `<t:${Math.floor(date.getTime() / 1000)}:F>`;
}

async function postLog(env, guildId, embed) {
  const settings = await getGuildSettings(env.ORDIS_KV, guildId);
  if (!settings.logChannelId) return;
  await discord(env, "POST", `/channels/${settings.logChannelId}/messages`, {
    body: { allowed_mentions: { parse: [] }, embeds: [embed] }
  }).catch(error => console.error("log post failed", error));
}

function clip(text) {
  const value = text ?? "";
  return value.length > CONTENT_LIMIT ? `${value.slice(0, CONTENT_LIMIT - 1)}…` : value;
}

export async function logMessageDelete(env, cache, data) {
  const settings = await getGuildSettings(env.ORDIS_KV, data.guild_id);
  if (!eventEnabled(settings, "messageDelete")) return;
  const cached = cache.get(data.id);
  cache.delete(data.id);
  await postLog(env, data.guild_id, ordisEmbed({
    title: "MESSAGE DELETED",
    description: `In <#${data.channel_id}>`,
    colour: 0xd47d78,
    fields: [
      { name: "AUTHOR", value: cached ? `<@${cached.authorId}>` : "Unknown (not seen since restart)", inline: true },
      { name: "CONTENT", value: cached ? clip(cached.content) || "(no text)" : "Not available", inline: false },
      { name: "MESSAGE ID", value: data.id, inline: true }
    ]
  }));
}

export async function logMessageEdit(env, cache, data) {
  if (!data.author || data.author.bot || typeof data.content !== "string") return;
  const previous = cache.get(data.id);
  cache.set(data.id, { authorId: data.author.id, content: data.content, channelId: data.channel_id });
  if (!previous || previous.content === data.content) return;

  const settings = await getGuildSettings(env.ORDIS_KV, data.guild_id);
  if (!eventEnabled(settings, "messageEdit")) return;
  await postLog(env, data.guild_id, ordisEmbed({
    title: "MESSAGE EDITED",
    description: `By <@${data.author.id}> in <#${data.channel_id}>`,
    colour: 0xd8b77c,
    fields: [
      { name: "BEFORE", value: clip(previous.content) || "(no text)", inline: false },
      { name: "AFTER", value: clip(data.content) || "(no text)", inline: false }
    ]
  }));
}

export async function logMemberJoin(env, data) {
  if (data.user?.bot) return;
  const settings = await getGuildSettings(env.ORDIS_KV, data.guild_id);
  if (!eventEnabled(settings, "memberJoin")) return;
  await postLog(env, data.guild_id, ordisEmbed({
    title: "MEMBER JOINED",
    description: `<@${data.user.id}> joined the server.`,
    fields: [{ name: "ACCOUNT", value: data.user.username ?? data.user.id, inline: true }]
  }));
}

export async function logMemberLeave(env, data) {
  if (data.user?.bot) return;
  const settings = await getGuildSettings(env.ORDIS_KV, data.guild_id);
  if (!eventEnabled(settings, "memberLeave")) return;
  await postLog(env, data.guild_id, ordisEmbed({
    title: "MEMBER LEFT",
    description: `${data.user.username ?? data.user.id} (<@${data.user.id}>) left or was removed.`,
    colour: 0xd8b77c
  }));
}

export async function logBan(env, data, banned) {
  const settings = await getGuildSettings(env.ORDIS_KV, data.guild_id);
  if (!eventEnabled(settings, "bans")) return;
  await postLog(env, data.guild_id, ordisEmbed({
    title: banned ? "USER BANNED" : "BAN LIFTED",
    description: `<@${data.user.id}> (${data.user.username ?? data.user.id}) ${banned ? "was banned" : "was unbanned"}.`,
    colour: banned ? 0xd47d78 : 0x69d4dc,
    fields: [{ name: "AT", value: stamp(), inline: true }]
  }));
}
