import { discord, discordOrNull } from "./discord.js";
import { getGuildSettings, addWarning, saveCase } from "./storage.js";
import { PERMS } from "./moderation.js";
import { veylEmbed, WARNING_COLOUR } from "./commands/embeds.js";

export const AUTOMOD_ACTIONS = ["delete", "warn", "timeout"];

export const AUTOMOD_RULES = Object.freeze({
  blockedWords: "Blocked words",
  invites: "Discord invites",
  links: "Links",
  mentions: "Mention spam",
  spam: "Message spam"
});

const DEFAULT_TIMEOUT_SECONDS = 600;
const MAX_TIMEOUT_SECONDS = 28 * 24 * 60 * 60;
const MAX_BLOCKED_WORDS = 200;
const MAX_ALLOWED_HOSTS = 100;
const MAX_EXEMPT_CHANNELS = 50;
const CONTENT_LIMIT = 900;
const SNOWFLAKE = /^\d{17,20}$/;
const INVITE = /(?:^|[^a-z0-9])(?:discord\.gg|discord\.me|discord(?:app)?\.com\/invite)\/[a-z0-9-]+/i;
const URL_PATTERN = /https?:\/\/[^\s<>()]+/gi;

function clampInt(value, min, max, fallback) {
  const number = Math.floor(Number(value));
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function cleanWords(input) {
  const list = Array.isArray(input) ? input : String(input ?? "").split(/\r?\n/);
  const seen = new Set();
  for (const raw of list) {
    const word = String(raw).trim().toLowerCase().slice(0, 80);
    if (word) seen.add(word);
    if (seen.size >= MAX_BLOCKED_WORDS) break;
  }
  return [...seen];
}

function cleanHosts(input) {
  const list = (Array.isArray(input) ? input : [input]).flatMap(entry => String(entry ?? "").split(/[\s,]+/));
  const seen = new Set();
  for (const raw of list) {
    const host = String(raw).trim().toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "")
      .replace(/^www\./, "");
    if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) seen.add(host);
    if (seen.size >= MAX_ALLOWED_HOSTS) break;
  }
  return [...seen];
}

function ruleDefaults(extra = {}) {
  return { enabled: false, action: "delete", timeoutSeconds: DEFAULT_TIMEOUT_SECONDS, ...extra };
}

export function defaultAutomod() {
  return {
    enabled: false,
    exemptChannels: [],
    rules: {
      blockedWords: ruleDefaults({ words: [] }),
      invites: ruleDefaults(),
      links: ruleDefaults({ allow: [] }),
      mentions: ruleDefaults({ threshold: 5 }),
      spam: ruleDefaults({ threshold: 5, windowSeconds: 10 })
    }
  };
}

export function normalizeAutomod(input) {
  const base = defaultAutomod();
  if (!input || typeof input !== "object") return base;

  const sourceRules = input.rules && typeof input.rules === "object" ? input.rules : {};
  const rule = (name, extra) => {
    const source = sourceRules[name] && typeof sourceRules[name] === "object" ? sourceRules[name] : {};
    return {
      enabled: source.enabled === true,
      action: AUTOMOD_ACTIONS.includes(source.action) ? source.action : "delete",
      timeoutSeconds: clampInt(source.timeoutSeconds, 60, MAX_TIMEOUT_SECONDS, DEFAULT_TIMEOUT_SECONDS),
      ...extra(source)
    };
  };

  return {
    enabled: input.enabled === true,
    exemptChannels: [...new Set(
      (Array.isArray(input.exemptChannels) ? input.exemptChannels : [])
        .map(id => String(id))
        .filter(id => SNOWFLAKE.test(id))
    )].slice(0, MAX_EXEMPT_CHANNELS),
    rules: {
      blockedWords: rule("blockedWords", source => ({ words: cleanWords(source.words) })),
      invites: rule("invites", () => ({})),
      links: rule("links", source => ({ allow: cleanHosts(source.allow) })),
      mentions: rule("mentions", source => ({ threshold: clampInt(source.threshold, 1, 100, 5) })),
      spam: rule("spam", source => ({
        threshold: clampInt(source.threshold, 2, 50, 5),
        windowSeconds: clampInt(source.windowSeconds, 2, 300, 10)
      }))
    }
  };
}

