const MAX_ITEMS = 10;

/** Parse overframe world-state into CEPHALON VEYL views */
export function overframeWorldStateViews(data, now) {
  if (!data) return null;

  const active = { fissures, invasions, sorties, archonHunt, nightwave, events, alerts } = data;

  const views = {};

  // Fissures
  if (active.fissures && active.fissures.length > 0) {
    views.fissures = active.fissures
      .filter(f => f.expiry > now)
      .sort((a, b) => a.expiry - b.expiry)
      .slice(0, MAX_ITEMS)
      .map(f => ({
        node: f.node,
        missionType: f.missionType,
        tier: f.tier,
        enemy: f.enemy,
        isStorm: f.isStorm,
        isHard: f.isHard,
        expiry: new Date(f.expiry)
      }));
  }

  // Invasions
  if (active.invasions && active.invasions.length > 0) {
    views.invasions = active.invasions
      .filter(i => !i.completed && i.expiry > now)
      .sort((a, b) => b.expiry - a.expiry)
      .slice(0, MAX_ITEMS)
      .map(i => ({
        node: i.node,
        description: i.description,
        attacker: i.attacker?.faction ?? "Unknown",
        defender: i.defender?.faction ?? "Unknown",
        completion: Math.min(100, Math.floor(i.completion ?? 0)),
        expiry: new Date(i.expiry)
      }));
  }

  // Sortie
  if (active.sortie) {
    views.sortie = {
      boss: active.sortie.boss,
      faction: active.sortie.faction,
      expiry: new Date(active.sortie.expiry)
    };
  }

  // Archon Hunt
  if (active.archonHunt) {
    views.archonHunt = {
      boss: active.archonHunt.boss,
      faction: active.archonHunt.faction,
      expiry: new Date(active.archonHunt.expiry),
      missions: (active.archonHunt.variants ?? []).map(v => ({
        missionType: v.missionType,
        node: v.node
      }))
    };
  }

  // Nightwave
  if (active.nightwave) {
    views.nightwave = {
      season: active.nightwave.season,
      tag: active.nightwave.tag,
      expiry: new Date(active.nightwave.expiry),
      challenges: (active.nightwave.challenges ?? []).filter(c => c.expiry > now).slice(0, MAX_ITEMS).map(c => ({
        title: c.title,
        description: c.desc,
        reputation: c.reputation,
        isElite: c.isElite,
        isDaily: c.isDaily,
        expiry: new Date(c.expiry)
      }))
    };
  }

  // Events
  if (active.events && active.events.length > 0) {
    views.events = active.events
      .filter(e => e.expiry > now)
      .sort((a, b) => a.expiry - b.expiry)
      .slice(0, MAX_ITEMS)
      .map(e => ({
        description: e.description ?? "Unnamed event",
        node: e.node ?? null,
        expiry: new Date(e.expiry)
      }));
  }

  // Alerts
  if (active.alerts && active.alerts.length > 0) {
    views.alerts = active.alerts
      .filter(a => a.expiry > now)
      .sort((a, b) => a.expiry - b.expiry)
      .slice(0, MAX_ITEMS)
      .map(a => ({
        missionType: a.mission?.type ?? "Unknown",
        node: a.mission?.node ?? "Unknown node",
        reward: a.mission?.reward?.asString ?? "Unknown reward",
        expiry: new Date(a.expiry)
      }));
  }

  return views;
}

/** Parse overframe item data */
export function overframeItemViews(data) {
  if (!data) return null;
  return {
    name: data.name,
    url: data.url,
    thumbnail: data.thumbnail,
    description: data.description,
    wiki: data.wiki,
    market_price: data.market_price,
    ducat_value: data.ducat_value,
    rarity: data.rarity,
    type: data.type
  };
}