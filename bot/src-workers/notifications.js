import { discord } from "./discord.js";
import { veylEmbed } from "./commands/embeds.js";
import { fetchWorldState } from "./modules/warframe.js";
import { codaRotation } from "./coda.js";

export const NOTIFY_CATEGORIES = Object.freeze({
  alerts: { label: "Alerts", hint: "New special alerts while they are active." },
  arbitration: { label: "Arbitration", hint: "When the Arbitration mission rotates." },
  sortie: { label: "Sortie", hint: "When the daily Sortie rotates." },
  archonHunt: { label: "Archon Hunt", hint: "When the weekly Archon Hunt rotates." },
  voidTrader: { label: "Void Trader", hint: "When Baro Ki'Teer arrives with stock." },
  dailyDeals: { label: "Darvo's daily deal", hint: "Each new discounted Market item." },
  events: { label: "Events", hint: "New limited-time events and operations." },
  news: { label: "News", hint: "New in-game news and announcements." },
  coda: { label: "Eleanor / Coda rotation", hint: "Every 4 days when Eleanor's Coda weapon batch changes." }
});

const STATE_KEY = "notify:state";
export const LAST_RUN_KEY = "notify:last-run";
const STATE_KEY_LIMIT = 60;
const MAX_MESSAGES_PER_RUN = 20;
const SETTINGS_PREFIX = "settings:";

