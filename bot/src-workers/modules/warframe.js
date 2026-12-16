export const WORLDSTATE_URL = "https://api.warframestat.us/pc";
const USER_AGENT = "CephalonVeyl-Companion/0.3 (+https://ordis-bot.c0def4ce.workers.dev/)";
const MAX_ITEMS = 10;

export async function fetchWorldState() {
  const response = await fetch(WORLDSTATE_URL, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(10_000),
    cf: { cacheTtl: 30, cacheEverything: true }
  });
  if (!response.ok) throw new Error(`World-state source responded with HTTP ${response.status}`);
  const data = await response.json();
  if (!data || !Array.isArray(data.fissures)) throw new Error("Unexpected world-state response");
  return data;
}

export function discordTimestamp(value, style = "F") {
  return `<t:${Math.floor(new Date(value).getTime() / 1000)}:${style}>`;
}

export function truncate(text, max = 1024) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function isActive(entry, now) {
  return Boolean(entry?.expiry) && new Date(entry.expiry) > now;
}

function byExpiry(a, b) {
  return new Date(a.expiry) - new Date(b.expiry);
}

export function fissureViews(data, now) {
  return data.fissures
    .filter(f => isActive(f, now))
    .sort(byExpiry)
    .slice(0, MAX_ITEMS)
    .map(f => ({
      node: f.node,
      missionType: f.missionType,
      tier: f.tier,
      isStorm: Boolean(f.isStorm),
      isHard: Boolean(f.isHard),
      expiry: f.expiry
    }));
}

export function invasionViews(data) {
  return (data.invasions ?? [])
    .filter(i => !i.completed)
    .sort((a, b) => (b.completion ?? 0) - (a.completion ?? 0))
    .slice(0, MAX_ITEMS)
    .map(i => ({
      node: i.node,
      attacker: i.attacker?.faction ?? "Unknown",
      defender: i.defender?.faction ?? "Unknown",
      completion: Math.min(100, Math.floor(i.completion ?? 0)),
      reward: (i.attacker?.reward?.countedItems ?? []).map(item => `${item.count}× ${item.type}`).join(", ") || "Unknown"
    }));
}

function huntView(hunt, now) {
  if (!hunt || !isActive(hunt, now)) return null;
  const missions = Array.isArray(hunt.missions) && hunt.missions.length ? hunt.missions : hunt.variants ?? [];
  return {
    boss: hunt.boss,
    faction: hunt.faction,
    expiry: hunt.expiry,
    missions: missions.map(v => ({
      missionType: v.missionType ?? v.type,
      modifier: v.modifier ?? v.modifierDescription ?? "None",
      node: v.node,
      hazards: (v.levelAuras ?? []).map(aura => typeof aura === "string" ? aura : aura.name ?? aura.description ?? "").filter(Boolean)
    }))
  };
}

export function sortieView(data, now) {
  return huntView(data.sortie, now);
}

export function archonHuntView(data, now) {
  return huntView(data.archonHunt, now);
}

export function nightwaveView(data, now) {
  const nightwave = data?.nightwave;
  if (!nightwave) return null;
  return {
    season: nightwave.season,
    challenges: (nightwave.activeChallenges ?? [])
      .filter(c => isActive(c, now))
      .sort(byExpiry)
      .slice(0, MAX_ITEMS)
      .map(c => ({
        title: c.title,
        description: c.desc,
        reputation: c.reputation,
        isElite: Boolean(c.isElite),
        expiry: c.expiry
      }))
  };
}

export function eventViews(data, now) {
  return (data.events ?? [])
    .filter(e => isActive(e, now))
    .sort(byExpiry)
    .slice(0, MAX_ITEMS)
    .map(e => ({
      description: e.description ?? "Unnamed event",
      node: e.node ?? null,
      expiry: e.expiry
    }));
}

export function alertViews(data, now) {
  return (data.alerts ?? [])
    .filter(a => isActive(a, now))
    .sort(byExpiry)
    .slice(0, MAX_ITEMS)
    .map(a => ({
      missionType: a.mission?.type ?? "Unknown",
      node: a.mission?.node ?? "Unknown node",
      reward: a.mission?.reward?.asString ?? "Unknown reward",
      expiry: a.expiry
    }));
}

export function arbitrationView(data, now) {
  const a = data?.arbitration;
  if (!a || a.expired) return null;
  const expiry = a.expiry ? new Date(a.expiry) : null;
  if (expiry && Number.isFinite(expiry.getTime()) && expiry <= now) return null;
  const missionType = a.missionType || a.type;
  const node = a.node && !String(a.node).startsWith("SolNode") ? String(a.node) : null;
  if (!missionType && !node) return null;
  return {
    id: a.id || a.activation || a.expiry || "arbitration",
    node: node || "Node unavailable",
    missionType: missionType || "Arbitration",
    enemy: a.enemy || a.faction || "Unknown",
    expiry: a.expiry || null,
    activation: a.activation || null
  };
}
