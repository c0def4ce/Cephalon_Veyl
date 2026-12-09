import { cacheGet, cachePut } from "./storage.js";

export const MARKET_API = "https://api.warframe.market/v2";
export const MARKET_ASSETS = "https://warframe.market/static/assets/";
const USER_AGENT = "ORDIS-Companion/0.3 (+https://ordis-bot.c0def4ce.workers.dev/)";
const ITEMS_TTL_S = 6 * 60 * 60;
const ITEM_TTL_S = 60 * 60;
const TOP_TTL_S = 60;

export class MarketError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "MarketError";
    this.status = status;
  }
}

export function assetUrl(path) {
  return path ? `${MARKET_ASSETS}${path}` : null;
}

async function marketGet(path) {
  const response = await fetch(`${MARKET_API}${path}`, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json", Language: "en", Platform: "pc" },
    cf: { cacheTtl: 30, cacheEverything: true }
  });
  if (response.status === 404) throw new MarketError("Not found", 404);
  if (!response.ok) throw new MarketError(`warframe.market responded with HTTP ${response.status}`);
  const body = await response.json();
  if (body.error || !("data" in body)) throw new MarketError("warframe.market returned an unexpected response");
  return body.data;
}

function toItemSummary(item) {
  const en = item.i18n?.en ?? {};
  return { id: item.id, slug: item.slug, name: en.name ?? item.slug, thumb: en.thumb ?? null, tags: item.tags ?? [] };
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
    reqMasteryRank: item.reqMasteryRank ?? null
  };
}

function toRivenWeapon(weapon) {
  const en = weapon.i18n?.en ?? {};
  return {
    id: weapon.id,
    slug: weapon.slug,
    name: en.name ?? weapon.slug,
    rivenType: weapon.rivenType ?? null,
    disposition: weapon.disposition ?? null,
    reqMasteryRank: weapon.reqMasteryRank ?? null
  };
}

function toRivenAttribute(attribute) {
  return {
    slug: attribute.slug,
    name: attribute.i18n?.en?.name ?? attribute.slug,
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
    seller: {
      name: order.user?.ingameName ?? "Unknown",
      status: order.user?.status ?? "unknown",
      reputation: order.user?.reputation ?? null
    }
  };
}

async function cachedOrLoad(kv, key, ttlSeconds, load) {
  const cached = await cacheGet(kv, key);
  if (cached) return cached;
  const data = await load();
  await cachePut(kv, key, data, ttlSeconds);
  return data;
}

export function createMarket(env) {
  const kv = env.ORDIS_KV;
  return {
    items() {
      return cachedOrLoad(kv, "market:items", ITEMS_TTL_S, async () => (await marketGet("/items")).map(toItemSummary));
    },

    item(slug) {
      return cachedOrLoad(kv, `market:item:${slug}`, ITEM_TTL_S, async () => toItemDetail(await marketGet(`/item/${encodeURIComponent(slug)}`)));
    },

    async topOrders(slug) {
      const data = await marketGet(`/orders/item/${encodeURIComponent(slug)}/top`);
      return { sell: (data.sell ?? []).map(toOrder), buy: (data.buy ?? []).map(toOrder), fetchedAt: Date.now() };
    },

    rivenWeapons() {
      return cachedOrLoad(kv, "market:riven-weapons", ITEMS_TTL_S, async () => (await marketGet("/riven/weapons")).map(toRivenWeapon));
    },

    rivenAttributes() {
      return cachedOrLoad(kv, "market:riven-attributes", ITEMS_TTL_S, async () => (await marketGet("/riven/attributes")).map(toRivenAttribute));
    }
  };
}
