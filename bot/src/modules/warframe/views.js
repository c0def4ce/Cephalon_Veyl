const MAX_ITEMS = 10;

function isActive(entry, now) {
  return Boolean(entry?.expiry) && new Date(entry.expiry) > now;
}

function byExpiry(a, b) {
  return new Date(a.expiry) - new Date(b.expiry);
}

/** Warframe fissure views (void fissures) */
export function fissureViews(data, now) {
  return data.fissures
    .filter(f => isActive(f, now))
    .sort(byExpiry)
    .slice(0, MAX_ITEMS)
    .map(f => ({
      node: f.node,
      missionType: f.missionType,
      tier: f.tier,
      enemy: f.enemy,
      isStorm: Boolean(f.isStorm),
      isHard: Boolean(f.isHard),
      expiry: f.expiry
    }));
}

/** Overframe fissure views (enhanced) */
export function overframeFissureViews(data, now) {
  if (!data?.fissures) return [];
  return data.fissures
    .filter(f => isActive(f, now))
    .sort(byExpiry)
    .slice(0, MAX_ITEMS)
    .map(f => ({
      node: f.node,
      missionType: f.missionType,
      tier: f.tier,
      enemy: f.enemy,
      isStorm: f.isStorm,
      isHard: f.isHard,
      expiry: f.expiry
    }));
}

/** Warframe invasion views */
export function invasionViews(data) {
  return (data.invasions ?? [])
    .filter(i => !i.completed)
    .sort((a, b) => (b.completion ?? 0) - (a.completion ?? 0))
    .slice(0, MAX_ITEMS)
    .map(i => ({
      node: i.node,
      description: i.desc,
      attacker: i.attacker?.faction ?? "Unknown",
      defender: i.defender?.faction ?? "Unknown",
      completion: Math.min(100, Math.floor(i.completion ?? 0)),
      reward: (i.attacker?.reward?.countedItems ?? []).map(item => `${item.count}× ${item.type}`).join(", ") || "Unknown"
    }));
}

/** Overframe-enhanced invasion views */
export function overframeInvasionViews(data, now) {
  if (!data?.invasions) return [];
  return data.invasions
    .filter(i => !i.completed && i.expiry > now)
    .sort((a, b) => b.expiry - a.expiry)
    .slice(0, MAX_ITEMS)
    .map(i => ({
      node: i.node,
      description: i.description,
      attacker: i.attacker?.faction ?? "Unknown",
      defender: i.defender?.faction ?? "Unknown",
      completion: Math.min(100, Math.floor(i.completion ?? 0)),
      expiry: i.expiry
    }));
}

/** Warframe-style hunt view (Sortie / Archon Hunt) */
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
      hazards: (v.levelAuras ?? []).map(aura => typeof aura === "string" ? aura : aura.name ?? aura.description ?? "").filter(Boolean),
      deviation: v.deviation?.name,
      deviationDescription: v.deviation?.description,
      risks: (v.risks ?? []).map(risk => `${risk.isHard ? "Elite" : "Standard"}: ${risk.name}${risk.description ? ` — ${risk.description}` : ""}`)
    }))
  };
}

export function sortieView(data, now) {
  return huntView(data.sortie, now);
}

export function archonHuntView(data, now) {
  return huntView(data.archonHunt, now);
}

/** Overframe-enhanced sortie view */
export function overframeSortieView(data, now) {
  const sortie = data?.sortie;
  if (!sortie) return null;
  return {
    boss: sortie.boss,
    faction: sortie.faction,
    expiry: sortie.expiry,
    missions: sortie.missions?.map(m => ({
      missionType: m.missionType,
      modifier: m.modifier ?? "None",
      node: m.node
    })) || []
  };
}

/** Overframe-enhanced Archon Hunt view */
export function overframeArchonHuntView(data, now) {
  const hunt = data?.archonHunt;
  if (!hunt) return null;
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
    })) || []
  };
}

/** Nightwave view */
export function nightwaveView(data, now) {
  const nightwave = data?.nightwave;
  if (!nightwave) return null;
  return {
    season: nightwave.season,
    tag: nightwave.tag,
    expiry: nightwave.expiry,
    challenges: (nightwave.activeChallenges ?? [])
      .filter(c => isActive(c, now))
      .sort(byExpiry)
      .slice(0, MAX_ITEMS)
      .map(c => ({
        title: c.title,
        description: c.desc,
        reputation: c.reputation,
        isElite: Boolean(c.isElite),
        isDaily: Boolean(c.isDaily),
        expiry: c.expiry
      }))
  };
}

/** Event views */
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

/** Warframe alert views */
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

/** Overframe-specific alerts (timed missions with syndicates, sorties-style) */
export function overframeAlertViews(data, now) {
  if (!data?.alerts) return [];
  return data.alerts
    .filter(a => isActive(a, now))
    .sort(byExpiry)
    .slice(0, MAX_ITEMS)
    .map(a => ({
      missionType: a.mission?.type ?? "Unknown",
      node: a.mission?.node ?? "Unknown node",
      reward: a.mission?.reward?.count ?? "Reward",
      expiry: a.expiry
    }));
}
