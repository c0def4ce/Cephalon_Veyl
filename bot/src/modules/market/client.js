export const MARKET_API = "https://api.warframe.market/v2";
export const MARKET_ASSETS = "https://warframe.market/static/assets/";
export const ITEMS_TTL_MS = 6 * 60 * 60 * 1000;
export const ITEM_TTL_MS = 60 * 60 * 1000;
export const TOP_ORDERS_TTL_MS = 60 * 1000;
export const RECENT_ORDERS_TTL_MS = 60 * 1000;
const MIN_INTERVAL_MS = 350;

export class MarketUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = "MarketUnavailableError";
  }
}

export class MarketNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "MarketNotFoundError";
  }
}

export function assetUrl(path) {
  return path ? `${MARKET_ASSETS}${path}` : null;
}

function toItemSummary(item) {
  const en = item.i18n?.en ?? {};
  return {
    id: item.id,
    slug: item.slug,
    name: en.name ?? item.slug,
    thumb: en.thumb ?? null,
    tags: item.tags ?? []
  };
}

function toItemDetail(item) {
  const en = item.i18n?.en ?? {};
  return {
    id: item.id,
    slug: item.slug,
    name: en.name ?? item.slug,
    description: en.description ?? null,
    wikiLink: en.wikiLink ?? null,
    thumb: en.thumb ?? null,
    tags: item.tags ?? [],
    ducats: item.ducats ?? null,
    vaulted: item.vaulted ?? null,
    maxRank: item.maxRank ?? null,
    reqMasteryRank: item.reqMasteryRank ?? null,
    tradable: item.tradable ?? null
  };
}

function toRivenWeapon(weapon) {
  const en = weapon.i18n?.en ?? {};
  return {
    id: weapon.id,
    slug: weapon.slug,
    name: en.name ?? weapon.slug,
    thumb: en.thumb ?? null,
    rivenType: weapon.rivenType ?? null,
    disposition: weapon.disposition ?? null,
    reqMasteryRank: weapon.reqMasteryRank ?? null
  };
}

function toRivenAttribute(attribute) {
  return {
    slug: attribute.slug,
    name: attribute.i18n?.en?.name ?? attribute.slug,
    prefix: attribute.prefix ?? null,
    suffix: attribute.suffix ?? null,
    unit: attribute.unit ?? null,
    positiveOnly: Boolean(attribute.positiveOnly),
    negativeOnly: Boolean(attribute.negativeOnly),
    exclusiveTo: attribute.exclusiveTo ?? []
  };
}

function toOrder(order) {
  return {
    platinum: order.platinum,
    quantity: order.quantity,
    perTrade: order.perTrade ?? null,
    rank: order.rank ?? null,
    seller: {
      name: order.user?.ingameName ?? "Unknown",
      status: order.user?.status ?? "unknown",
      reputation: order.user?.reputation ?? null,
      platform: order.user?.platform ?? null
    }
  };
}

function toRecentOrder(order) {
  return {
    id: String(order.id ?? ""),
    type: order.type,
    platinum: Number(order.platinum),
    quantity: Number(order.quantity) || 1,
    perTrade: order.perTrade ?? null,
    rank: order.rank ?? null,
    visible: order.visible !== false,
    createdAt: order.createdAt ?? null,
    itemId: order.itemId ?? null,
    user: {
      ingameName: order.user?.ingameName ?? "Unknown",
      status: order.user?.status ?? "unknown",
      platform: order.user?.platform ?? null
    }
  };
}

