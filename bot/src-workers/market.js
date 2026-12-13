import { cacheGet, cachePut } from "./storage.js";

export const MARKET_API = "https://api.warframe.market/v2";
export const MARKET_ASSETS = "https://warframe.market/static/assets/";
const USER_AGENT = "CephalonVeyl-Companion/0.3 (+https://ordis-bot.c0def4ce.workers.dev/)";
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

// warframe.market's API is fronted by a managed challenge that blocks
// Cloudflare Worker subrequests, so the live riven feed uses rivens.wf, which
// exposes the same listings over an open JSON API.
const RIVENS_API = "https://rivens.wf/api/v1";

function rivenSlug(name) {
  return String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function toRivensWeapon(weapon) {
  const name = weapon.displayName || "";
  return {
    id: weapon.id,
    slug: rivenSlug(name),
    name,
    rivenType: String(weapon.type || "").toLowerCase() || null,
    disposition: Number.isFinite(Number(weapon.variants?.[name])) ? Number(weapon.variants[name]) : null,
    reqMasteryRank: null
  };
}

function toRivensListing(listing) {
  const positives = (listing.stats?.positives || []).map(stat => ({
    slug: rivenSlug(stat.stat), name: stat.stat, value: stat.value, positive: true, grade: stat.grade ?? null
  }));
  const negative = listing.stats?.negative;
  const attributes = negative
    ? [...positives, { slug: rivenSlug(negative.stat), name: negative.stat, value: negative.value, positive: false, grade: negative.grade ?? null }]
    : positives;
  const price = Number(listing.buyoutPlat ?? listing.minOfferPlat ?? 0);
  return {
    id: listing.rivenId,
    price,
    startingPrice: listing.minOfferPlat ?? null,
    buyoutPrice: listing.buyoutPlat ?? null,
    directSell: listing.mode === "BUYOUT",
    mode: listing.mode || null,
    created: listing.createdAt ?? null,
    updated: null,
    note: listing.notes || "",
    weaponSlug: rivenSlug(listing.weaponName),
    name: listing.weaponName ?? null,
    type: listing.weaponType ?? null,
    rerolls: listing.rerolls ?? 0,
    polarity: listing.polarity ?? null,
    mastery: listing.mr ?? null,
    rank: listing.rank ?? null,
    attributes,
    seller: {
      name: listing.seller?.name ?? "Unknown",
      status: "unknown",
      reputation: null,
      slug: listing.seller?.slug ?? null
    },
    url: listing.url ? `https://rivens.wf${listing.url}` : "https://rivens.wf/marketplace",
    source: "rivens.wf"
  };
}

// warframe.market answers differently depending on Accept: a browser-style
// request gets an empty auction payload, and Worker subrequests are stopped by
// its managed challenge. Microlink renders the target in a real browser, which
// is reachable from Workers and passes the challenge, and returns the page
// body so we can recover the JSON for recent orders and reference feeds.
const MICROLINK_ENDPOINT = "https://api.microlink.io/";

function decodeHtmlEntities(text) {
  return text
    .replace(/&quot;/g, "\"")
    .replace(/&#0?34;/g, "\"")
    .replace(/&#x22;/gi, "\"")
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

async function microlinkJson(env, target) {
  const params = new URLSearchParams({
    url: target,
    meta: "false",
    "data.content.selector": "body",
    "data.content.type": "text"
  });
  if (env.MICROLINK_API_KEY) params.set("apiKey", env.MICROLINK_API_KEY);
  const response = await fetch(`${MICROLINK_ENDPOINT}?${params}`, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(8_000),
    cf: { cacheTtl: 60, cacheEverything: true }
  });
  if (!response.ok) throw new MarketError(`Market reader responded with HTTP ${response.status}`);
  const body = await response.json();
  const raw = body?.data?.content;
  if (typeof raw !== "string") throw new MarketError("Market reader returned no content");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new MarketError("Market reader returned no JSON");
  try {
    return JSON.parse(decodeHtmlEntities(raw.slice(start, end + 1)));
  } catch {
    throw new MarketError("Market reader returned invalid JSON");
  }
}

async function wfmRecentOrders(env) {
  const body = await microlinkJson(env, `${MARKET_API}/orders/recent`);
  const orders = Array.isArray(body?.data) ? body.data : [];
  if (!orders.length) throw new MarketError("warframe.market returned no recent orders");
  return { source: "warframe.market", data: orders.slice(0, 200) };
}

const RIVEN_MARKET = "https://riven.market";
const RIVEN_MARKET_TTL_S = 5 * 60;

function dataAttr(block, name) {
  const match = new RegExp(`data-${name}="([^"]*)"`).exec(block);
  return match ? decodeHtmlEntities(match[1]).trim() : null;
}

function rivenStatName(statNames, code) {
  const entry = statNames?.[code];
  if (entry?.name) return entry.name;
  return String(code || "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim();
}

function parseRivenMarketListings(html, statNames) {
  const listings = [];
  const chunks = String(html || "").split('<div class="riven "').slice(1);
  for (const block of chunks) {
    const id = /id="riven_(\d+)"/.exec(block)?.[1];
    const weapon = dataAttr(block, "weapon");
    const price = Number(dataAttr(block, "price"));
    if (!id || !weapon || !Number.isFinite(price) || price <= 0) continue;

    const negative = /class="stat neg"/.test(block);
    const stats = [];
    for (let index = 1; index <= 4; index += 1) {
      const code = dataAttr(block, `stat${index}`);
      if (!code) continue;
      const value = Number(dataAttr(block, `stat${index}val`));
      if (!Number.isFinite(value)) continue;
      stats.push({
        slug: rivenSlug(code),
        name: rivenStatName(statNames, code),
        value,
        positive: !(negative && index === 4)
      });
    }

    const sellerMatch = /class="attribute seller[^"]*">\s*([^<]+?)\s*<br>\s*\(([^)]+)\)/.exec(block);
    const status = /class="attribute online ([a-z]+)/.exec(block)?.[1] || "unknown";
    const weaponName = weapon.replace(/_/g, " ");

    listings.push({
      id: `riven-market-${id}`,
      price,
      startingPrice: null,
      buyoutPrice: price,
      directSell: true,
      mode: "BUYOUT",
      created: null,
      age: dataAttr(block, "age"),
      updated: null,
      note: "",
      weaponSlug: rivenSlug(weaponName),
      name: weaponName,
      type: dataAttr(block, "wtype"),
      rerolls: Number(dataAttr(block, "rerolls")) || 0,
      polarity: dataAttr(block, "polarity"),
      mastery: Number(dataAttr(block, "mr")) || null,
      rank: Number(dataAttr(block, "rank")) || null,
      attributes: stats,
      seller: {
        name: sellerMatch?.[1]?.trim() || "Unknown",
        status,
        reputation: null,
        platform: sellerMatch?.[2]?.trim() || null
      },
      url: `${RIVEN_MARKET}/list/ALL/${encodeURIComponent(weapon)}`,
      source: "riven.market"
    });
  }
  return listings;
}

async function rivenStatNamesGet(env) {
  try {
    const response = await env.ASSETS.fetch(new Request("https://assets.local/assets/market/riven-stat-names.json"));
    if (!response.ok) return {};
    const map = await response.json();
    return map && typeof map === "object" ? map : {};
  } catch {
    return {};
  }
}

async function rivenMarketAuctionsGet(env, weaponSlug = "") {
  const params = new URLSearchParams({
    baseurl: "Lw==",
    platform: "ALL",
    limit: "100",
    recency: "-1",
    veiled: "false",
    onlinefirst: "false",
    polarity: "all",
    rank: "all",
    mastery: "16",
    weapon: weaponSlug || "Any",
    stats: "Any",
    neg: "Any",
    price: "99999",
    rerolls: "",
    sort: "time",
    direction: "ASC",
    page: "1"
  });
  const response = await fetch(`${RIVEN_MARKET}/_modules/riven/showrivens.php?${params}`, {
    headers: {
      Accept: "text/html, */*; q=0.01",
      "User-Agent": USER_AGENT,
      "X-Requested-With": "XMLHttpRequest",
      Referer: `${RIVEN_MARKET}/list/ALL`
    },
    signal: AbortSignal.timeout(8_000),
    cf: { cacheTtl: 60, cacheEverything: true }
  });
  if (!response.ok) throw new MarketError(`riven.market responded with HTTP ${response.status}`);
  const html = await response.text();
  const listings = parseRivenMarketListings(html, await rivenStatNamesGet(env));
  const filtered = weaponSlug ? listings.filter(auction => auction.weaponSlug === weaponSlug) : listings;
  if (!filtered.length) throw new MarketError("riven.market returned no listings");
  return filtered.slice(0, 40);
}

async function rivensGet(path) {
  const response = await fetch(`${RIVENS_API}${path}`, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
    cf: { cacheTtl: 60, cacheEverything: true }
  });
  if (!response.ok) throw new MarketError(`rivens.wf responded with HTTP ${response.status}`);
  return response.json();
}

async function rivensAuctionsGet(weaponSlug = "") {
  const body = await rivensGet("/listings?limit=100");
  const listings = Array.isArray(body?.listings) ? body.listings : [];
  const auctions = listings
    .map(toRivensListing)
    .filter(auction => auction.weaponSlug && Number.isFinite(auction.price) && auction.price > 0)
    .sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime());
  return weaponSlug ? auctions.filter(auction => auction.weaponSlug === weaponSlug) : auctions.slice(0, 40);
}

async function rivensWeaponsGet() {
  const body = await rivensGet("/weapons?limit=1000");
  const weapons = Array.isArray(body?.weapons) ? body.weapons : [];
  if (!weapons.length) throw new MarketError("rivens.wf returned no riven weapons");
  return weapons.map(toRivensWeapon).filter(weapon => weapon.slug && weapon.name);
}

async function rivenAttributesGet(env) {
  const response = await env.ASSETS.fetch(new Request("https://assets.local/assets/market/riven-attributes.json"));
  if (!response.ok) throw new MarketError("The Riven attribute reference is unavailable");
  const attributes = await response.json();
  if (!Array.isArray(attributes)) throw new MarketError("The Riven attribute reference is malformed");
  return attributes;
}

async function recentOrdersGet(env) {
  if (env.GATEWAY) {
    try {
      const response = await env.GATEWAY
        .get(env.GATEWAY.idFromName("main"))
        .fetch("https://gateway.internal/market-feed");
      if (response.ok) {
        const feed = await response.json();
        if (Array.isArray(feed?.data) && feed.data.length) {
          const feedAge = Date.now() - new Date(feed.updatedAt || 0).getTime();
          return {
            source: "warframe.market",
            data: feed.data,
            updatedAt: feed.updatedAt ?? null,
            lastOrderAt: feed.lastOrderAt ?? null,
            streaming: Boolean(feed.connected) && feedAge < 90_000
          };
        }
      }
    } catch {
      // Continue with the cached snapshot or the public fallbacks below.
    }
  }

  const liveFeed = await env.ORDIS_KV.get("market:relay:recent", "json").catch(() => null);
  const liveFeedAge = Date.now() - new Date(liveFeed?.updatedAt || 0).getTime();
  if (Array.isArray(liveFeed?.data) && liveFeed.data.length && liveFeedAge < 2 * 60_000) {
    return {
      source: "warframe.market",
      data: liveFeed.data,
      updatedAt: liveFeed.updatedAt ?? null,
      lastOrderAt: liveFeed.lastOrderAt ?? null,
      streaming: Boolean(liveFeed.connected)
    };
  }

  if (env.MARKET_RELAY_URL && env.MARKET_RELAY_TOKEN) {
    try {
      const response = await fetch(`${env.MARKET_RELAY_URL.replace(/\/+$/, "")}/recent`, {
        headers: { Authorization: `Bearer ${env.MARKET_RELAY_TOKEN}`, Accept: "application/json" },
        signal: AbortSignal.timeout(8_000)
      });
      if (response.ok) {
        const body = await response.json();
        const data = Array.isArray(body) ? body : (body?.data ?? body?.orders ?? []);
        if (Array.isArray(data) && data.length) return { source: "warframe.market", data };
      }
    } catch {
      // Fall through to the reader and then the open riven feed below.
    }
  }

  try {
    return await wfmRecentOrders(env);
  } catch {
    // Fall through to the open riven feed below.
  }

  const body = await rivensGet("/listings?limit=100");
  const listings = (Array.isArray(body?.listings) ? body.listings : [])
    .filter(listing => listing.mode === "BUYOUT" && Number(listing.buyoutPlat) > 0)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return {
    source: "rivens.wf",
    data: listings.map(listing => ({
      id: `rivens-${listing.rivenId}`,
      type: "sell",
      platinum: listing.buyoutPlat,
      quantity: 1,
      visible: true,
      createdAt: listing.createdAt,
      itemName: listing.weaponName,
      itemUrl: listing.url ? `https://rivens.wf${listing.url}` : "https://rivens.wf/marketplace",
      kind: "Riven",
      user: { ingameName: listing.seller?.name ?? "Unknown", status: "unknown", platform: "pc" }
    }))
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

    recentOrders() {
      return recentOrdersGet(env);
    },

    rivenWeapons() {
      return cachedOrLoad(kv, "market:riven-weapons:rivenswf", ITEMS_TTL_S, () => rivensWeaponsGet());
    },

    rivenAttributes() {
      return cachedOrLoad(kv, "market:riven-attributes:static", ITEMS_TTL_S, () => rivenAttributesGet(env));
    },

    rivenAuctions(weaponSlug = "") {
      const key = `market:riven-auctions:live:${weaponSlug || "recent"}`;
      return cachedOrLoad(kv, key, RIVEN_MARKET_TTL_S, async () => {
        try {
          return await rivenMarketAuctionsGet(env, weaponSlug);
        } catch {
          return rivensAuctionsGet(weaponSlug);
        }
      });
    }
  };
}
