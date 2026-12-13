export const DROPS_SEARCH_URL = "https://api.warframestat.us/drops/search/";
const USER_AGENT = "CephalonVeyl-Companion/0.3 (+https://ordis-bot.c0def4ce.workers.dev/)";
export const MAX_DROP_QUERY_LENGTH = 80;
const REFINEMENT_SUFFIX = /\s*\((?:Intact|Exceptional|Flawless|Radiant)\)\s*$/i;

export function normalizeDropQuery(value) {
  const query = String(value ?? "").trim().replace(/\s+/g, " ");
  if (query.length < 2 || query.length > MAX_DROP_QUERY_LENGTH) return null;
  return query;
}

function normalizePlace(value) {
  return String(value ?? "").replace(REFINEMENT_SUFFIX, "").trim();
}

/**
 * Group raw WFCD drop rows by item and collapse relic-refinement variants of
 * the same location down to their best chance.
 */
export function summarizeDrops(rows, { perItem = 8, maxItems = 6 } = {}) {
  if (!Array.isArray(rows)) return [];
  const grouped = new Map();
  for (const row of rows) {
    const item = String(row?.item ?? "").trim();
    const place = normalizePlace(row?.place);
    const chance = Number(row?.chance);
    if (!item || !place || !Number.isFinite(chance)) continue;
    if (!grouped.has(item)) grouped.set(item, new Map());
    const sources = grouped.get(item);
    const current = sources.get(place);
    if (!current || chance > current.chance) {
      sources.set(place, { place, rarity: String(row?.rarity ?? "Unknown"), chance });
    }
  }
  return [...grouped.entries()]
    .slice(0, maxItems)
    .map(([item, sources]) => ({
      item,
      sources: [...sources.values()]
        .sort((a, b) => b.chance - a.chance)
        .slice(0, perItem)
    }));
}

export async function searchDrops(query, { fetchImpl = fetch, perItem, maxItems } = {}) {
  const normalized = normalizeDropQuery(query);
  if (!normalized) return { query: "", items: [] };
  const response = await fetchImpl(`${DROPS_SEARCH_URL}${encodeURIComponent(normalized)}`, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(8_000),
    cf: { cacheTtl: 3600, cacheEverything: true }
  });
  if (!response.ok) throw new Error(`Drop source responded with HTTP ${response.status}`);
  const rows = await response.json();
  return { query: normalized, items: summarizeDrops(rows, { perItem, maxItems }) };
}