export function getAutomod(settings) {
  return normalizeAutomod(settings?.automod);
}

export function automodEnabled(settings) {
  return getAutomod(settings).enabled;
}

function isWordChar(character) {
  return character !== "" && /[\p{L}\p{N}_]/u.test(character);
}

function containsWord(content, word) {
  const haystack = content.toLowerCase();
  let from = 0;
  while (from <= haystack.length) {
    const index = haystack.indexOf(word, from);
    if (index === -1) return false;
    const before = index === 0 ? "" : haystack[index - 1];
    const after = haystack[index + word.length] ?? "";
    if (!isWordChar(before) && !isWordChar(after)) return true;
    from = index + 1;
  }
  return false;
}

function hostAllowed(link, allowed) {
  let host;
  try {
    host = new URL(link).hostname.toLowerCase();
  } catch {
    return true;
  }
  return allowed.some(entry => host === entry || host.endsWith(`.${entry}`));
}

export function evaluateAutomod(message, config) {
  const content = typeof message.content === "string" ? message.content : "";
  const rules = config.rules;
  const found = [];

  if (rules.blockedWords.enabled) {
    const match = rules.blockedWords.words.find(word => containsWord(content, word));
    if (match) found.push({ rule: "blockedWords", detail: match });
  }

  if (rules.invites.enabled && INVITE.test(content)) {
    found.push({ rule: "invites", detail: "Discord invite link" });
  }

  if (rules.links.enabled) {
    const blocked = (content.match(URL_PATTERN) ?? []).filter(link => !hostAllowed(link, rules.links.allow));
    if (blocked.length > 0) found.push({ rule: "links", detail: blocked[0] });
  }

  if (rules.mentions.enabled) {
    const count = (message.mentions?.length ?? 0) + (message.mention_roles?.length ?? 0) + (message.mention_everyone ? 1 : 0);
    if (count >= rules.mentions.threshold) {
      found.push({ rule: "mentions", detail: `${count} mentions` });
    }
  }

  return found;
}

export function checkSpam(message, config, history, now = Date.now()) {
  const rule = config.rules.spam;
  if (!rule.enabled) return null;
  const content = (message.content ?? "").trim().toLowerCase();
  if (!content) return null;

  const key = `${message.guild_id}:${message.author.id}`;
  const windowMs = rule.windowSeconds * 1000;
  const recent = (history.get(key) ?? []).filter(entry => now - entry.at <= windowMs).slice(-50);
  recent.push({ content, at: now });
  history.delete(key);
  history.set(key, recent);
  if (history.size > 5000) history.delete(history.keys().next().value);

  const repeats = recent.filter(entry => entry.content === content).length;
  return repeats >= rule.threshold
    ? { rule: "spam", detail: `${repeats} identical messages in ${rule.windowSeconds}s` }
    : null;
}

function memberBits(member, meta, guildId) {
  if (!member) return null;
  let bits = BigInt(meta.roles.get(guildId)?.permissions ?? 0);
  for (const id of member.roles ?? []) bits |= BigInt(meta.roles.get(id)?.permissions ?? 0);
  return bits;
}

function clip(text) {
  const value = text ?? "";
  return value.length > CONTENT_LIMIT ? `${value.slice(0, CONTENT_LIMIT - 1)}…` : value;
}

function actionRank(action) {
  return action === "timeout" ? 2 : action === "warn" ? 1 : 0;
}

