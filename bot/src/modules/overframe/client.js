export const OVERFRAME_BASE = "https://overframe.gg/api";
export const OVERFRAME_WORLDSTATE = `${OVERFRAME_BASE}/world-state`;
export const OVERFRAME_ITEMS = `${OVERFRAME_BASE}/items`;

/** Fetch the current world state from overframe.gg */
export async function fetchWorldState({ fetchImpl = fetch, logger } = {}) {
  try {
    const res = await fetchImpl(OVERFRAME_WORLDSTATE, {
      headers: {
        "User-Agent": "CephalonVeyl-Discord-Bot/0.1 (+https://github.com/c0def4ce/Cephalon_Veyl)",
        Accept: "application/json"
      }
    });
    if (!res.ok) {
      logger?.warn(`overframe.world-state responded ${res.status}`);
      return null;
    }
    const data = await res.json();
    return data;
  } catch (err) {
    logger?.warn("overframe.world-state fetch error:", err);
    return null;
  }
}

/** Fetch item data from overframe.gg */
export async function fetchItem({ slug, fetchImpl = fetch, logger } = {}) {
  try {
    const res = await fetchImpl(`${OVERFRAME_ITEMS}/${slug}`, {
      headers: {
        "User-Agent": "CephalonVeyl-Discord-Bot/0.1 (+https://github.com/c0def4ce/Cephalon_Veyl)",
        Accept: "application/json"
      }
    });
    if (!res.ok) {
      logger?.warn(`overframe.item ${slug} responded ${res.status}`);
      return null;
    }
    const data = await res.json();
    return data;
  } catch (err) {
    logger?.warn("overframe.item fetch error:", err);
    return null;
  }
}

export function createOverframeClient({ fetchImpl = fetch, logger } = {}) {
  return Object.freeze({
    worldState: () => fetchWorldState({ fetchImpl, logger }),
    item: slug => fetchItem({ slug, fetchImpl, logger })
  });
}