function clip(text, max = 1024) {
  const value = String(text ?? "");
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function rewardText(reward) {
  if (!reward) return "—";
  if (reward.asString) return reward.asString;
  const parts = [];
  for (const item of reward.items ?? []) parts.push(item);
  for (const item of reward.countedItems ?? []) parts.push(`${item.count}× ${item.type}`);
  if (reward.credits) parts.push(`${Number(reward.credits).toLocaleString()} credits`);
  return parts.length ? parts.join(", ") : "—";
}

function timestamp(value) {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? `<t:${Math.floor(time / 1000)}:F>` : "unknown";
}

function buildItems(data, now) {
  const items = new Map(Object.keys(NOTIFY_CATEGORIES).map(key => [key, []]));
  const push = (category, key, embed) => items.get(category).push({ key, embed });

  for (const alert of Array.isArray(data.alerts) ? data.alerts : []) {
    if (new Date(alert.expiry).getTime() <= now) continue;
    push("alerts", `alert:${alert.id || alert.activation}:${alert.mission?.node ?? ""}`, veylEmbed({
      title: `ALERT // ${(alert.mission?.type ?? "MISSION").toString().toUpperCase()}`,
      description: `**${alert.mission?.node ?? "Unknown node"}**\nReward: **${rewardText(alert.mission?.reward)}**\nEnds ${timestamp(alert.expiry)}`
    }));
  }

  const arbitration = data?.arbitration;
  if (arbitration && !arbitration.expired) {
    const expiry = arbitration.expiry ? new Date(arbitration.expiry).getTime() : NaN;
    if (!Number.isFinite(expiry) || expiry > now) {
      const missionType = arbitration.missionType || arbitration.type || "Arbitration";
      const node = arbitration.node && !String(arbitration.node).startsWith("SolNode") ? String(arbitration.node) : "Node unavailable";
      const enemy = arbitration.enemy || arbitration.faction || "Unknown";
      const id = arbitration.id || arbitration.activation || arbitration.expiry || missionType + ":" + node;
      push("arbitration", `arbitration:${id}`, veylEmbed({
        title: "ARBITRATION // ACTIVE DIRECTIVE",
        description: `**${missionType}** - ${node}\nEnemy: **${enemy}**${arbitration.expiry ? `\nEnds ${timestamp(arbitration.expiry)}` : ""}`
      }));
    }
  }

  const sortie = data.sortie;
  if (sortie && new Date(sortie.expiry).getTime() > now) {
    push("sortie", `sortie:${sortie.id}`, veylEmbed({
      title: "SORTIE // DAILY DIRECTIVE",
      description: `Boss: **${sortie.boss ?? "Unknown"}** · ${sortie.faction ?? "Unknown faction"}\nEnds ${timestamp(sortie.expiry)}`,
      fields: [{
        name: "MISSIONS",
        value: clip((sortie.variants ?? []).map(variant => `**${variant.missionType}** · ${variant.node}\n${variant.modifier}`).join("\n\n"))
      }]
    }));
  }

  const hunt = data.archonHunt;
  if (hunt && new Date(hunt.expiry).getTime() > now) {
    push("archonHunt", `archon:${hunt.id}`, veylEmbed({
      title: "ARCHON HUNT // WEEKLY DIRECTIVE",
      description: `Boss: **${hunt.boss ?? "Unknown"}** · ${hunt.faction ?? "Unknown faction"}\nEnds ${timestamp(hunt.expiry)}`,
      fields: [{
        name: "MISSIONS",
        value: clip((hunt.missions ?? []).map(mission => `**${mission.type}** · ${mission.node}`).join("\n"))
      }]
    }));
  }

  const baro = data.voidTrader;
  if (baro && new Date(baro.activation).getTime() <= now && new Date(baro.expiry).getTime() > now) {
    const stock = (baro.inventory ?? []).map(entry => `**${entry.item}** · ${entry.ducats} ducats${entry.credits ? ` + ${entry.credits} credits` : ""}`);
    push("voidTrader", `baro:${baro.id}:${baro.activation}`, veylEmbed({
      title: "BARO KI'TEER // VOID TRADER ARRIVAL",
      description: `**${baro.character ?? "Baro Ki'Teer"}** is at **${baro.location ?? "a relay"}** until ${timestamp(baro.expiry)}.`,
      fields: [{ name: "STOCK", value: clip(stock.length ? stock.join("\n") : "Stock is not published yet.") }]
    }));
  }

  for (const deal of Array.isArray(data.dailyDeals) ? data.dailyDeals : []) {
    if (new Date(deal.expiry).getTime() <= now) continue;
    push("dailyDeals", `deal:${deal.id}`, veylEmbed({
      title: "DARVO DEAL // DAILY OFFER",
      description: `**${deal.item ?? "Market item"}** is **${deal.salePrice} platinum** (${deal.discount ?? 0}% off).\nOriginal price: ${deal.originalPrice ?? "—"} platinum · ${Number(deal.sold ?? 0).toLocaleString()}/${Number(deal.total ?? 0).toLocaleString()} sold\nEnds ${timestamp(deal.expiry)}`
    }));
  }

  for (const event of Array.isArray(data.events) ? data.events : []) {
    if (new Date(event.expiry).getTime() <= now) continue;
    push("events", `event:${event.id}`, veylEmbed({
      title: "WORLD EVENT // ACTIVE SIGNAL",
      description: `**${event.description ?? "World event"}**\n${event.tooltip ?? event.node ?? ""}\nEnds ${timestamp(event.expiry)}`
    }));
  }

  for (const news of Array.isArray(data.news) ? data.news : []) {
    const message = news.message || news.translations?.en;
    if (!message) continue;
    push("news", `news:${news.id}`, veylEmbed({
      title: "NEWS // ORIGIN SYSTEM",
      description: `${clip(message, 1500)}${news.link ? `\n\n[Read more](${news.link})` : ""}`
    }));
  }

  const rotation = codaRotation(now);
  push("coda", `coda:${rotation.startedAt}`, veylEmbed({
    title: `ELEANOR // CODA ROTATION ${rotation.batch}`,
    description: `Eleanor is offering **Batch ${rotation.batch}** in the Höllvania Central Mall.\nChanges to **Batch ${rotation.nextBatch}** ${timestamp(rotation.nextRotation)}.`,
    fields: [{ name: "ACTIVE CODA WEAPONS", value: rotation.weapons.map(name => `• ${name}`).join("\n") }]
  }));

  return items;
}

function normalizeChannels(settings) {
  const source = settings?.notifyChannels;
  if (!source || typeof source !== "object") return {};
  const channels = {};
  for (const key of Object.keys(NOTIFY_CATEGORIES)) {
    const channelId = source[key];
    if (typeof channelId === "string" && /^\d{17,20}$/.test(channelId)) channels[key] = channelId;
  }
  return channels;
}

async function listGuildTargets(env) {
  const targets = [];
  let cursor;
  do {
    const page = await env.ORDIS_KV.list({ prefix: SETTINGS_PREFIX, cursor });
    for (const key of page.keys) {
      const guildId = key.name.slice(SETTINGS_PREFIX.length);
      if (!/^\d{17,20}$/.test(guildId)) continue;
      const settings = await env.ORDIS_KV.get(key.name, { type: "json" });
      const channels = normalizeChannels(settings);
      if (Object.keys(channels).length > 0) targets.push({ guildId, channels });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return targets;
}

async function readState(env) {
  return await env.ORDIS_KV.get(STATE_KEY, { type: "json" });
}

async function writeState(env, state) {
  await env.ORDIS_KV.put(STATE_KEY, JSON.stringify(state));
}

async function writeLastRun(env, report) {
  try {
    await env.ORDIS_KV.put(LAST_RUN_KEY, JSON.stringify(report), { expirationTtl: 30 * 24 * 60 * 60 });
  } catch (error) {
    console.error("notification diagnostic write failed", error);
  }
}

export async function dispatchNotifications(
  env,
  now = Date.now(),
  { fetchWorldStateImpl = fetchWorldState, discordImpl = discord } = {}
) {
  let data;
  try {
    data = await fetchWorldStateImpl();
  } catch (error) {
    console.error("notification world-state fetch failed", error);
    const report = {
      lastRunAt: new Date(now).toISOString(),
      worldState: "unavailable",
      sent: 0,
      failed: 0,
      pending: 0,
      guilds: 0,
      error: String(error?.message ?? error).slice(0, 180)
    };
    await writeLastRun(env, report);
    return report;
  }

  const items = buildItems(data, now);
  const previous = await readState(env);
  const targets = await listGuildTargets(env);
  const state = { categories: {}, seededAt: previous?.seededAt ?? new Date(now).toISOString() };

  if (!previous) {
    for (const [category, list] of items) state.categories[category] = list.map(item => item.key).slice(-STATE_KEY_LIMIT);
    await writeState(env, state);
    const report = {
      lastRunAt: new Date(now).toISOString(),
      worldState: "ok",
      sent: 0,
      failed: 0,
      pending: 0,
      guilds: targets.length,
      seeded: true
    };
    await writeLastRun(env, report);
    return report;
  }

  let sent = 0;
  let failed = 0;
  let pending = 0;
  const freshByCategory = {};
  const routedByCategory = {};

  for (const [category, list] of items) {
    const seen = new Set(previous.categories?.[category] ?? []);
    const fresh = list.filter(item => !seen.has(item.key));
    const routed = targets.filter(target => target.channels[category]);
    freshByCategory[category] = fresh.length;
    routedByCategory[category] = routed.length;

    if (routed.length === 0) {
      for (const item of list) seen.add(item.key);
      state.categories[category] = [...seen].slice(-STATE_KEY_LIMIT);
      continue;
    }

    for (let index = 0; index < fresh.length; index += 1) {
      const item = fresh[index];
      if (sent >= MAX_MESSAGES_PER_RUN) {
        pending += fresh.length - index;
        break;
      }

      let deliveredToAll = true;
      for (const target of routed) {
        if (sent >= MAX_MESSAGES_PER_RUN) {
          deliveredToAll = false;
          break;
        }
        try {
          await discordImpl(env, "POST", `/channels/${target.channels[category]}/messages`, {
            body: { allowed_mentions: { parse: [] }, embeds: [item.embed] }
          });
          sent += 1;
        } catch (error) {
          failed += 1;
          deliveredToAll = false;
          console.error(`notification delivery failed for guild ${target.guildId} category ${category}`, error);
        }
      }

      if (deliveredToAll) seen.add(item.key);
      else pending += 1;
    }

    state.categories[category] = [...seen].slice(-STATE_KEY_LIMIT);
  }

  await writeState(env, state);
  const report = {
    lastRunAt: new Date(now).toISOString(),
    worldState: "ok",
    sent,
    failed,
    pending,
    guilds: targets.length,
    freshByCategory,
    routedByCategory
  };
  await writeLastRun(env, report);
  return report;
}