export async function handleAutomod(env, message, { guildMeta, spam, onDelete, getSettings } = {}) {
  if (!message.guild_id || !message.author || message.author.bot) return null;
  if (message.author.id === env.DISCORD_CLIENT_ID) return null;
  if (message.type !== undefined && message.type !== 0 && message.type !== 19) return null;

  const settings = getSettings ? await getSettings() : await getGuildSettings(env.ORDIS_KV, message.guild_id);
  const config = getAutomod(settings);
  if (!config.enabled) return null;
  if (config.exemptChannels.includes(message.channel_id)) return null;

  const violations = evaluateAutomod(message, config);
  const spamViolation = spam ? checkSpam(message, config, spam) : null;
  if (spamViolation) violations.push(spamViolation);
  if (violations.length === 0) return null;

  const meta = await guildMeta().catch(() => null);
  if (!meta) return null;
  if (message.author.id === meta.ownerId) return null;

  const member = message.member ?? await discordOrNull(env, "GET", `/guilds/${message.guild_id}/members/${message.author.id}`);
  const bits = memberBits(member, meta, message.guild_id);
  const exempt = (PERMS.Administrator | PERMS.ManageMessages | PERMS.ManageGuild);
  if (bits !== null && (bits & exempt) !== 0n) return null;

  let action = "delete";
  let timeoutSeconds = 0;
  for (const violation of violations) {
    const rule = config.rules[violation.rule];
    if (actionRank(rule.action) > actionRank(action)) action = rule.action;
    if (rule.action === "timeout") timeoutSeconds = Math.max(timeoutSeconds, rule.timeoutSeconds);
  }

  const rulesText = violations.map(v => `${AUTOMOD_RULES[v.rule]} (${v.detail})`).join(", ");
  const content = clip(message.content);

  let deleted = false;
  try {
    await discord(env, "DELETE", `/channels/${message.channel_id}/messages/${message.id}`, { reason: "CEPHALON VEYL auto-moderation" });
    deleted = true;
    onDelete?.(message.id);
  } catch {
    // Without Manage Messages the message stays in place; the rest still runs.
  }

  if (action === "timeout") {
    const until = new Date(Date.now() + timeoutSeconds * 1000).toISOString();
    await discord(env, "PATCH", `/guilds/${message.guild_id}/members/${message.author.id}`, {
      body: { communication_disabled_until: until },
      reason: "CEPHALON VEYL auto-moderation"
    }).catch(() => null);
  }

  if (action !== "delete") {
    await addWarning(env.ORDIS_KV, message.guild_id, message.author.id, {
      moderatorId: env.DISCORD_CLIENT_ID,
      reason: `Auto-moderation: ${rulesText}`
    }).catch(() => null);
  }

  const caseNumber = await saveCase(env.ORDIS_KV, message.guild_id, {
    action: "automod",
    targetId: message.author.id,
    moderatorId: env.DISCORD_CLIENT_ID,
    reason: rulesText,
    details: { messageId: message.id, channelId: message.channel_id, content }
  }).catch(() => null);

  if (settings.logChannelId) {
    const actionText = action === "timeout"
      ? `Timeout for ${Math.round(timeoutSeconds / 60)} min`
      : action === "warn"
        ? "Warning recorded"
        : deleted
          ? "Message deleted"
          : "Delete failed, check CEPHALON VEYL permissions";
    const fields = [
      { name: "MEMBER", value: `<@${message.author.id}>`, inline: true },
      { name: "ACTION", value: actionText, inline: true },
      { name: "RULE", value: rulesText.slice(0, 1024), inline: false },
      { name: "CHANNEL", value: `<#${message.channel_id}>`, inline: true }
    ];
    if (content) fields.push({ name: "MESSAGE", value: content, inline: false });
    await discord(env, "POST", `/channels/${settings.logChannelId}/messages`, {
      body: {
        allowed_mentions: { parse: [] },
        embeds: [veylEmbed({
          title: "AUTO-MODERATION",
          description: caseNumber ? `Case #${caseNumber}` : null,
          colour: WARNING_COLOUR,
          fields
        })]
      }
    }).catch(() => null);
  }

  return { deleted, action, rules: violations.map(v => v.rule), caseNumber };
}