export function createMarketClient({
  fetchImpl = fetch,
  baseUrl = MARKET_API,
  userAgent,
  platform = "pc",
  language = "en",
  minIntervalMs = MIN_INTERVAL_MS,
  timeoutMs = 10_000,
  now = () => Date.now(),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  logger
} = {}) {
  let queue = Promise.resolve();
  let lastRequestAt = -Infinity;
  const store = new Map();
  const pending = new Map();

  function throttled(task) {
    const run = async () => {
      const wait = lastRequestAt + minIntervalMs - now();
      if (wait > 0) await sleep(wait);
      lastRequestAt = now();
      return task();
    };
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  }

  async function request(path) {
    const response = await throttled(() => fetchImpl(`${baseUrl}${path}`, {
      headers: {
        "User-Agent": userAgent,
        Accept: "application/json",
        Language: language,
        Platform: platform
      },
      signal: AbortSignal.timeout(timeoutMs)
    }));

    if (response.status === 404) throw new MarketNotFoundError(`Not found: ${path}`);
    if (!response.ok) throw new MarketUnavailableError(`warframe.market responded with HTTP ${response.status}`);

    let body;
    try {
      body = await response.json();
    } catch {
      throw new MarketUnavailableError("warframe.market returned invalid JSON");
    }
    if (body.error || !("data" in body)) {
      throw new MarketUnavailableError("warframe.market returned an unexpected response");
    }
    return body.data;
  }

  async function cached(key, ttlMs, loader) {
    const entry = store.get(key);
    if (entry && now() - entry.fetchedAt < ttlMs) {
      return { data: entry.data, fetchedAt: entry.fetchedAt, stale: false };
    }

    if (!pending.has(key)) {
      pending.set(key, loader()
        .then(data => {
          store.set(key, { data, fetchedAt: now() });
          return store.get(key);
        })
        .finally(() => pending.delete(key)));
    }

    try {
      const fresh = await pending.get(key);
      return { data: fresh.data, fetchedAt: fresh.fetchedAt, stale: false };
    } catch (error) {
      if (error instanceof MarketNotFoundError) throw error;
      logger?.warn("Market refresh failed", { key, error });
      if (entry) return { data: entry.data, fetchedAt: entry.fetchedAt, stale: true };
      throw error;
    }
  }

  function mergeRecentOrders(orders) {
    const merged = new Map();
    for (const order of [...(store.get("recent")?.data ?? []), ...(Array.isArray(orders) ? orders : [])]) {
      const normalized = toRecentOrder(order);
      if (!normalized.id || !["buy", "sell"].includes(normalized.type) || !Number.isFinite(normalized.platinum)) continue;
      merged.set(normalized.id, normalized);
    }
    const data = [...merged.values()]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 500);
    store.set("recent", { data, fetchedAt: now() });
    return data;
  }

  return {
    items() {
      return cached("items", ITEMS_TTL_MS, async () => (await request("/items")).map(toItemSummary));
    },

    cachedItems() {
      return store.get("items")?.data ?? null;
    },

    cachedRivenWeapons() {
      return store.get("riven:weapons")?.data ?? null;
    },

    cachedRivenAttributes() {
      return store.get("riven:attributes")?.data ?? null;
    },

    rivenWeapons() {
      return cached("riven:weapons", ITEMS_TTL_MS, async () => (await request("/riven/weapons")).map(toRivenWeapon));
    },

    rivenAttributes() {
      return cached("riven:attributes", ITEMS_TTL_MS, async () => (await request("/riven/attributes")).map(toRivenAttribute));
    },

    item(slug) {
      return cached(`item:${slug}`, ITEM_TTL_MS, async () => toItemDetail((await request(`/item/${encodeURIComponent(slug)}`))));
    },

    topOrders(slug) {
      return cached(`top:${slug}`, TOP_ORDERS_TTL_MS, async () => {
        const data = await request(`/orders/item/${encodeURIComponent(slug)}/top`);
        return { sell: (data.sell ?? []).map(toOrder), buy: (data.buy ?? []).map(toOrder) };
      });
    },

    recentOrders() {
      return cached("recent", RECENT_ORDERS_TTL_MS, async () => {
        const data = await request("/orders/recent");
        return mergeRecentOrders((Array.isArray(data) ? data : []).filter(order => order?.visible !== false));
      });
    },

    async refreshRecentOrders() {
      const data = await request("/orders/recent");
      return {
        data: mergeRecentOrders((Array.isArray(data) ? data : []).filter(order => order?.visible !== false)),
        fetchedAt: now(),
        stale: false
      };
    },

    mergeRecentOrders(orders) {
      return { data: mergeRecentOrders(orders), fetchedAt: now(), stale: false };
    }
  };
}
