const STORE_KEY = "cephalonVeyl.state.v1"; // operational-interface
const LEGACY_STORE_KEY = "ordis.state.v1";
const SESSION_START = Date.now();
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CEPHALON_VEYL_ADD_TO_SERVER_URL = "https://discord.com/oauth2/authorize?client_id=1579898887999725610&scope=bot%20applications.commands&permissions=1099784612950&response_type=code&redirect_uri=https%3A%2F%2Fordis-bot.c0def4ce.workers.dev%2Fauth%2Fcallback";
const WARFRAME_MARKET = "https://warframe.market";
const WARFRAME_MARKET_WS = "wss://ws.warframe.market/socket";
const WARFRAME_MARKET_AUCTIONS = "https://warframe.market/auctions";
const RIVENS_WF = "https://rivens.wf/marketplace";
const RIVEN_MARKET_LIST = "https://riven.market/list/ALL";
const WARFRAME_MARKET_DOCS = "https://docs.warframe.market/docs/intro/";
const MARKET_ATTRIBUTION = "warframe.market API · PC";
const WARFRAME_ITEM_IMAGES = {
  "Arcane Energize": "ArcaneProjectionBI.png",
  "Wisp Prime": "WispPrime.png",
  "Wisp Prime Set": "WispPrime.png",
  "Galvanized Diffusion": "WeaponFireIterationsSPModMods.jpg",
  "Primed Continuity": "AbilityDurationMod.jpg",
  "Ash Prime": "AshPrime.png",
  "Ash Prime Set": "AshPrime.png",
  "Orokin Catalyst": "ComponentCatalyst.png",
  "Kavasa Prime Kubrow Collar": "KubrowCollarPrimeA.png",
  Rubico: "Rubico.png",
  Soma: "Soma.png",
  Lenz: "Lenz.png",
  Kohm: "Kohm.png",
  "Kuva Bramma": "KuvaGrnBow.png",
  "Kuva Hek": "KuvaHek.png",
  "Kuva Nukor": "KuvaNukor.png",
  "Kuva Ogris": "KuvaLichOgrisSkin.png",
  "Lith C1": "RelicLithA.png",
  "Meso A1": "RelicMesoA.png",
  "Neo B2": "RelicNeoA.png",
  Lith: "RelicLithA.png",
  Meso: "RelicMesoA.png",
  Neo: "RelicNeoA.png"
};

const defaults = {
  lastView: "Overview",
  watchlist: [],
  progress: { masteryRank: "", masteryXp: "", goals: [] },
  notify: { worldState: true, market: true, riven: false, lich: true },
  prefs: { defaultView: "Overview", rememberView: true, reduceMotion: false, toasts: true, theme: "dark" }
};

const SAMPLE = {
  worldState: [],
  market: [], riven: [], lich: [], relics: []
};

const REFINEMENTS = ["Intact", "Exceptional", "Flawless", "Radiant"];
let marketItems = [];
let marketItemsFetchedAt = null;
let marketItemsUnavailable = false;
let marketById = new Map();
let recentMarketListings = [];
let recentMarketFetchedAt = null;
let recentMarketUnavailable = false;
let recentMarketSource = null;
let recentMarketStreaming = false;
let recentMarketUpdatedAt = null;
let recentMarketLoading = false;

let wfmWs = null;
let wfmWsStatus = "offline"; // offline | connecting | live | error
let wfmWsOnline = null;
let wfmWsLastEventAt = null;
let wfmWsReconnectTimer = null;
let wfmWsWanted = false;

function wfmWsLabel() {
  if (wfmWsStatus === "live") return `LIVE WS${wfmWsOnline?.connections ? ` ? ${wfmWsOnline.connections} online` : ""}`;
  if (wfmWsStatus === "connecting") return "CONNECTING WS";
  if (wfmWsStatus === "error") return "WS RETRYING";
  return "WS OFFLINE";
}

function wfmOrderToListing(order) {
  if (!order || typeof order !== "object") return null;
  const type = String(order.type || order.order_type || "sell").toLowerCase();
  const platinum = Number(order.platinum);
  if (!Number.isFinite(platinum) || platinum <= 0) return null;
  const itemId = order.itemId || order.item_id || order.item?.id || order.item || null;
  const item = itemId ? marketById.get(String(itemId)) : null;
  const itemName = item?.name || order.itemName || order.item?.name || order.item?.i18n?.en?.name || (itemId ? `Item ${String(itemId).slice(0, 8)}` : null);
  if (!itemName) return null;
  const user = order.user || order.owner || {};
  return {
    id: order.id || order.orderId || `${itemId || itemName}-${Date.now()}-${Math.random()}`,
    itemId: itemId ? String(itemId) : null,
    itemName,
    itemUrl: item?.slug ? `${WARFRAME_MARKET}/items/${encodeURIComponent(item.slug)}` : undefined,
    type,
    platinum,
    quantity: Number(order.quantity ?? order.qty ?? 1),
    visible: order.visible !== false,
    createdAt: order.createdAt || order.created_at || new Date().toISOString(),
    user: {
      ingameName: user.ingameName || user.ingame_name || user.name || "Unknown",
      status: user.status || user.activity || ""
    },
    kind: item?.tags?.find(t => /weapon|warframe|mod|arcane|relic|companion|resource/i.test(t)) || item?.tags?.[0] || "Item"
  };
}

function ingestWfmLiveOrder(order) {
  const listing = wfmOrderToListing(order);
  if (!listing || listing.type !== "sell" || listing.visible === false) return;
  wfmWsLastEventAt = Date.now();
  recentMarketListings = [listing, ...recentMarketListings.filter(x => (x.id || x.itemId) !== (listing.id || listing.itemId))].slice(0, 30);
  recentMarketFetchedAt = Date.now();
  recentMarketUnavailable = false;
  recentMarketStreaming = true;
  recentMarketSource = "warframe.market/ws";
  recentMarketUpdatedAt = listing.createdAt;
  if (currentView === "Market") {
    const el = document.getElementById("moduleResults");
    if (el) {
      const f = filters["Market"] || modules["Market"].defaults;
      const q = String(f.q || "").trim();
      const scope = f.scope || "All";
      if (!q && scope === "All") el.innerHTML = renderRecentMarketListings();
    }
  }
}

function closeWfmWs() {
  if (wfmWsReconnectTimer) { clearTimeout(wfmWsReconnectTimer); wfmWsReconnectTimer = null; }
  if (wfmWs) {
    try { wfmWs.onopen = wfmWs.onmessage = wfmWs.onclose = wfmWs.onerror = null; wfmWs.close(); } catch {}
    wfmWs = null;
  }
}

function scheduleWfmWsReconnect() {
  if (!wfmWsWanted || wfmWsReconnectTimer) return;
  wfmWsStatus = "error";
  wfmWsReconnectTimer = setTimeout(() => { wfmWsReconnectTimer = null; connectWfmWs(); }, 5000);
}

function connectWfmWs() {
  if (!wfmWsWanted) return;
  if (wfmWs && (wfmWs.readyState === 0 || wfmWs.readyState === 1)) return;
  if (typeof WebSocket === "undefined") { wfmWsStatus = "error"; return; }
  closeWfmWs();
  wfmWsStatus = "connecting";
  try {
    wfmWs = new WebSocket("wss://ws.warframe.market/socket", "wfm");
  } catch {
    scheduleWfmWsReconnect();
    return;
  }
  wfmWs.onopen = () => {
    wfmWsStatus = "live";
    try {
      wfmWs.send(JSON.stringify({
        route: "@wfm|cmd/subscribe/newOrders",
        id: `sub-${Date.now()}`,
        payload: { platform: "pc", crossplay: true }
      }));
    } catch {}
    if (currentView === "Market") refreshResults();
  };
  wfmWs.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (!msg || typeof msg !== "object") return;
    if (msg.route === "@wfm|event/reports/online") {
      wfmWsOnline = msg.payload || wfmWsOnline;
      if (currentView === "Market") refreshResults();
      return;
    }
    if (msg.route === "@wfm|event/subscriptions/newOrder") {
      ingestWfmLiveOrder(msg.payload);
      return;
    }
  };
  wfmWs.onerror = () => { wfmWsStatus = "error"; };
  wfmWs.onclose = () => { wfmWs = null; if (wfmWsWanted) scheduleWfmWsReconnect(); };
}

function ensureWfmWs() {
  wfmWsWanted = true;
  connectWfmWs();
}
const marketQuotes = new Map();
let marketQuoteLoading = new Set();
let marketQuoteError = new Set();
let rivenWeapons = [];
let rivenAttributes = [];
let rivenStats = [];
let rivenStatsFetchedAt = null;
let rivenStatsUnavailable = false;
let rivenAuctions = [];
let rivenAuctionsFetchedAt = null;
let rivenAuctionsUnavailable = false;
let codaWeapons = [];
let codaRotationData = null;
let codaFetchedAt = null;
let codaUnavailable = false;
let relicData = [];
let relicDataFetchedAt = null;
let relicDataUnavailable = false;
const RELIC_PAGE_SIZE = 30;
let relicVisibleLimit = RELIC_PAGE_SIZE;
const dropResults = new Map();
const dropLoading = new Set();
const dropError = new Set();
let dropSearchTimer = null;
const TIMER_ICONS = {
  Alerts: "icon-alert.png",
  Fissures: "icon-relic.png",
  Invasions: "icon-lich.png",
  Sorties: "icon-command.png",
  Arbitrations: "icon-orokin.png",
  "Archon Hunts": "icon-energy.png",
  "Global Boosts": "icon-energy.png",
  Events: "icon-alert.png",
  "Open World": "icon-ship.png",
  Nightwave: "icon-mods.png",
  "Steel Path": "syndicate-steel.png",
  Archimedea: "icon-orokin.png",
  Syndicate: "syndicate-arbiters.png",
  "Void Trader": "icon-prime.png",
  "Prime Resurgence": "icon-prime.png",
  "Daily Deals": "icon-market.png",
  Duviri: "icon-warframe.png",
  "Kuva Fortress": "kuva-lich.png",
  "Sentient Outpost": "icon-archwing.png",
  Synthesis: "icon-simaris.png",
  Descendia: "icon-orokin.png",
  Conclave: "icon-conclave.png",
  "Clan Initiative": "lotus-emblem.png",
  News: "icon-cephalon.png"
};
const RELIC_TIER_ICONS = {
  Lith: "relic-lith.png",
  Meso: "relic-meso.png",
  Neo: "relic-neo.png",
  Axi: "relic-axi.png",
  Vanguard: "relic-axi.png",
  Requiem: "relic-requiem.png"
};
const WORLD_CATEGORIES = ["All", ...Object.keys(TIMER_ICONS)];

const PREF_OPTIONS = [
  ["prefs.rememberView", "Remember last view", "Reopen the view you used last time."],
  ["prefs.reduceMotion", "Reduce motion", "Turn off transitions and hover animations."],
  ["prefs.toasts", "Confirmation messages", "Show short feedback after actions."],
];
const viewCopy = {
  "Overview": ["Welcome back, <em>Operator.</em>", "Relay systems nominal. Select a module."],
  "World State": ["Star Chart <em>Intel.</em>", "Track active alerts, cycles, rotations, and world-state signals across the Origin System."],
  "Progress Tracker": ["Progress <em>Tracker.</em>", "Feature coming soon."],
  "Market": ["Market <em>Intelligence.</em>", "Search PC listings and check live orders."],
  "Warframes": ["Warframe <em>Archive.</em>", "Browse Warframes and open Overframe builds or warframe.market listings."],
  "Rivens": ["Riven <em>Trading.</em>", "Search riven auctions on warframe.market."],
  "Lich Intel": ["Coda <em>Foundry.</em>", "Track Eleanor's active Coda weapon rotation in the Höllvania Central Mall, then browse Lich and Sister contracts."],
  "Relic Tracker": ["Relic <em>Archive.</em>", "Browse current relic contents, refinement chances and vault status."],
  "Drop Finder": ["Drop <em>Tables.</em>", "Find mission drop sources and chances for mods, Prime parts, resources and relic rewards."],
  "Notifications": ["Your <em>Relay.</em>", "Open live activity in Cephalon Veyl or route updates to channels in your own server."],
  "Discord": ["Server <em>Install.</em>", "ADD CEPHALON VEYL TO YOUR SERVER, manage settings, and use the bot commands in Discord."],
  "Settings": ["System <em>Configuration.</em>", "Manage your account, preferences and companion settings."]
};

const content = document.getElementById("subwindowBody") || document.querySelector(".content");
const originalContent = content ? content.innerHTML : "";
const breadcrumb = document.getElementById("breadcrumbCurrent");
const toast = document.getElementById("toast") || Object.assign(document.createElement("div"), { id: "toast", className: "toast" });
const clone = value => JSON.parse(JSON.stringify(value));
let toastTimer;
let state = loadState();
let currentView = "Overview";
const filters = {};
let worldStateFetchedAt = null;
let worldStateLive = false;
let worldStateStale = false;
let worldStateRefreshing = false;

let warframeLinkState = {
  loading: false,
  loaded: false,
  signedIn: false,
  user: null,
  guilds: [],
  linkedGuilds: [],
  guildId: "",
  data: null,
  error: ""
};

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || localStorage.getItem(LEGACY_STORE_KEY) || "null") || {};
    const legacyDemoWatchlist = ["Arcane Energize", "Wisp Prime Set", "Galvanized Diffusion"];
    const savedWatchlist = Array.isArray(saved.watchlist) ? saved.watchlist : clone(defaults.watchlist);
    const migratedWatchlist = savedWatchlist.length === legacyDemoWatchlist.length && legacyDemoWatchlist.every(name => savedWatchlist.includes(name)) ? [] : savedWatchlist;
    return {
      ...clone(defaults),
      ...saved,
      watchlist: migratedWatchlist,
      progress: { ...clone(defaults.progress), ...(saved.progress || {}), goals: Array.isArray(saved.progress?.goals) ? saved.progress.goals : [] },
      notify: { ...defaults.notify, ...(saved.notify || {}) },
      prefs: { ...defaults.prefs, ...(saved.prefs || {}) }
    };
  } catch (error) {
    return clone(defaults);
  }
}

function saveState() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (error) {
    return;
  }
}

function persist() {
  saveState();
  applyPrefs();
}

function applyPrefs() {
  document.body.classList.toggle("reduce-motion", state.prefs.reduceMotion);
  const theme = state.prefs.theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#08090b" : "#e9e6df");
  const toggle = document.getElementById("themeToggle");
  if (toggle) {
    const next = theme === "dark" ? "light" : "dark";
    toggle.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
    toggle.setAttribute("aria-label", `Switch to ${next} theme`);
    toggle.setAttribute("title", `Switch to ${next} theme`);
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function primeIcon(file, className = "") {
  return `<img class="${className}" src="assets/warframe/prime/${file}" alt="" loading="lazy" decoding="async">`;
}

function categoryIcon(category, className = "") {
  return primeIcon(TIMER_ICONS[category] || "icon-command.png", className);
}

async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });
  if (!response.ok) throw new Error(`Feed returned ${response.status}`);
  return response.json();
}

async function getJsonStatus(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" }, cache: "no-store" });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

function pause(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function responseData(payload) {
  const data = Array.isArray(payload) ? payload : (payload?.data ?? payload?.items ?? payload?.relics ?? []);
  return Array.isArray(data) ? data : Object.values(data || {});
}

function normalizeOrders(payload) {
  const data = payload?.data ?? payload;
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") return [
    ...(data.sell || data.sells || []).map(order => ({ ...order, type: "sell" })),
    ...(data.buy || data.buys || []).map(order => ({ ...order, type: "buy" }))
  ];
  return [];
}

function relicRefinement(value = "") {
  return REFINEMENTS.find(refinement => new RegExp(`\\b${refinement}\\b`, "i").test(value)) || "Intact";
}

function normalizeRelics(payload) {
  const records = responseData(payload);
  const grouped = new Map();
  const addRecord = (record, refinement = "") => {
    const fullName = String(record.name || record.relic || record.relicName || record.shortName || "");
    const tierRaw = String(record.tier || record.era || fullName.match(/^(Lith|Meso|Neo|Axi|Vanguard|Requiem)\b/i)?.[1] || "Unknown");
    const tier = tierRaw === "Unknown" ? tierRaw : tierRaw[0].toUpperCase() + tierRaw.slice(1).toLowerCase();
    const shortName = String(record.shortName || record.relicName || fullName).replace(/^(Lith|Meso|Neo|Axi|Vanguard|Requiem)\s*/i, "").replace(/\s+(Intact|Exceptional|Flawless|Radiant)$/i, "") || "Unknown";
    if (tier === "Unknown" || shortName === "Unknown") return;
    const name = `${tier} ${shortName}`;
    if (!grouped.has(name)) grouped.set(name, {
      name, tier, shortName, rewardsByRefinement: {}, vaulted: null,
      market: record.market ?? null,
      locations: Array.isArray(record.locations) ? record.locations : []
    });
    const relic = grouped.get(name);
    if (!relic.market && record.market) relic.market = record.market;
    if (!relic.locations.length && Array.isArray(record.locations)) relic.locations = record.locations;
    const rawVaulted = record.vaulted ?? record.isVaulted ?? record.vaultState;
    const vaultedValue = typeof rawVaulted === "boolean" ? rawVaulted : typeof rawVaulted === "string" && /^(vaulted|unvaulted|available)$/i.test(rawVaulted) ? /^vaulted$/i.test(rawVaulted) : null;
    if (typeof vaultedValue === "boolean") relic.vaulted = vaultedValue;
    const refinementValue = refinement || record.refinement || record.state || relicRefinement(fullName);
    const defaultRefinement = REFINEMENTS.find(option => option.toLowerCase() === String(refinementValue).toLowerCase()) || relicRefinement(fullName);
    const rewards = record.rewards;
    if (Array.isArray(rewards)) {
      relic.rewardsByRefinement[defaultRefinement] = rewards.map(reward => ({
        name: reward.itemName || reward.name || reward.item || "Unknown reward",
        rarity: reward.rarity || "Unknown",
        chance: Number(String(reward.chance ?? reward.dropChance ?? "").replace("%", ""))
      }));
    } else if (rewards && typeof rewards === "object") {
      for (const [key, list] of Object.entries(rewards)) {
        if (!Array.isArray(list)) continue;
        const keyRefinement = REFINEMENTS.find(option => option.toLowerCase() === key.toLowerCase()) || defaultRefinement;
        relic.rewardsByRefinement[keyRefinement] = list.map(reward => ({
          name: reward.itemName || reward.name || reward.item || "Unknown reward",
          rarity: reward.rarity || "Unknown",
          chance: Number(String(reward.chance ?? reward.dropChance ?? "").replace("%", ""))
        }));
      }
    }
  };
  records.forEach(record => addRecord(record));
  return [...grouped.values()]
    .filter(relic => Object.keys(relic.rewardsByRefinement).length)
    .sort((a, b) => ["Lith", "Meso", "Neo", "Axi", "Vanguard", "Requiem"].indexOf(a.tier) - ["Lith", "Meso", "Neo", "Axi", "Vanguard", "Requiem"].indexOf(b.tier) || a.shortName.localeCompare(b.shortName));
}

function relicDetailBlock(relic) {
  const locations = Array.isArray(relic.locations) ? relic.locations.slice(0, 5) : [];
  const market = relic.market
    ? `<a class="text-button" href="https://warframe.market/items/${encodeURIComponent(relic.market)}" target="_blank" rel="noopener noreferrer">OPEN ON WARFRAME.MARKET ↗</a>`
    : "";
  if (!locations.length && !market) return "";
  const locationTable = locations.length
    ? `<span class="muted-note">CURRENT DROP LOCATIONS</span>${table(["LOCATION", "RARITY", "CHANCE"], locations.map(location => `<tr><td>${escapeHtml(location.location)}</td><td>${escapeHtml(location.rarity || "—")}</td><td>${Number.isFinite(Number(location.chance)) ? `${Number(location.chance)}%` : "—"}</td></tr>`))}`
    : "";
  return `<div class="relic-detail">${locationTable}${market}</div>`;
}

function normalizeRivenStats(payload) {
  const found = [];
  const visit = value => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== "object") return;
    if (value.compatibility || value.weapon) {
      found.push({
        weapon: String(value.compatibility || value.weapon),
        type: value.itemType || value.type || "Riven",
        rerolled: value.rerolled,
        average: Number(value.avg), median: Number(value.median), minimum: Number(value.min), maximum: Number(value.max),
        trades: Number(value.pop ?? value.volume ?? value.count ?? value.trades)
      });
      return;
    }
    Object.values(value).forEach(visit);
  };
  visit(payload);
  return found.filter(row => row.weapon && Number.isFinite(row.average));
}

function marketItemIcon(item, className = "item-image") {
  const known = WARFRAME_ITEM_IMAGES[item.name];
  if (known) return `<img class="${className}" src="assets/warframe/${known}" alt="" loading="lazy" decoding="async">`;
  const thumb = item.thumb || item.i18n?.en?.thumb || item.i18n?.en?.icon;
  const src = thumb && /^https:\/\/(?:www\.)?warframe\.market\//i.test(thumb)
    ? thumb
    : thumb && !/^https?:/i.test(thumb) && /^[\w./-]+$/.test(thumb)
      ? `https://warframe.market/static/assets/${thumb.replace(/^\/+/, "")}`
      : "assets/warframe/prime/icon-prime.png";
  return `<img class="${className}" src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async">`;
}

async function loadMarketCatalogue() {
  if (marketItems.length && marketItemsFetchedAt && Date.now() - marketItemsFetchedAt < 6 * HOUR) return;
  try {
    const payload = await getJson("/api/market/items");
    marketItems = responseData(payload).map(item => ({
      slug: item.slug || item.name, id: item.id, name: item.i18n?.en?.name || item.name || item.slug,
      thumb: item.i18n?.en?.thumb || item.i18n?.en?.icon || item.thumb || item.icon || null,
      tags: item.tags || [item.category, item.type].filter(Boolean)
    })).filter(item => item.slug && item.name).sort((a, b) => a.name.localeCompare(b.name));
    marketById = new Map(marketItems.filter(item => item.id).map(item => [item.id, item]));
    marketItemsFetchedAt = Date.now();
    marketItemsUnavailable = false;
  } catch {
    marketItemsUnavailable = true;
  }
}

function shortAge(value) {
  if (!value) return "—";
  const text = String(value).trim();
  const time = new Date(text).getTime();
  if (!Number.isFinite(time)) return text;
  const elapsed = Math.max(0, Date.now() - time);
  if (elapsed < MINUTE) return `${Math.max(1, Math.round(elapsed / 1000))}s ago`;
  if (elapsed < HOUR) return `${Math.round(elapsed / MINUTE)}m ago`;
  if (elapsed < DAY) return `${Math.round(elapsed / HOUR)}h ago`;
  return `${Math.round(elapsed / DAY)}d ago`;
}

function shortDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

async function loadRecentMarketListings() {
  if (recentMarketLoading || (recentMarketListings.length && recentMarketFetchedAt && Date.now() - recentMarketFetchedAt < 15 * 1000)) return;
  recentMarketLoading = true;
  try {
    const payload = await getJson("/api/market/recent");
    const orders = Array.isArray(payload?.data) ? payload.data : [];
    const seen = new Set();
    recentMarketSource = payload?.source || "warframe.market";
    recentMarketStreaming = payload?.streaming === true;
    recentMarketUpdatedAt = payload?.updatedAt || payload?.lastOrderAt || null;
    recentMarketListings = orders
      .filter(order => order && order.type === "sell" && order.visible !== false && Number(order.platinum) > 0)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .filter(order => {
        const key = order.itemId || order.itemName || order.id;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 30);
    recentMarketFetchedAt = Date.now();
    recentMarketUnavailable = false;
  } catch {
    recentMarketUnavailable = true;
  } finally {
    recentMarketLoading = false;
  }
}

function renderRecentMarketListings() {
  const ws = `<span class="tag" style="margin-left:8px">${escapeHtml(wfmWsLabel())}</span>`;
  const wsNote = `<span>Live feed: ${escapeHtml(wfmWsLabel())}.${wfmWsLastEventAt ? ` Last order ${escapeHtml(shortAge(new Date(wfmWsLastEventAt).toISOString()))}.` : ''}</span>`;
  if (!marketItems.length && marketItemsUnavailable && !recentMarketListings.length) {
    return `<div class="source-callout"><strong>Market data unavailable</strong>${ws}<span>The live Warframe.market catalogue is not available inside Cephalon Veyl right now. Open the marketplace to check current listings.</span>${wsNote}<a href="${WARFRAME_MARKET}" target="_blank" rel="noopener noreferrer">OPEN WARFRAME.MARKET</a></div>`;
  }
  if (recentMarketUnavailable && !recentMarketListings.length) return `<div class="source-callout"><strong>Recent listings unavailable</strong>${ws}<span>Recent order feed unavailable. Search the catalogue or open warframe.market.</span>${wsNote}<a href="${WARFRAME_MARKET}" target="_blank" rel="noopener noreferrer">OPEN WARFRAME.MARKET</a></div>`;
  if (!recentMarketListings.length) return `<div class="source-callout"><strong>Live market feed</strong>${ws}${wsNote}<a href="${WARFRAME_MARKET}" target="_blank" rel="noopener noreferrer">OPEN WARFRAME.MARKET</a></div>` + emptyState("Waiting for live listings", "New sell orders appear here when received.");

  const rivenFallback = recentMarketSource === "rivens.wf";
  const visibleListings = recentMarketListings
    .filter(order => marketById.has(order.itemId) || order.itemName)
    .slice(0, 5);
  if (!visibleListings.length) return emptyState("Loading recent listings", "Matching recent orders to the catalogue.");
  const rows = visibleListings.map(order => {
    const item = marketById.get(order.itemId);
    const name = item?.name || order.itemName || "Market item";
    const href = item?.slug ? `${WARFRAME_MARKET}/items/${encodeURIComponent(item.slug)}` : (order.itemUrl || WARFRAME_MARKET);
    const seller = order.user?.ingameName || "Unknown";
    const status = String(order.user?.status || "").toLowerCase();
    const presence = status === "ingame" ? "IN GAME" : status === "online" ? "ONLINE" : "";
    const label = order.kind ? `${escapeHtml(name)} <small>${escapeHtml(order.kind)}</small>` : escapeHtml(name);
    return `<tr><td>${marketItemIcon(item || { name, thumb: null, tags: [] })}${label}</td><td>${escapeHtml(seller)}${presence ? `<br><small>${presence}</small>` : ""}</td><td>${Number(order.platinum) || 0}p</td><td>${escapeHtml(String(order.quantity ?? 1))}</td><td>${escapeHtml(shortAge(order.createdAt))}</td><td><a class="text-button" href="${href}" target="_blank" rel="noopener noreferrer">OPEN &rarr;</a></td></tr>`;
  });

  const note = rivenFallback
    ? `<strong>Recently listed direct sales &middot; riven contracts</strong>${ws}<span>The live Warframe.market feed could not be reached from this deployment, so the newest BUYOUT riven listings from rivens.wf are shown instead. Select a listing to open it, or search the catalogue above.</span><a href="${RIVENS_WF}" target="_blank" rel="noopener noreferrer">OPEN RIVENS.WF</a>`
    : `<strong>Live PC/crossplay direct-sale orders</strong>${ws}<span>New orders stream in via warframe.market WebSocket. Open an item for its full order book.</span>`;
  return `<div class="source-callout" style="margin-bottom:12px">${note}</div>` + table(["ITEM", "SELLER", "PRICE", "QTY", "LISTED", "OPEN"], rows);
}

async function loadRivenAuctions() {
  if (rivenAuctions.length && rivenAuctionsFetchedAt && Date.now() - rivenAuctionsFetchedAt < MINUTE) return;
  try {
    const payload = await getJson("/api/riven-auctions");
    const list = Array.isArray(payload?.auctions) ? payload.auctions : responseData(payload);
    rivenAuctions = list
      .filter(auction => auction && auction.weaponSlug && Number.isFinite(Number(auction.price)))
      .slice(0, 5);
    rivenAuctionsFetchedAt = Date.now();
    rivenAuctionsUnavailable = false;
  } catch {
    rivenAuctionsUnavailable = true;
  }
}

function renderRivenAuctions() {
  if (rivenAuctionsUnavailable && !rivenAuctions.length) return `<div class="source-callout"><strong>Live riven contract board unavailable</strong><span>The live riven feed could not be reached right now. Weekly trade statistics below still come from Warframe Status.</span><a href="${RIVEN_MARKET_LIST}" target="_blank" rel="noopener noreferrer">OPEN RIVEN.MARKET</a></div>`;
  if (!rivenAuctions.length) return emptyState("Loading live riven contracts", "Fetching the newest riven listings from riven.market.");

  const rows = rivenAuctions.map(auction => {
    const weapon = String(auction.name || auction.weaponSlug || "").replace(/_/g, " ");
    const stats = (auction.attributes || []).map(attribute => `${attribute.positive ? "+" : "-"}${String(attribute.name || attribute.slug || "").replace(/_/g, " ")} ${attribute.value}${attribute.grade ? ` (${attribute.grade})` : ""}`).join(" · ");
    const seller = auction.seller?.name || "Unknown";
    const platform = auction.seller?.platform ? ` (${auction.seller.platform})` : "";
    const link = auction.url || RIVEN_MARKET_LIST;
    const age = auction.age || shortAge(auction.created);
    return `<tr><td>${escapeHtml(weapon)}</td><td>${Number(auction.price) || 0}p</td><td>${escapeHtml(String(auction.rerolls ?? 0))}</td><td>${escapeHtml(stats || "—")}</td><td>${escapeHtml(seller)}${escapeHtml(platform)}</td><td>${escapeHtml(age)}</td><td><a class="text-button" href="${link}" target="_blank" rel="noopener noreferrer">OPEN &rarr;</a></td></tr>`;
  });

  return `<div class="source-callout" style="margin-bottom:12px"><strong>Live riven contracts</strong><span>Newest direct-sale riven listings from riven.market, with rerolls, rolled stats and seller status. These are live asking prices, not completed-trade averages.</span><a href="${RIVEN_MARKET_LIST}" target="_blank" rel="noopener noreferrer">BROWSE RIVEN.MARKET</a></div>` + table(["WEAPON", "PRICE", "REROLLS", "ROLLED STATS", "SELLER", "LISTED", "CONTRACT"], rows);
}

async function loadCodaWeapons() {
  if (codaWeapons.length && codaFetchedAt && Date.now() - codaFetchedAt < 6 * HOUR) return;
  try {
    const payload = await getJson("/api/coda");
    const list = Array.isArray(payload?.weapons) ? payload.weapons : responseData(payload);
    codaWeapons = list.map(weapon => {
      const name = String(weapon.name || "");
      return {
        name,
        category: weapon.category || "Weapon",
        type: weapon.type || "",
        masteryReq: weapon.masteryReq,
        image: weapon.wikiaThumbnail || (weapon.imageName ? `https://cdn.warframestat.us/img/${weapon.imageName}` : "assets/warframe/prime/icon-lich.png"),
        wiki: weapon.wikiaUrl || `https://wiki.warframe.com/w/${encodeURIComponent(name.replace(/ /g, "_"))}`,
        description: weapon.description || ""
      };
    }).filter(weapon => weapon.name);
    codaRotationData = payload?.rotation ?? null;
    codaFetchedAt = Date.now();
    codaUnavailable = Boolean(payload?.degraded);
  } catch {
    codaUnavailable = true;
  }
}

function renderCodaIntel() {
  if (codaUnavailable && !codaWeapons.length) return `<div class="source-callout"><strong>Eleanor's Coda stock is unavailable</strong><span>The live Coda weapon catalogue could not be reached. The rotation still changes every 4 days at 00:00 UTC in the Höllvania Central Mall.</span><a href="https://wiki.warframe.com/w/Coda_Weapons" target="_blank" rel="noopener noreferrer">OPEN THE CODA WEAPONS REFERENCE</a></div>`;
  if (!codaWeapons.length || !codaRotationData) return emptyState("Loading Eleanor's Coda rotation", "Fetching the active Coda weapon batch from the live catalogue.");

  const activeNames = new Set((codaRotationData.weapons || []).map(name => name.toLowerCase()));
  const active = codaWeapons.filter(weapon => activeNames.has(weapon.name.toLowerCase()));
  const shown = active.length ? active : codaWeapons.slice(0, 7);
  const cards = shown.map(weapon => `<article class="goal-row"><span class="goal-toggle"><img class="item-image" src="${escapeHtml(weapon.image)}" alt="" loading="lazy" decoding="async"><div><strong>${escapeHtml(weapon.name)}</strong><small>${escapeHtml([weapon.category, weapon.type, weapon.masteryReq ? `MR ${weapon.masteryReq}` : ""].filter(Boolean).join(" · "))}</small></div></span><a class="text-button" href="${escapeHtml(weapon.wiki)}" target="_blank" rel="noopener noreferrer">WIKI</a></article>`).join("");

  return `<div class="source-callout"><strong>Eleanor &middot; Batch ${escapeHtml(codaRotationData.batch)} &middot; Höllvania Central Mall</strong><span>Active Coda weapons this rotation. Rotates to Batch ${escapeHtml(codaRotationData.nextBatch)} in ${escapeHtml(shortDuration(codaRotationData.remainingSeconds))}.</span><a href="https://wiki.warframe.com/w/Coda_Weapons" target="_blank" rel="noopener noreferrer">WIKI</a></div>` +
    `<div class="goal-list" style="margin-top:14px">${cards}</div>` +
    `<div class="source-callout" style="margin-top:14px"><strong>Next rotation &middot; Batch ${escapeHtml(codaRotationData.nextBatch)}</strong><span>${escapeHtml((codaRotationData.nextWeapons || []).join(", ") || "—")}</span></div>`;
}

async function loadRivenReference() {
  if ((rivenWeapons.length || rivenStats.length) && rivenStatsFetchedAt && Date.now() - rivenStatsFetchedAt < 6 * HOUR) return;
  const [weaponsResult, attributesResult, statsResult] = await Promise.allSettled([
    getJson("/api/market/riven-weapons"), getJson("/api/market/riven-attributes"), getJson("/api/riven-stats")
  ]);
  if (weaponsResult.status === "fulfilled") rivenWeapons = responseData(weaponsResult.value).map(row => ({
    slug: row.slug, name: row.i18n?.en?.name || row.name || row.slug, thumb: row.i18n?.en?.thumb || row.thumb,
    type: row.rivenType || "Unknown", disposition: Number(row.disposition), mastery: row.reqMasteryRank
  })).filter(row => row.slug && row.name);
  if (attributesResult.status === "fulfilled") rivenAttributes = responseData(attributesResult.value).map(row => ({
    slug: row.slug, name: row.i18n?.en?.name || row.name || row.slug, type: row.exclusiveTo || [],
    positiveOnly: Boolean(row.positiveOnly), negativeOnly: Boolean(row.negativeOnly)
  })).filter(row => row.slug && row.name);
  if (statsResult.status === "fulfilled") {
    rivenStats = normalizeRivenStats(statsResult.value);
    rivenStatsUnavailable = false;
  } else rivenStatsUnavailable = true;
  if (!rivenWeapons.length && rivenStats.length) {
    const byWeapon = new Map();
    for (const stat of rivenStats) {
      if (!byWeapon.has(stat.weapon)) byWeapon.set(stat.weapon, {
        name: stat.weapon,
        slug: stat.weapon.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""),
        type: stat.type || "Riven",
        disposition: NaN
      });
    }
    rivenWeapons = [...byWeapon.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
  rivenStatsFetchedAt = Date.now();
}

async function loadRelics() {
  if (relicData.length && relicDataFetchedAt && Date.now() - relicDataFetchedAt < 6 * HOUR) return;
  try {
    const payload = await getJson("/api/relics");
    relicData = normalizeRelics(payload);
    relicDataFetchedAt = Date.now();
    relicDataUnavailable = relicData.length === 0;
  } catch {
    relicDataUnavailable = true;
  }
}

function loadDrops(value) {
  const query = String(value ?? "").trim().replace(/\s+/g, " ");
  if (query.length < 2 || query.length > 80) return;
  const key = query.toLowerCase();
  if (dropResults.has(key) || dropLoading.has(key)) return;
  dropLoading.add(key);
  dropError.delete(key);
  if (currentView === "Drop Finder") refreshResults();
  getJson(`/api/drops?item=${encodeURIComponent(query)}`)
    .then(payload => {
      dropResults.set(key, Array.isArray(payload?.items) ? payload.items : []);
    })
    .catch(() => {
      dropError.add(key);
    })
    .finally(() => {
      dropLoading.delete(key);
      if (currentView === "Drop Finder") refreshResults();
    });
}

function renderDropFinder(value) {
  const query = String(value ?? "").trim().replace(/\s+/g, " ");
  const key = query.toLowerCase();
  if (query.length < 2) return emptyState("Search the drop tables", "Enter at least two characters to find mission drop sources and chances.");
  if (query.length > 80) return emptyState("Search is too long", "Enter 80 characters or fewer.");
  if (dropLoading.has(key)) return emptyState("Searching drop tables", "Querying WFCD mission drop data…");
  if (dropError.has(key)) return `<div class="source-callout"><strong>Drop data unavailable</strong><span>The mission drop source could not be reached. Try again shortly.</span><a class="text-button" href="https://drops.warframestat.us/" target="_blank" rel="noopener noreferrer">OPEN DROP TABLES</a></div>`;
  if (!dropResults.has(key)) return emptyState("Search the drop tables", "Enter an item, mod, resource or relic reward to see mission drop chances.");
  const groups = dropResults.get(key);
  if (!groups.length) return emptyState("No mission drop source", `No mission drop was found for “${query}”. It may come from a vendor, event, login reward, or another non-mission source.`);
  const rows = [];
  for (const group of groups) {
    for (const source of group.sources ?? []) {
      rows.push(`<tr><td>${escapeHtml(group.item)}</td><td>${escapeHtml(source.place)}</td><td>${escapeHtml(source.rarity)}</td><td>${Number.isFinite(Number(source.chance)) ? `${Number(source.chance)}%` : "—"}</td></tr>`);
      if (rows.length >= 80) break;
    }
    if (rows.length >= 80) break;
  }
  if (!rows.length) return emptyState("No mission drop source", `No mission drop was found for “${query}”. It may come from a vendor, event, login reward, or another non-mission source.`);
  return table(["ITEM", "LOCATION", "RARITY", "CHANCE"], rows);
}

async function loadViewData(view) {
  if (view === "Market") { ensureWfmWs(); await Promise.all([loadMarketCatalogue(), loadRecentMarketListings()]); }
  else if (view === "Rivens") { /* live lookup runs from search input */ }
  else if (view === "Lich Intel") await loadCodaWeapons();
  else if (view === "Relic Tracker") await loadRelics();
  else if (view === "Drop Finder") loadDrops(filters[view]?.q);
  if (currentView === view) refreshResults();
}

function warframeItemIcon(name) {
  const relicIcon = RELIC_TIER_ICONS[name];
  if (relicIcon) return primeIcon(relicIcon, "item-image");
  const image = WARFRAME_ITEM_IMAGES[name];
  return image
    ? `<img class="item-image" src="assets/warframe/${image}" alt="" loading="lazy" decoding="async">`
    : primeIcon("icon-prime.png", "item-image item-fallback");
}

function showToast(message) {
  if (!state.prefs.toasts) return;
  if (!toast.isConnected) document.body.appendChild(toast);
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function formatRemaining(ms) {
  if (ms <= 0) return "EXPIRED";
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = n => String(n).padStart(2, "0");
  const clock = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return days ? `${days}d ${clock}` : clock;
}

function emptyState(title, text, tone = "") {
  return `<div class="state-box ${tone}"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(text)}</span></div>`;
}

function table(headers, rows) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

function searchField(placeholder, value) {
  return `<label class="search-field"><span>SEARCH</span><input type="search" data-filter="q" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off"></label>`;
}

function selectField(key, label, options, value, includeAll = true) {
  const list = includeAll ? ["All", ...options] : options;
  return `<label class="select-field"><span>${label}</span><select data-filter="${key}">${list.map(o => `<option value="${escapeHtml(o)}"${o === value ? " selected" : ""}>${escapeHtml(o)}</option>`).join("")}</select></label>`;
}

function chipRow(key, options, active) {
  return `<div class="chip-row" role="group" aria-label="${key}">${options.map(o => `<button class="chip${o === active ? " active" : ""}" type="button" data-action="set" data-key="${key}" data-value="${escapeHtml(o)}" aria-pressed="${o === active}">${escapeHtml(o)}</button>`).join("")}</div>`;
}

function toggleList(options) {
  return `<div class="toggle-list">${options.map(([path, label, description]) => {
    const [group, key] = path.split(".");
    return `<label class="toggle-row"><span><strong>${label}</strong><small>${description}</small></span><input type="checkbox" data-pref="${path}"${state[group][key] ? " checked" : ""}></label>`;
  }).join("")}</div>`;
}

function listModule(toolbar, note = "LIVE DATA FROM ITS LISTED SOURCE") {
  return `<section class="module-toolbar">${toolbar}</section><section class="panel module-panel"><div data-results></div><div class="panel-footnote"><span class="pulse-dot"></span> ${note}</div></section>`;
}

function timeSince(iso) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return null;
  const ms = Math.max(0, Date.now() - t);
  const days = Math.floor(ms / 86400000);
  if (days < 1) return "today";
  if (days === 1) return "1 day";
  if (days < 30) return `${days} days`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} month${months === 1 ? "" : "s"}`;
  const years = Math.floor(months / 12);
  const rem = months % 12;
  return rem ? `${years}y ${rem}m` : `${years} year${years === 1 ? "" : "s"}`;
}

async function fetchWarframeLinkState(forceGuildId) {
  if (warframeLinkState.loading) return;
  warframeLinkState.loading = true;
  warframeLinkState.error = "";
  if (forceGuildId) warframeLinkState.guildId = forceGuildId;
  try {
    const sessionRes = await fetch("/api/dashboard/session", { credentials: "include" });
    const session = await sessionRes.json().catch(() => ({}));
    if (!sessionRes.ok || !session.user) {
      warframeLinkState = { ...warframeLinkState, loading: false, loaded: true, signedIn: false, user: null, guilds: [], linkedGuilds: [], data: null, error: "" };
      return;
    }
    const guilds = Array.isArray(session.guilds) ? session.guilds : [];

    let linkedGuilds = [];
    try {
      const lgRes = await fetch("/api/me/warframe-guilds", { credentials: "include" });
      const lg = await lgRes.json().catch(() => ({}));
      if (lgRes.ok && Array.isArray(lg.linkedGuilds)) linkedGuilds = lg.linkedGuilds;
    } catch {}

    const byId = new Map();
    for (const g of guilds) byId.set(g.id, { id: g.id, name: g.name || g.id });
    for (const lg of linkedGuilds) {
      if (!byId.has(lg.guildId)) byId.set(lg.guildId, { id: lg.guildId, name: `Linked server (${lg.guildId})` });
    }
    const mergedGuilds = [...byId.values()];

    let guildId = warframeLinkState.guildId || "";
    if (!guildId) {
      guildId = linkedGuilds[0]?.guildId || mergedGuilds[0]?.id || "";
    }
    if (guildId && !mergedGuilds.some(g => g.id === guildId)) {
      mergedGuilds.unshift({ id: guildId, name: `Server (${guildId})` });
    }

    warframeLinkState.user = session.user;
    warframeLinkState.guilds = mergedGuilds;
    warframeLinkState.linkedGuilds = linkedGuilds;
    warframeLinkState.guildId = guildId;
    warframeLinkState.signedIn = true;

    if (!guildId) {
      warframeLinkState.data = null;
      warframeLinkState.loaded = true;
      warframeLinkState.loading = false;
      return;
    }
    const res = await fetch("/api/me/warframe?guildId=" + encodeURIComponent(guildId), { credentials: "include" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not load account link status.");
    warframeLinkState.data = data;
    warframeLinkState.loaded = true;
  } catch (e) {
    warframeLinkState.error = e?.message || String(e);
    warframeLinkState.loaded = true;
  } finally {
    warframeLinkState.loading = false;
  }
}

function renderWarframeAccountPanel() {
  const s = warframeLinkState;
  const signIn = `<a class="external-link" href="/auth/login?next=${encodeURIComponent(location.pathname + location.search)}" target="_blank" rel="noopener noreferrer">SIGN IN WITH DISCORD &rarr;</a>`;
  const refreshBtn = `<button class="secondary-button" type="button" data-action="refresh-warframe-link"${s.loading ? " disabled" : ""}>${s.loading ? "LOADING..." : "REFRESH LINK STATUS"}</button>`;
  if (!s.loaded && !s.loading) {
    fetchWarframeLinkState().then(() => { if (currentView === "Progress Tracker" || currentView === "Settings") setView(currentView); });
  }
  if (s.loading && !s.loaded) {
    return `<section class="panel module-panel account-sync-panel"><div class="eyebrow">ACCOUNT LINK</div><h3 class="panel-title">Warframe account</h3><p class="muted-note">Checking Discord sign-in and link status...</p></section>`;
  }
  if (!s.signedIn) {
    return `<section class="panel module-panel account-sync-panel"><div class="eyebrow">ACCOUNT LINK</div><h3 class="panel-title">Warframe account</h3><p class="muted-note">Sign in with Discord to view your verified Warframe link and server-side progression.</p><div class="module-actions">${signIn}</div><p class="muted-note">No Warframe password is asked for or stored. Ownership verification is completed in Discord with an officer-witnessed in-game challenge.</p></section>`;
  }

  const linkedIds = new Set((s.linkedGuilds || []).map(g => g.guildId));
  const guildOptions = s.guilds.map(g => {
    const label = `${g.name || g.id}${linkedIds.has(g.id) ? " (linked)" : ""}`;
    return `<option value="${escapeHtml(g.id)}"${g.id === s.guildId ? " selected" : ""}>${escapeHtml(label)}</option>`;
  }).join("");
  const guildPicker = `<label class="select-field wide-field"><span>SERVER</span><select data-warframe-guild>${guildOptions || `<option value="">No linked servers found</option>`}</select></label>`;
  const err = s.error ? `<p class="muted-note" style="color:#f0b4a8">Error: ${escapeHtml(s.error)}</p>` : "";
  const d = s.data;
  const linked = d?.linked;
  const member = d?.member;
  const sync = d?.sync;
  const progress = d?.progress || { goals: [], stats: [] };

  let body = "";
  if (!linked) {
    body = `<div class="account-pending"><span class="pending-mark">?</span><div><strong>No verified Warframe link found</strong><p>No verified link was found for this Discord account in the selected server. Use <code>/link start &lt;ign&gt; &lt;platform&gt; [account_id]</code> in Discord to start verification. An officer confirms after seeing your in-game challenge code.</p></div></div>`;
  } else {
    const verifiedAgo = linked.verifiedAt ? timeSince(linked.verifiedAt) : null;
    const joinedAgo = member?.joinedAt ? timeSince(member.joinedAt) : null;
    const profileName = sync?.profileName || linked.warframeIgn;
    const mr = sync?.masteryRank ?? null;
    const clanName = sync?.clanName ?? null;
    body = `
      <div class="progress-meter" style="margin-bottom:10px"><div><strong>${escapeHtml(linked.warframeIgn)}</strong><span>${escapeHtml(platformLabelClient(linked.platform))}${linked.warframeAccountId ? " - ID " + escapeHtml(String(linked.warframeAccountId).slice(0, 8)) : ""}</span></div><small>Verified ${verifiedAgo ? escapeHtml(verifiedAgo) + " ago" : "unknown"}${linked.verifiedAt ? " (" + escapeHtml(new Date(linked.verifiedAt).toLocaleDateString()) + ")" : ""}</small></div>
      <div class="goal-list" style="margin-top:8px">
        <article class="goal-row"><span class="goal-toggle"><span>●</span><div><strong>Warframe profile</strong><small>${escapeHtml(profileName || "Unknown")}${mr != null ? ` • MR ${escapeHtml(String(mr))}` : ""}${clanName ? ` • Clan: ${escapeHtml(clanName)}` : ""}</small></div></span></article>
        <article class="goal-row"><span class="goal-toggle"><span>●</span><div><strong>Clan membership</strong><small>${member?.joinedAt ? `Joined ${escapeHtml(new Date(member.joinedAt).toLocaleDateString())} (${escapeHtml(joinedAgo || "unknown")} ago)` : "No clan member record found for this server."}</small></div></span></article>
        <article class="goal-row"><span class="goal-toggle"><span>●</span><div><strong>Verification</strong><small>${escapeHtml(linked.verificationMethod || "officer-witnessed")} • Status: ${escapeHtml(linked.status || "linked")}</small></div></span></article>
      </div>`;
  }

  const serverGoals = (progress.goals || []).slice(0, 10);
  const serverStats = (progress.stats || []).slice(0, 10);
  const serverProgress = (linked) ? `
    <div style="margin-top:12px"><div class="eyebrow">SERVER PROGRESSION (D1)</div>
      ${serverStats.length ? `<div class="goal-list">${serverStats.map(st => `<article class="goal-row"><span class="goal-toggle"><span>◆</span><div><strong>${escapeHtml(st.metricKey)}</strong><small>${escapeHtml(String(st.metricValue))}${st.notes ? " • " + escapeHtml(st.notes) : ""}</small></div></span></article>`).join("")}</div>` : `<p class="muted-note">No server-side stats recorded yet.</p>`}
      ${serverGoals.length ? `<div class="goal-list" style="margin-top:8px">${serverGoals.map(g => `<article class="goal-row${g.mastered ? " mastered" : ""}"><span class="goal-toggle"><span>${g.mastered ? "✓" : ""}</span><div><strong>${escapeHtml(g.itemName)}</strong><small>${escapeHtml(g.category)} • ${g.mastered ? "MASTERED" : "IN PROGRESS"}</small></div></span></article>`).join("")}</div>` : `<p class="muted-note">No server-side goals recorded yet. Officers can add them with <code>/clan progress-goal</code>.</p>`}
    </div>` : "";

  return `<section class="panel module-panel account-sync-panel"><div class="eyebrow">ACCOUNT LINK</div><h3 class="panel-title">Warframe account &amp; progression</h3>
    <p class="muted-note">Linked identity and server-side progression from Cephalon Veyl (D1). No Warframe password is stored.</p>
    ${guildPicker}
    <div class="module-actions">${refreshBtn} ${signIn ? `<a class="external-link" href="/dashboard" target="_blank" rel="noopener noreferrer">OPEN DASHBOARD &rarr;</a>` : ""}</div>
    ${err}
    ${body}
    ${serverProgress}
  </section>`;
}

function platformLabelClient(platform) {
  const p = String(platform || "").toLowerCase();
  return ({ pc: "PC", psn: "PlayStation", xbox: "Xbox", switch: "Nintendo Switch", mobile: "Mobile" })[p] || (platform || "Unknown");
}

function progressModuleMarkup() {
  const goals = state.progress.goals;
  const mastered = goals.filter(goal => goal.mastered).length;
  const percent = goals.length ? Math.round(mastered / goals.length * 100) : 0;
  return `${renderWarframeAccountPanel()}
  <div class="module-grid two-col progress-layout">
    <section class="panel module-panel progress-panel"><div class="eyebrow">OPERATOR PROFILE</div><h3 class="panel-title">Progress log <span class="local-stamp">LOCAL ONLY</span></h3>
      <p class="muted-note">Manual local record on this device. Server-side progression (when linked) is shown above.</p>
      <div class="progress-inputs"><label class="search-field"><span>MASTERY RANK</span><input type="number" min="0" max="34" step="1" data-progress-field="masteryRank" value="${escapeHtml(state.progress.masteryRank)}" placeholder="e.g. 18"></label><label class="search-field"><span>MASTERY XP (OPTIONAL)</span><input type="number" min="0" step="1" data-progress-field="masteryXp" value="${escapeHtml(state.progress.masteryXp)}" placeholder="Enter from in-game profile"></label></div>
      <div class="progress-meter"><div><strong>${mastered} / ${goals.length}</strong><span>TRACKED ITEMS MASTERED</span></div><div class="meter-track"><span style="width:${percent}%"></span></div><small>${percent}% of your manually tracked list complete</small></div>
    </section>
    <section class="panel module-panel"><div class="eyebrow">COLLECTION INTEL</div><h3 class="panel-title">Add a goal</h3><label class="search-field"><span>ITEM OR MILESTONE</span><input type="text" data-goal-name maxlength="80" placeholder="e.g. Fulmin Prime"></label><label class="select-field wide-field"><span>CATEGORY</span><select data-goal-category><option>Warframe</option><option>Primary</option><option>Secondary</option><option>Melee</option><option>Companion</option><option>Archwing</option><option>Necramech</option><option>Mod</option><option>Quest</option><option>Other</option></select></label><div class="module-actions"><button class="secondary-button" type="button" data-action="add-progress-goal">ADD TO PROGRESS LOG</button></div>
    </section>
  </div>
  <section class="panel module-panel progress-goals"><div class="panel-heading"><div><div class="eyebrow">PERSONAL TRACKING</div><h3>Collection goals</h3></div><span class="local-stamp">SAVED ON THIS DEVICE</span></div>
    ${goals.length ? `<div class="goal-list">${goals.map(goal => `<article class="goal-row${goal.mastered ? " mastered" : ""}"><button class="goal-toggle" type="button" data-action="toggle-progress-goal" data-id="${escapeHtml(goal.id)}" aria-pressed="${Boolean(goal.mastered)}"><span>${goal.mastered ? "✓" : ""}</span>${warframeItemIcon(goal.name)}<div><strong>${escapeHtml(goal.name)}</strong><small>${escapeHtml(goal.category)} · ${goal.mastered ? "MASTERED" : "IN PROGRESS"}</small></div></button><button class="goal-remove" type="button" data-action="remove-progress-goal" data-id="${escapeHtml(goal.id)}" aria-label="Remove ${escapeHtml(goal.name)}">×</button></article>`).join("")}</div>` : emptyState("No goals tracked yet", "Add items or milestones above. Your progress log stays in this browser.")}
  </section>`;
}

const WARFRAME_OVERFRAME = [{"name": "Excalibur", "id": 18, "slug": "excalibur", "url": "https://overframe.gg/items/arsenal/18/excalibur/"}, {"name": "Volt", "id": 60, "slug": "volt", "url": "https://overframe.gg/items/arsenal/60/volt/"}, {"name": "Mag", "id": 33, "slug": "mag", "url": "https://overframe.gg/items/arsenal/33/mag/"}, {"name": "Ember", "id": 16, "slug": "ember", "url": "https://overframe.gg/items/arsenal/16/ember/"}, {"name": "Loki", "id": 31, "slug": "loki", "url": "https://overframe.gg/items/arsenal/31/loki/"}, {"name": "Rhino", "id": 49, "slug": "rhino", "url": "https://overframe.gg/items/arsenal/49/rhino/"}, {"name": "Trinity", "id": 58, "slug": "trinity", "url": "https://overframe.gg/items/arsenal/58/trinity/"}, {"name": "Ash", "id": 42, "slug": "ash", "url": "https://overframe.gg/items/arsenal/42/ash/"}, {"name": "Frost", "id": 22, "slug": "frost", "url": "https://overframe.gg/items/arsenal/22/frost/"}, {"name": "Nyx", "id": 28, "slug": "nyx", "url": "https://overframe.gg/items/arsenal/28/nyx/"}, {"name": "Saryn", "id": 52, "slug": "saryn", "url": "https://overframe.gg/items/arsenal/52/saryn/"}, {"name": "Banshee", "id": 8, "slug": "banshee", "url": "https://overframe.gg/items/arsenal/8/banshee/"}, {"name": "Vauban", "id": 56, "slug": "vauban", "url": "https://overframe.gg/items/arsenal/56/vauban/"}, {"name": "Nova", "id": 1, "slug": "nova", "url": "https://overframe.gg/items/arsenal/1/nova/"}, {"name": "Nekros", "id": 38, "slug": "nekros", "url": "https://overframe.gg/items/arsenal/38/nekros/"}, {"name": "Valkyr", "id": 11, "slug": "valkyr", "url": "https://overframe.gg/items/arsenal/11/valkyr/"}, {"name": "Oberon", "id": 43, "slug": "oberon", "url": "https://overframe.gg/items/arsenal/43/oberon/"}, {"name": "Zephyr", "id": 54, "slug": "zephyr", "url": "https://overframe.gg/items/arsenal/54/zephyr/"}, {"name": "Hydroid", "id": 46, "slug": "hydroid", "url": "https://overframe.gg/items/arsenal/46/hydroid/"}, {"name": "Mirage", "id": 25, "slug": "mirage", "url": "https://overframe.gg/items/arsenal/25/mirage/"}, {"name": "Limbo", "id": 36, "slug": "limbo", "url": "https://overframe.gg/items/arsenal/36/limbo/"}, {"name": "Mesa", "id": 14, "slug": "mesa", "url": "https://overframe.gg/items/arsenal/14/mesa/"}, {"name": "Chroma", "id": 15, "slug": "chroma", "url": "https://overframe.gg/items/arsenal/15/chroma/"}, {"name": "Equinox", "id": 62, "slug": "equinox", "url": "https://overframe.gg/items/arsenal/62/equinox/"}, {"name": "Atlas", "id": 13, "slug": "atlas", "url": "https://overframe.gg/items/arsenal/13/atlas/"}, {"name": "Wukong", "id": 37, "slug": "wukong", "url": "https://overframe.gg/items/arsenal/37/wukong/"}, {"name": "Ivara", "id": 48, "slug": "ivara", "url": "https://overframe.gg/items/arsenal/48/ivara/"}, {"name": "Nezha", "id": 40, "slug": "nezha", "url": "https://overframe.gg/items/arsenal/40/nezha/"}, {"name": "Inaros", "id": 51, "slug": "inaros", "url": "https://overframe.gg/items/arsenal/51/inaros/"}, {"name": "Titania", "id": 21, "slug": "titania", "url": "https://overframe.gg/items/arsenal/21/titania/"}, {"name": "Nidus", "id": 27, "slug": "nidus", "url": "https://overframe.gg/items/arsenal/27/nidus/"}, {"name": "Octavia", "id": 10, "slug": "octavia", "url": "https://overframe.gg/items/arsenal/10/octavia/"}, {"name": "Harrow", "id": 47, "slug": "harrow", "url": "https://overframe.gg/items/arsenal/47/harrow/"}, {"name": "Gara", "id": 24, "slug": "gara", "url": "https://overframe.gg/items/arsenal/24/gara/"}, {"name": "Khora", "id": 30, "slug": "khora", "url": "https://overframe.gg/items/arsenal/30/khora/"}, {"name": "Excalibur Umbra", "id": 20, "slug": "excalibur-umbra", "url": "https://overframe.gg/items/arsenal/20/excalibur-umbra/"}, {"name": "Revenant", "id": 1378, "slug": "revenant", "url": "https://overframe.gg/items/arsenal/1378/revenant/"}, {"name": "Garuda", "id": 1377, "slug": "garuda", "url": "https://overframe.gg/items/arsenal/1377/garuda/"}, {"name": "Baruuk", "id": 1462, "slug": "baruuk", "url": "https://overframe.gg/items/arsenal/1462/baruuk/"}, {"name": "Hildryn", "id": 2388, "slug": "hildryn", "url": "https://overframe.gg/items/arsenal/2388/hildryn/"}, {"name": "Wisp", "id": 2525, "slug": "wisp", "url": "https://overframe.gg/items/arsenal/2525/wisp/"}, {"name": "Gauss", "id": 2716, "slug": "gauss", "url": "https://overframe.gg/items/arsenal/2716/gauss/"}, {"name": "Grendel", "id": 2840, "slug": "grendel", "url": "https://overframe.gg/items/arsenal/2840/grendel/"}, {"name": "Protea", "id": 4633, "slug": "protea", "url": "https://overframe.gg/items/arsenal/4633/protea/"}, {"name": "Xaku", "id": 5002, "slug": "xaku", "url": "https://overframe.gg/items/arsenal/5002/xaku/"}, {"name": "Lavos", "id": 5346, "slug": "lavos", "url": "https://overframe.gg/items/arsenal/5346/lavos/"}, {"name": "Sevagoth", "id": 5429, "slug": "sevagoth", "url": "https://overframe.gg/items/arsenal/5429/sevagoth/"}, {"name": "Yareli", "id": 5532, "slug": "yareli", "url": "https://overframe.gg/items/arsenal/5532/yareli/"}, {"name": "Caliban", "id": 5617, "slug": "caliban", "url": "https://overframe.gg/items/arsenal/5617/caliban/"}, {"name": "Gyre", "id": 5776, "slug": "gyre", "url": "https://overframe.gg/items/arsenal/5776/gyre/"}, {"name": "Styanax", "id": 5927, "slug": "styanax", "url": "https://overframe.gg/items/arsenal/5927/styanax/"}, {"name": "Voruna", "id": 5985, "slug": "voruna", "url": "https://overframe.gg/items/arsenal/5985/voruna/"}, {"name": "Citrine", "id": 6066, "slug": "citrine", "url": "https://overframe.gg/items/arsenal/6066/citrine/"}, {"name": "Kullervo", "id": 6201, "slug": "kullervo", "url": "https://overframe.gg/items/arsenal/6201/kullervo/"}, {"name": "Dagath", "id": 6285, "slug": "dagath", "url": "https://overframe.gg/items/arsenal/6285/dagath/"}, {"name": "Qorvex", "id": 6383, "slug": "qorvex", "url": "https://overframe.gg/items/arsenal/6383/qorvex/"}, {"name": "Dante", "id": 6507, "slug": "dante", "url": "https://overframe.gg/items/arsenal/6507/dante/"}, {"name": "Jade", "id": 6572, "slug": "jade", "url": "https://overframe.gg/items/arsenal/6572/jade/"}, {"name": "Koumei", "id": 7091, "slug": "koumei", "url": "https://overframe.gg/items/arsenal/7091/koumei/"}, {"name": "Cyte-09", "id": 7199, "slug": "cyte-09", "url": "https://overframe.gg/items/arsenal/7199/cyte-09/"}, {"name": "Temple", "id": 7285, "slug": "temple", "url": "https://overframe.gg/items/arsenal/7285/temple/"}, {"name": "Oraxia", "id": 7400, "slug": "oraxia", "url": "https://overframe.gg/items/arsenal/7400/oraxia/"}, {"name": "Nokko", "id": 7472, "slug": "nokko", "url": "https://overframe.gg/items/arsenal/7472/nokko/"}, {"name": "Uriel", "id": 7511, "slug": "uriel", "url": "https://overframe.gg/items/arsenal/7511/uriel/"}, {"name": "Follie", "id": 7635, "slug": "follie", "url": "https://overframe.gg/items/arsenal/7635/follie/"}, {"name": "Sirius and Orion", "id": 7962, "slug": "sirius-orion", "url": "https://overframe.gg/items/arsenal/7962/sirius-orion/"}, {"name": "Narin", "id": 8025, "slug": "narin", "url": "https://overframe.gg/items/arsenal/8025/narin/"}, {"name": "Brysko", "id": 8095, "slug": "brysko", "url": "https://overframe.gg/items/arsenal/8095/brysko/"}];


let rivenSearchCache = { q:'', at:0, rows:[], error:'' , loading:false };
function rivenAttrLabel(a){ if(!a) return ''; const name=String(a.url_name||a.name||'').replace(/_/g,' '); const v=a.value; const sign=(a.positive===false||Number(v)<0)?'':'+'; return `${sign}${v}${String(name).includes('chance')||String(name).includes('damage')||String(name).includes('speed')||String(name).includes('multishot')?'%':''} ${name}`.trim(); }
async function loadRivenSearch(q){
  const key=String(q||'').trim().toLowerCase();
  if(!key || key.length<2) return;
  if(rivenSearchCache.loading) return;
  if(rivenSearchCache.q===key && Date.now()-rivenSearchCache.at < 60*1000) return;
  rivenSearchCache.loading=true; rivenSearchCache.error='';
  try {
    const url=`https://api.warframe.market/v1/auctions/search?type=riven&weapon_url_name=${encodeURIComponent(key.replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,''))}&sort_by=price_asc`;
    const res=await fetch(url,{headers:{Accept:'application/json'}});
    if(!res.ok) throw new Error('HTTP '+res.status);
    const json=await res.json();
    const auctions = Array.isArray(json?.payload?.auctions) ? json.payload.auctions : [];
    rivenSearchCache={q:key,at:Date.now(),rows:auctions,error:'',loading:false};
  } catch(e){
    rivenSearchCache={q:key,at:Date.now(),rows:[],error:String(e&&e.message||e),loading:false};
  }
}
function renderRivenSearch(q){
  const key=String(q||'').trim().toLowerCase();
  if(!key || key.length<2) return emptyState('Search a weapon','Enter a weapon name to look up live riven auctions. If browser lookup is blocked, use the warframe.market link above.');
  if(rivenSearchCache.q!==key && !rivenSearchCache.loading){ loadRivenSearch(key).then(()=>{ if(currentView==='Rivens') refreshResults(); }); }
  if(rivenSearchCache.loading && rivenSearchCache.q!==key) return emptyState('Loading riven auctions','Fetching live auctions from warframe.market...');
  if(rivenSearchCache.error && !rivenSearchCache.rows.length) return `<div class="source-callout"><strong>Live lookup unavailable</strong><span>Direct browser access to warframe.market auction API failed (${escapeHtml(rivenSearchCache.error)}). Open warframe.market auctions for full search.</span><a class="external-link" href="https://warframe.market/auctions" target="_blank" rel="noopener noreferrer">OPEN WARFRAME.MARKET AUCTIONS &#8599;</a></div>`;
  const rows = (rivenSearchCache.rows||[]).filter(a=>!a.closed && (a.buyout_price||a.starting_price)).slice(0,20);
  if(!rows.length) return emptyState('No listings found',`No open buyout listings returned for "${escapeHtml(key)}". Try the exact weapon name or open warframe.market auctions.`) + `<div class="module-actions"><a class="external-link" href="https://warframe.market/auctions" target="_blank" rel="noopener noreferrer">OPEN WARFRAME.MARKET AUCTIONS &#8599;</a></div>`;
  const prices = rows.map(a=>Number(a.buyout_price||a.starting_price||0)).filter(n=>n>0).sort((a,b)=>a-b);
  const low=prices[0]||0, high=prices[prices.length-1]||0, median=prices.length?prices[Math.floor(prices.length/2)]:0;
  const summary = `<div class="metric-grid" style="margin-bottom:12px">
    <article class="metric-card"><span class="metric-label">LOW</span><strong class="metric-value">${low}P</strong><small class="metric-note">Lowest visible buyout</small></article>
    <article class="metric-card"><span class="metric-label">MEDIAN</span><strong class="metric-value">${median}P</strong><small class="metric-note">Middle visible buyout</small></article>
    <article class="metric-card"><span class="metric-label">HIGH</span><strong class="metric-value">${high}P</strong><small class="metric-note">Highest visible buyout</small></article>
    <article class="metric-card"><span class="metric-label">LISTINGS</span><strong class="metric-value">${rows.length}</strong><small class="metric-note">Open results shown</small></article>
  </div>`;
  return summary + table(['RIVEN','STATS','MR','ROLLS','PRICE','SELLER'], rows.map(a=>{
    const attrs = Array.isArray(a.item?.attributes)?a.item.attributes:[];
    const pos = attrs.filter(x=>x.positive).map(rivenAttrLabel).join(', ');
    const neg = (attrs.find(x=>!x.positive) ? rivenAttrLabel(attrs.find(x=>!x.positive)) : '');
    const name = `${escapeHtml((a.item?.weapon_url_name||key).replace(/_/g,' '))} ${escapeHtml(a.item?.name||'')}`.trim();
    const seller = a.owner?.ingame_name || 'Unknown';
    const price = Number(a.buyout_price||a.starting_price||0);
    return `<tr><td>${escapeHtml(name)}</td><td>${escapeHtml(pos)}${neg?` <small class="muted-note">Neg: ${escapeHtml(neg)}</small>`:''}</td><td>${escapeHtml(String(a.item?.mastery_level??'?'))}</td><td>${escapeHtml(String(a.item?.re_rolls??0))}</td><td>${price}P</td><td><button class="text-button" type="button" data-action="copy-riven-seller" data-id="${escapeHtml(seller)}">${escapeHtml(seller)}</button></td></tr>`;
  }));
}

function renderProgressTracker() {
  const st = warframeLinkState;
  if (!st.loaded && !st.loading) { fetchWarframeLinkState().then(() => { if (currentView === "Progress Tracker") setView(currentView); }); }
  const guildOptions = (st.guilds || []).map(g => `<option value="${escapeHtml(g.id)}" ${g.id===st.guildId?'selected':''}>${escapeHtml(g.name || g.id)}</option>`).join("");
  const guildPicker = (st.guilds && st.guilds.length > 1) ? `<label class="search-field"><span>DISCORD SERVER</span><select data-action="warframe-guild-select">${guildOptions}</select></label>` : "";
  if (st.loading) return `<section class="panel module-panel"><div class="eyebrow">ACCOUNT SYNC</div><h3 class="panel-title">Loading</h3><p class="muted-note">Loading account status...</p></section>`;
  if (!st.signedIn) return `<section class="panel module-panel"><div class="eyebrow">ACCOUNT SYNC</div><h3 class="panel-title">Sign in required</h3><p class="muted-note">Sign in with Discord to link and sync your Warframe account.</p><div class="module-actions"><a class="external-link" href="/auth/login?next=%2F%3Fopen%3Dprogress">SIGN IN WITH DISCORD &#8599;</a></div></section>`;
  if (!st.guildId) {
    if (st.guilds && st.guilds.length === 1) { fetchWarframeLinkState(st.guilds[0].id).then(() => { if (currentView === "Progress Tracker") setView(currentView); }); return `<section class="panel module-panel"><div class="eyebrow">ACCOUNT SYNC</div><h3 class="panel-title">Loading</h3><p class="muted-note">Loading account status...</p></section>`; }
    return `<section class="panel module-panel"><div class="eyebrow">ACCOUNT SYNC</div><h3 class="panel-title">Link your Warframe account</h3>${guildPicker}<p class="muted-note">No linked Warframe account was found. Use <code>/link</code> in Discord to verify your Warframe account, then return here to sync.</p></section>`;
  }

  const linked = st.data?.linked;
  const sync = st.data?.sync;
  const snap = sync?.snapshot || {};
  const name = linked?.warframeIgn || snap?.displayName || "Not linked";
  const platform = linked?.platform || sync?.platform || "?";
  const mr = (snap?.masteryRank ?? sync?.masteryRank);
  const last = sync?.lastSyncedAt ? new Date(sync.lastSyncedAt).toLocaleString() : "Never";
  const status = sync?.lastSyncStatus || "never";
  const err = sync?.lastSyncError ? `<p class="muted-note">Last error: ${escapeHtml(String(sync.lastSyncError))}</p>` : "";
  const changes = (window.__lastSyncChanges || []).map(c => `<li>${escapeHtml(c.label || c.field)}: ${escapeHtml(String(c.before ?? "?"))} ? ${escapeHtml(String(c.after ?? "?"))}</li>`).join("");
  const tokenBlock = window.__veylSyncToken ? `
    <div class="source-callout" style="margin-top:10px">
      <strong>Sync token (paste into browser companion)</strong>
      <span style="word-break:break-all">${escapeHtml(window.__veylSyncToken)}</span>
      <small class="muted-note">Expires: ${escapeHtml(window.__veylSyncTokenExpires || "")}. Token is short-lived. Do not share it.</small>
    </div>` : "";

  const summaryRows = [
    ["Display name", snap?.displayName ?? "?"],
    ["Mastery Rank", mr ?? "?"],
    ["Clan", snap?.clanName ?? "?"],
    ["Missions completed", snap?.missionsCompleted ?? "Unavailable"],
    ["Quests (count)", snap?.questCount ?? "Unavailable"],
    ["Intrinsics (count)", snap?.intrinsicCount ?? "Unavailable"],
    ["Warframes (count)", snap?.suitCount ?? "Unavailable"],
    ["Weapons (count)", snap?.weaponCount ?? "Unavailable"],
  ].map(([k,v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(String(v))}</td></tr>`).join("");

  return `
    <section class="panel module-panel">
      <div class="eyebrow">ACCOUNT SYNC</div>
      <h3 class="panel-title">Warframe account</h3>
      ${guildPicker}
      <div class="metric-grid" style="margin:12px 0">
        <article class="metric-card"><span class="metric-label">ACCOUNT</span><strong class="metric-value">${escapeHtml(String(name))}</strong><small class="metric-note">${escapeHtml(String(platform))}</small></article>
        <article class="metric-card"><span class="metric-label">MASTERY RANK</span><strong class="metric-value">${escapeHtml(String(mr ?? "?"))}</strong><small class="metric-note">From last snapshot</small></article>
        <article class="metric-card"><span class="metric-label">LAST SYNC</span><strong class="metric-value" style="font-size:1rem">${escapeHtml(last)}</strong><small class="metric-note">Status: ${escapeHtml(String(status))}</small></article>
        <article class="metric-card"><span class="metric-label">LINK</span><strong class="metric-value" style="font-size:1rem">${linked ? "VERIFIED" : "NOT LINKED"}</strong><small class="metric-note">${linked ? "Officer-witnessed link" : "Link via Discord /link"}</small></article>
      </div>
      ${err}
      <div class="module-actions" style="margin:10px 0; display:flex; gap:8px; flex-wrap:wrap;">
        <button class="text-button" type="button" data-action="sync-generate-token">GENERATE SYNC TOKEN</button>
        <button class="text-button" type="button" data-action="sync-queue-refresh">QUEUE REFRESH</button>
        <button class="text-button" type="button" data-action="sync-refresh-status">REFRESH STATUS</button>
        <button class="text-button" type="button" data-action="sync-unlink">UNLINK</button>
      </div>
      ${tokenBlock}
      <div class="source-callout" style="margin-top:10px">
        <strong>Browser companion (no JSON copy/paste)</strong>
        <span>Generate a token, open the Cephalon Veyl browser companion extension, paste the token, sign in to Warframe.com, open your profile, then click ?Send to Veyl?. The companion sends only the public profile payload needed for sync.</span>
      </div>
      ${changes ? `<div class="source-callout" style="margin-top:10px"><strong>Recent changes (last sync)</strong><ul style="margin:6px 0 0 18px">${changes}</ul></div>` : ""}
    </section>
    <section class="panel module-panel">
      <div class="eyebrow">PROFILE SNAPSHOT</div>
      <h3 class="panel-title">Latest synced data</h3>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>FIELD</th><th>VALUE</th></tr></thead><tbody>${summaryRows}</tbody></table></div>
      <p class="muted-note" style="margin-top:10px">Only fields returned by the public profile are shown. ?Unavailable? means the profile did not expose that field; it is not treated as zero.</p>
    </section>`;
}
function renderWarframes(query) {
  const q = String(query || "").trim().toLowerCase();
  const rows = WARFRAME_OVERFRAME.filter(w => !q || w.name.toLowerCase().includes(q));
  const links = rows.map(w => {
    const market = `https://warframe.market/items/${encodeURIComponent(w.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') + '_set')}`;
    return `<div class="wf-link-row">
      <span class="wf-link-name">${escapeHtml(w.name)}</span>
      <span class="wf-link-actions">
        <a class="text-button" href="${w.url}" target="_blank" rel="noopener noreferrer">OVERFRAME &#8599;</a>
        <a class="text-button" href="${market}" target="_blank" rel="noopener noreferrer">MARKET SET &#8599;</a>
      </span>
    </div>`;
  }).join("");
  return `
    <section class="panel module-panel">
      <div class="eyebrow">WARFRAME DIRECTORY</div>
      <h3 class="panel-title">Build archive</h3>
      <p class="muted-note">Pick a Warframe to open Overframe builds and the warframe.market set listing. Live market pricing is fetched by the Market relay where available; direct links always work. Unofficial fan companion, not affiliated with Overframe.gg, warframe.market, or Digital Extremes.</p>
      <div class="source-callout" style="margin-top:10px"><strong>Live sources</strong><span>Overframe for builds. warframe.market for trading/prices.</span><div class="module-actions"><a class="external-link" href="https://overframe.gg/" target="_blank" rel="noopener noreferrer">OVERFRAME.GG &#8599;</a><a class="external-link" href="https://warframe.market/" target="_blank" rel="noopener noreferrer">WARFRAME.MARKET &#8599;</a></div></div>
      <div class="wf-grid">${links || '<p class="muted-note">No Warframe matches that name.</p>'}</div>
    </section>`;
}
const modules = {
  "World State": { defaults: { category: "All" }, markup: f => listModule(chipRow("category", WORLD_CATEGORIES, f.category), worldStateNote()), results: f => { const rows = SAMPLE.worldState.filter(e => f.category === "All" || e.category === f.category); return rows.length ? `<div class="world-state-grid">${rows.map(renderWorldEvent).join("")}</div>` : emptyState("No events in this category", "Choose another category to review current activity."); } },
  "Progress Tracker": { defaults: {}, markup: () => renderProgressTracker() },
  "Market": {
    defaults: { q: "", scope: "All" }, markup: f => listModule(searchField("Search Warframe.market items", f.q) + chipRow("scope", ["All", "Watchlist"], f.scope) + `<div class="source-callout" style="margin-top:10px"><strong>Warframe.market quick links</strong><span>Live relay data when available. For direct trading, use warframe.market. Unofficial fan companion, not affiliated with Warframe.market or Digital Extremes.</span><div class="module-actions"><a class="external-link" href="https://warframe.market/" target="_blank" rel="noopener noreferrer">ITEMS MARKET &#8599;</a><a class="external-link" href="https://warframe.market/auctions" target="_blank" rel="noopener noreferrer">RIVENS / CONTRACTS &#8599;</a><a class="external-link" href="https://overframe.gg/" target="_blank" rel="noopener noreferrer">OVERFRAME BUILDS &#8599;</a></div></div>`, `${MARKET_ATTRIBUTION} ? LIVE RECENT ORDERS ? CACHED 60 SECONDS ? <a href="${WARFRAME_MARKET_DOCS}" target="_blank" rel="noopener noreferrer">SOURCE</a>`),
    results: f => { const q = f.q.trim().toLowerCase(), watched = new Set(state.watchlist); if (!q && f.scope === "All") return renderRecentMarketListings(); if (!marketItems.length) { const slug=q.replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,""); const href=q.length>=2?`${WARFRAME_MARKET}/items/${encodeURIComponent(slug)}`:WARFRAME_MARKET; return `<div class="source-callout"><strong>Market data unavailable</strong><span>Live catalogue unavailable. Open warframe.market for current listings.</span><a class="text-button" href="${href}" target="_blank" rel="noopener noreferrer">OPEN WARFRAME.MARKET</a></div>`; } const rows = marketItems.filter(m => (f.scope === "All" || watched.has(m.name)) && (!q || `${m.name} ${m.tags.join(" ")}`.toLowerCase().includes(q))); const shown = (q || f.scope === "Watchlist" ? rows : rows.filter(m => watched.has(m.name))).slice(0,25); if (!shown.length) return f.scope === "Watchlist" && !q ? emptyState("Watchlist is empty", "Search for an item and select WATCH to save it on this device.") : q.length < 2 ? emptyState("Search the market catalogue", "Enter at least two characters to find current items.") : emptyState("No matching items", "Try another item name."); return table(["ITEM","CATEGORY","BEST ONLINE SELL","BEST ONLINE BUY","LIVE ORDERS","WATCH"], shown.map(m => { const on=watched.has(m.name), orders=normalizeOrders(marketQuotes.get(m.slug)), sells=orders.filter(o=>o.type==="sell"&&/online|ingame/i.test(o.seller?.status||o.user?.status||"")).map(o=>Number(o.platinum)).filter(Number.isFinite).sort((a,b)=>a-b), buys=orders.filter(o=>o.type==="buy"&&/online|ingame/i.test(o.seller?.status||o.user?.status||"")).map(o=>Number(o.platinum)).filter(Number.isFinite).sort((a,b)=>b-a), busy=marketQuoteLoading.has(m.slug), kind=m.tags.find(t=>/weapon|warframe|mod|arcane|relic|companion|resource/i.test(t))||m.tags[0]||"Item"; return `<tr><td>${marketItemIcon(m)}${escapeHtml(m.name)}</td><td>${escapeHtml(kind)}</td><td>${sells.length?sells[0]+"p":"&mdash;"}</td><td>${buys.length?buys[0]+"p":"&mdash;"}</td><td><button class="text-button" type="button" data-action="market-price" data-id="${escapeHtml(m.slug)}"${busy||!recentMarketStreaming?" disabled":""}>${!recentMarketStreaming?"STREAM OFFLINE":busy?"LOADING…":marketQuotes.has(m.slug)?sells.length+" sell / "+buys.length+" buy":"CHECK LIVE"}</button> <a class="text-button" href="${WARFRAME_MARKET}/items/${encodeURIComponent(m.slug)}" target="_blank" rel="noopener noreferrer">OPEN MARKET &rarr;</a></td><td><button class="watch-toggle${on?" on":""}" type="button" data-action="watch" data-id="${escapeHtml(m.name)}" aria-pressed="${on}">${on?"WATCHING":"WATCH"}</button></td></tr>`; })); }
  },
  "Warframes": { defaults: { q: "" }, markup: f => listModule(searchField("Search Warframes", f.q), `OVERFRAME.GG BUILD LINKS &#183; UNOFFICIAL DIRECTORY &#183; <a href="https://overframe.gg/" target="_blank" rel="noopener noreferrer">OVERFRAME.GG</a>`), results: f => renderWarframes(f.q) },
  "Rivens": {
    defaults: { q: "" },
    markup: f => listModule(searchField("Weapon name (e.g. Torid, Rubico, Glaive)", f.q) + `<div class="module-actions"><a class="external-link" href="https://warframe.market/auctions" target="_blank" rel="noopener noreferrer">OPEN RIVEN AUCTIONS ON WARFRAME.MARKET &#8599;</a></div><p class="muted-note" style="margin-top:10px">Unofficial fan companion. Not affiliated with Digital Extremes or warframe.market.</p>`, `WARFRAME.MARKET RIVEN AUCTIONS &#183; LIVE BROWSER LOOKUP &#183; <a href="https://warframe.market/auctions" target="_blank" rel="noopener noreferrer">SOURCE</a>`),
    results: f => renderRivenSearch(f.q)
  },
  "Lich Intel": { defaults: {}, markup: () => listModule(`<div class="source-callout"><strong>Eleanor's Coda foundry · Höllvania Central Mall</strong><span>Active Coda weapons rotate every 4 days at 00:00 UTC. Trade 10 Live Heartcells from a vanquished Technocyte Coda for one weapon.</span><a href="https://wiki.warframe.com/w/Coda_Weapons" target="_blank" rel="noopener noreferrer">CODA WEAPONS REFERENCE ↗</a></div>`,`LIVE CODA CATALOGUE · WARFRAME STATUS · ROTATION EVERY 4 DAYS`), results: () => renderCodaIntel()+`<div class="source-callout" style="margin-top:14px"><strong>Kuva Lich and Sister contracts</strong><span>Trade adversaries and their weapons directly on Warframe.market. Cephalon Veyl does not invent or mirror contract details.</span><a href="${WARFRAME_MARKET_AUCTIONS}" target="_blank" rel="noopener noreferrer">OPEN LICH & SISTER AUCTIONS ↗</a></div>` },
  "Relic Tracker": { defaults: { q:"", refinement:"Intact" }, markup: f => listModule(searchField("Search relic or reward",f.q)+selectField("refinement","REFINEMENT",REFINEMENTS,f.refinement,false),`WARFRAME STATUS + WFCD RELIC DATA · REFINEMENT CHANCES · VAULT STATUS · DROP LOCATIONS · <a href="https://github.com/WFCD/warframe-relic-data" target="_blank" rel="noopener noreferrer">SOURCE</a>`), results: f => { const q=f.q.trim().toLowerCase(); if(relicDataUnavailable&&!relicData.length)return emptyState("Relic data unavailable","The current catalogue could not be loaded. Try again later or consult official drop tables."); const rows=relicData.filter(r=>!q||`${r.name} ${Object.values(r.rewardsByRefinement).flat().map(x=>x.name).join(" ")}`.toLowerCase().includes(q)).slice(0,relicVisibleLimit); if(!rows.length)return emptyState(q?"No matching relics or rewards":"Relic data is loading",q?"Try another relic or reward name.":"Please wait while the current catalogue loads."); return rows.map(r=>{const rewards=r.rewardsByRefinement[f.refinement]||[],v=r.vaulted===true?"VAULTED":r.vaulted===false?"AVAILABLE":"VAULT STATUS UNKNOWN";return `<div class="relic-block"><div class="relic-head"><strong>${warframeItemIcon(r.tier)}${escapeHtml(r.name)} RELIC</strong><span class="tag${r.vaulted===true?" tag-red":""}">${v}</span></div>${rewards.length?table(["REWARD","RARITY",f.refinement.toUpperCase()+" CHANCE"],rewards.map(x=>`<tr><td>${escapeHtml(x.name)}</td><td>${escapeHtml(x.rarity)}</td><td>${Number.isFinite(x.chance)?x.chance+"%":"—"}</td></tr>`)):emptyState("No refinement data","The source record has no rewards for this refinement.")}${relicDetailBlock(r)}</div>`;}).join("")+(relicData.length>rows.length?`<div class="module-actions"><button class="secondary-button" type="button" data-action="relic-more">LOAD MORE RELICS</button><span class="muted-note">Showing ${rows.length} of ${relicData.length}</span></div>`:""); } },
  "Drop Finder": { defaults: { q: "" }, markup: f => listModule(searchField("Search mods, Prime parts, resources, or relic rewards", f.q), `WFCD WARFRAME-DROP-DATA · MISSION DROP CHANCES · <a href="https://github.com/WFCD/warframe-drop-data" target="_blank" rel="noopener noreferrer">SOURCE</a>`), results: f => renderDropFinder(f.q) },
  "Notifications": { defaults:{}, markup:()=>`<div class="module-grid two-col"><section class="panel module-panel"><div class="eyebrow">LIVE ACTIVITY</div><h3 class="panel-title">Origin System</h3><p class="muted-note">World State shows current activities and timers. Market and relic views refresh from their sources.</p><a class="external-link" href="#" data-view="World State">OPEN WORLD STATE ↗</a></section><section class="panel module-panel"><div class="eyebrow">SERVER DELIVERY</div><h3 class="panel-title">Cephalon Veyl notifications</h3><p class="muted-note">Add the bot and choose which channels receive updates.</p><a class="external-link" href="${CEPHALON_VEYL_ADD_TO_SERVER_URL}" target="_blank" rel="noopener noreferrer">ADD CEPHALON VEYL TO YOUR SERVER ↗</a></section></div>` },
  "Discord": { defaults:{}, markup:()=>`<div class="module-grid two-col"><section class="panel module-panel"><div class="eyebrow">ADD CEPHALON VEYL</div><h3 class="panel-title">Bring Cephalon Veyl to your server</h3><p class="muted-note">Add the bot to your Discord server, then use the dashboard to configure roles, moderation, logs, and notifications.</p><div class="module-actions"><a class="external-link" href="${CEPHALON_VEYL_ADD_TO_SERVER_URL}" target="_blank" rel="noopener noreferrer">ADD CEPHALON VEYL TO YOUR SERVER &rarr;</a><a class="external-link" href="/dashboard" target="_blank" rel="noopener noreferrer">OPEN SERVER DASHBOARD &rarr;</a></div></section><section class="panel module-panel"><div class="eyebrow">ANOTHER SERVER</div><h3 class="panel-title">Install in a server you manage</h3><p class="muted-note">Use the same install link on any server where you can invite bots.</p><a class="external-link" href="${CEPHALON_VEYL_ADD_TO_SERVER_URL}" target="_blank" rel="noopener noreferrer">ADD CEPHALON VEYL TO ANOTHER SERVER &rarr;</a></section></div>
  <section class="panel module-panel"><div class="eyebrow">IN DISCORD</div><h3 class="panel-title">What Cephalon Veyl can do</h3><p class="muted-note">Slash commands and server tools available after install.</p><div class="goal-list"><article class="goal-row"><span class="goal-toggle"><span>&bull;</span><div><strong>Warframe intel</strong><small>/warframe world state, alerts, fissures, sorties, archon hunt, nightwave, events, and /coda weapons. /where finds mission drop sources and chances.</small></div></span></article><article class="goal-row"><span class="goal-toggle"><span>&bull;</span><div><strong>Market and rivens</strong><small>/pc and /market for live prices, orders, watchlists and recent listings. /riven for weapon stats, attributes and tracked entries.</small></div></span></article><article class="goal-row"><span class="goal-toggle"><span>&bull;</span><div><strong>Moderation</strong><small>Warn, timeout, kick, ban, purge, slowmode, lock, cases and auto-moderation rules.</small></div></span></article><article class="goal-row"><span class="goal-toggle"><span>&bull;</span><div><strong>Roles and logs</strong><small>Reaction roles, join roles, message and member logs, with per-server dashboard controls.</small></div></span></article><article class="goal-row"><span class="goal-toggle"><span>&bull;</span><div><strong>Notifications</strong><small>Route world-state and market updates to the channels you choose from the dashboard.</small></div></span></article></div></section>` },
  "Settings": { defaults:{}, markup:()=>`<section class="panel module-panel connection-settings"><div class="eyebrow">DISCORD RELAY</div><h3 class="panel-title">Add Cephalon Veyl to your server</h3><p class="muted-note">Install Cephalon Veyl in a Discord server you manage.</p><a class="external-link" href="${CEPHALON_VEYL_ADD_TO_SERVER_URL}" target="_blank" rel="noopener noreferrer">ADD CEPHALON VEYL TO YOUR SERVER ↗</a></section>
    ${renderWarframeAccountPanel()}
    <section class="panel module-panel"><div class="eyebrow">ARTWORK CREDITS</div><h3 class="panel-title">Warframe Fan Kit &amp; Creator Assets</h3><p class="muted-note">Icons and imagery are sourced from Digital Extremes’ Warframe Fan Kit, Creator Pack and Public Export. Cephalon Veyl is an unofficial fan companion and is not endorsed by Digital Extremes.</p><div class="module-actions"><a class="external-link" href="https://wiki.warframe.com/w/Category:Official_Image_Asset" target="_blank" rel="noopener noreferrer">OFFICIAL IMAGE ASSET CATEGORY ↗</a><a class="external-link" href="https://www.warframe.com/en/contentpolicy" target="_blank" rel="noopener noreferrer">WARFRAME CONTENT POLICY ↗</a></div></section>
    <section class="panel module-panel"><div class="eyebrow">DISPLAY AND BEHAVIOUR</div><h3 class="panel-title">Companion preferences</h3>${toggleList(PREF_OPTIONS)}<label class="select-field wide-field"><span>DEFAULT VIEW ON LAUNCH</span><select data-pref="prefs.defaultView">${Object.keys(viewCopy).map(v=>`<option value="${v}"${v===state.prefs.defaultView?" selected":""}>${v}</option>`).join("")}</select></label><p class="muted-note">Used when \"Remember last view\" is off.</p></section>
    <section class="panel module-panel"><div class="eyebrow">DATA</div><h3 class="panel-title">Reset</h3><p class="muted-note">Clears local preferences, watchlist, and progress data.</p><div class="module-actions"><button class="secondary-button" type="button" data-action="reset">RESET TO DEFAULTS</button></div></section>` }
};

function moduleShell(view) {
  const [title, subtitle] = viewCopy[view];
  const artwork = {
    "World State": ["icon-command.png", "Origin System chart"],
    "Progress Tracker": ["icon-warframe.png", "Progress"],
    "Warframes": ["icon-warframe.png", "Warframes"],
    Market: ["icon-market.png", "Market"],
    "Rivens": ["icon-riven.png", "Rivens"],
    "Lich Intel": ["icon-lich.png", "Adversary & Coda"],
    "Relic Tracker": ["icon-relic.png", "Relic archive"],
    "Drop Finder": ["icon-simaris.png", "Drop table archive"],
    Notifications: ["icon-alert.png", "Alerts & signals"],
    Discord: ["icon-link.png", "Discord relay"],
    Settings: ["icon-gear.png", "Void relay settings"]
  }[view];
  return `<section class="welcome-row">
      <div class="welcome-heading"><div class="eyebrow"><span class="eyebrow-line"></span> CEPHALON VEYL // ${view.toUpperCase()}</div>
      <h1>${title}</h1><p class="subheading">${subtitle}</p></div>
      <div class="welcome-side">${artwork ? `<div class="welcome-artwork">${primeIcon(artwork[0], "welcome-icon")}<span>${artwork[1]}</span></div>` : ""}</div>
    </section>${modules[view].markup(filters[view])}`;
}

function liveExpiry(value) {
  const timestamp = Date.parse(value || "");
  const remaining = timestamp - Date.now();
  return Number.isFinite(timestamp) && remaining > 0 && remaining <= 30 * 24 * 60 * 60 * 1000 ? timestamp : null;
}

function worldStateNote() {
  if (!worldStateLive) return SAMPLE.worldState.length ? "WORLD STATE OFFLINE · NO LIVE DATA YET" : "CONNECTING TO WARFRAME STATUS API";
  return `${worldStateStale ? "STALE COPY · LAST GOOD UPDATE" : "LIVE WARFRAME STATUS API"} · ${new Date(worldStateFetchedAt).toLocaleTimeString()}`;
}

function renderWorldEvent(e) {
  const icon = categoryIcon(e.category, "event-icon");
  const timer = e.endsAt
    ? `<strong data-ends="${e.endsAt}">${formatRemaining(e.endsAt - Date.now())}</strong><small>REMAINING</small>`
    : e.progress != null
      ? `<strong>${e.progress}%</strong><small>PROGRESS</small>`
      : `<strong>ACTIVE</strong><small>STATUS</small>`;
  const facts = [e.missionType && ["MISSION", e.missionType], e.node && ["STAR CHART", e.node], e.modifier && ["MODIFIER", e.modifier], e.faction && ["FACTION", e.faction], e.boss && ["TARGET", e.boss], e.level && ["LEVEL", e.level], e.mapType && ["MAP TYPE", e.mapType], e.hazards && ["HAZARDS", e.hazards], e.boon && ["BOON", e.boon]]
    .filter(Boolean);
  const missionRows = Array.isArray(e.missions) && e.missions.length
    ? `<ul class="world-mission-list">${e.missions.map((mission, index) => `<li class="world-mission-row"><div><strong>${escapeHtml(mission.name || `Mission ${index + 1}`)}</strong><small>${escapeHtml([mission.node, mission.missionType, mission.modifier].filter(Boolean).join(" · ") || mission.detail || "Details unavailable")}</small>${mission.description ? `<small>${escapeHtml(mission.description)}</small>` : ""}</div><span class="mission-index">${escapeHtml(mission.indexLabel || `STAGE ${index + 1}`)}</span></li>`).join("")}</ul>`
    : "";
  const footerLabel = { "Global Boosts": "SYSTEM BOOST", "Daily Deals": "MARKET PRICE", "Void Trader": "TRADER STOCK", Syndicate: "BOUNTY BOARD", "Steel Path": "TESHIN ROTATION", Nightwave: "NIGHTWAVE REPUTATION", Archimedea: "MISSION INTEL", Duviri: "CIRCUIT CHOICES", Synthesis: "SIMARIS TARGET" }[e.category] || "REWARD / INTEL";
  const timing = e.activation && e.activation > Date.now() ? `<small class="starts-at">OPENS IN ${formatRemaining(e.activation - Date.now())}</small>` : "";
  const sourceLink = e.sourceUrl && /^https:\/\//i.test(e.sourceUrl) ? `<a class="external-link event-source" href="${escapeHtml(e.sourceUrl)}" target="_blank" rel="noopener noreferrer">OPEN SOURCE ↗</a>` : "";
  return `<article class="world-event-card">
    <header class="world-event-head"><div class="event-symbol ${e.category.toLowerCase().replace(/\s+/g, "-")}">${icon}</div><div class="world-event-title"><strong>${escapeHtml(e.label)}</strong><small>${escapeHtml(e.location)}</small></div><span class="tag">${escapeHtml(e.tag)}</span></header>
    ${e.description ? `<p class="world-event-description">${escapeHtml(e.description)}</p>` : ""}
    ${sourceLink}
    ${facts.length ? `<div class="world-event-facts">${facts.map(([label, value]) => `<div><small>${escapeHtml(label)}</small><span>${escapeHtml(value)}</span></div>`).join("")}</div>` : ""}
    ${missionRows}
    <footer class="world-event-foot"><div><small>${footerLabel}</small><span>${escapeHtml(e.reward || "No reward details supplied")}</span></div><div class="event-timer">${timing}${timer}</div></footer>
  </article>`;
}

function liveWorldState(data) {
  const rows = [];
  const add = (category, label, tag, location, reward, endsAt, progress, extra = {}) => {
    if (endsAt && endsAt <= Date.now()) return;
    rows.push({ category, label, tag: tag || "ACTIVE", location: location || "Location unavailable", reward: reward || "—", endsAt, progress, ...extra });
  };
  const remaining = list => Array.isArray(list) ? list : [];

  const rewardText = reward => reward?.asString || reward?.items?.map(item => item.name).join(", ") || reward?.countedItems?.map(item => `${item.count}× ${item.type}`).join(", ") || "—";
  remaining(data.fissures).forEach(item => add("Fissures", "Void Fissure", [item.tier, item.isStorm ? "STORM" : "", item.isHard ? "STEEL PATH" : ""].filter(Boolean).join(" · "), item.node, item.missionType, liveExpiry(item.expiry), null, { missionType: item.missionType, node: item.node, faction: item.enemy, description: item.isStorm ? "Void Storm active on this node." : "" }));
  remaining(data.alerts).forEach(item => add("Alerts", "Alert", item.mission?.type, item.mission?.node, rewardText(item.mission?.reward), liveExpiry(item.expiry), null, { missionType: item.mission?.type, node: item.mission?.node, faction: item.mission?.faction, level: item.mission?.minEnemyLevel && `${item.mission.minEnemyLevel}–${item.mission.maxEnemyLevel}` }));
  remaining(data.invasions).filter(item => !item.completed).forEach(item => add("Invasions", "Invasion", `${item.attacker?.faction || "Attacker"} vs ${item.defender?.faction || "Defender"}`, item.node, `Attacker: ${rewardText(item.attacker?.reward)} · Defender: ${rewardText(item.defender?.reward)}`, liveExpiry(item.expiry), Math.floor(item.completion || 0), { node: item.node, faction: `${item.attacker?.faction || "Unknown"} / ${item.defender?.faction || "Unknown"}` }));

  if (data.arbitration && !data.arbitration.expired && data.arbitration.type && data.arbitration.type !== "Unknown" && liveExpiry(data.arbitration.expiry)) {
    const arbitrationNode = String(data.arbitration.node || "");
    const readableNode = arbitrationNode.startsWith("SolNode") ? "Node details unavailable" : arbitrationNode;
    const missionType = data.arbitration.missionType || data.arbitration.type;
    add("Arbitrations", "Arbitration", missionType, readableNode, data.arbitration.rewardPool || "Arbitration rotation", liveExpiry(data.arbitration.expiry), null, { missionType, node: readableNode, faction: data.arbitration.enemy });
  }
  if (data.sortie) {
    const variants = remaining(data.sortie.variants);
    if (variants.length) {
      add("Sorties", `Sortie · ${data.sortie.boss || "Active"}`, `${variants.length} MISSIONS`, data.sortie.faction || "Sortie deployment", data.sortie.rewardPool || "Sortie reward pool", liveExpiry(data.sortie.expiry), null, {
        faction: data.sortie.faction,
        boss: data.sortie.boss,
        description: "Three-mission sortie. Each stage is listed separately below.",
        missions: variants.map((mission, index) => ({
          indexLabel: `STAGE ${index + 1}`,
          name: mission.missionType || `Mission ${index + 1}`,
          node: mission.node,
          missionType: mission.missionType,
          modifier: mission.modifier,
          description: mission.modifierDescription || ""
        }))
      });
    }
  }
  if (data.archonHunt) {
    const missions = remaining(data.archonHunt.missions).length ? data.archonHunt.missions : remaining(data.archonHunt.variants);
    if (missions.length) {
      add("Archon Hunts", `Archon Hunt · ${data.archonHunt.boss || "Active"}`, `${missions.length} MISSIONS`, data.archonHunt.faction || "Archon Hunt", data.archonHunt.rewardPool || "Archon Hunt reward pool", liveExpiry(data.archonHunt.expiry), null, {
        faction: data.archonHunt.faction,
        boss: data.archonHunt.boss,
        description: "Archon Hunt stages. Each mission is listed separately below.",
        missions: missions.map((mission, index) => ({
          indexLabel: `STAGE ${index + 1}`,
          name: mission.type || mission.missionType || `Mission ${index + 1}`,
          node: mission.node,
          missionType: mission.type || mission.missionType,
          modifier: Array.isArray(mission.levelAuras) ? mission.levelAuras.map(aura => typeof aura === "string" ? aura : aura.name || aura.description || "").filter(Boolean).join(", ") : "",
          description: [mission.nightmare && "Nightmare mission", mission.archwingRequired && "Archwing required", mission.isSharkwing && "Archwing underwater"].filter(Boolean).join(" · ")
        }))
      });
    }
  }
  remaining(data.globalUpgrades).forEach(boost => add("Global Boosts", boost.upgrade || "System Boost", `${boost.operation || "Boost"} ${boost.operationSymbol || ""}${boost.upgradeOperationValue ?? ""}`.trim(), "Origin System", boost.upgrade || "Global upgrade", liveExpiry(boost.expiry), null, { description: "Active system-wide booster", boon: `${boost.operation || "Boost"} ${boost.operationSymbol || ""}${boost.upgradeOperationValue ?? ""}`.trim() }));
  remaining(data.events).forEach(event => add("Events", event.name || "System Event", event.tooltip || "EVENT", event.node || event.victimNode || "Origin System", rewardText(event.reward) !== "—" ? rewardText(event.reward) : event.description, liveExpiry(event.expiry), null, { node: event.node || event.victimNode, faction: event.faction, description: event.description || event.tooltip }));
  const now = Date.now();
  const nightwave = data.nightwave;
  remaining(nightwave?.activeChallenges).filter(challenge => (challenge.isPermanent || !challenge.expiry || liveExpiry(challenge.expiry)) && !challenge.desc?.includes("[PH]")).forEach(challenge => add("Nightwave", challenge.title || "Nightwave Challenge", [challenge.isElite ? "ELITE" : "", challenge.isDaily ? "DAILY" : "WEEKLY"].filter(Boolean).join(" · "), "Nightwave", `${challenge.reputation ?? 0} Standing`, liveExpiry(challenge.expiry), null, { description: challenge.desc, faction: challenge.isPermanent ? "Permanent" : "Limited time" }));
  if (data.steelPath) {
    const currentReward = data.steelPath.currentReward;
    if (currentReward) add("Steel Path", "Steel Path · Teshin's Offering", `${currentReward.cost ?? "—"} STEEL ESSENCE`, "Teshin · weekly rotation", currentReward.name || "Current Steel Path offering", liveExpiry(data.steelPath.expiry), null, { boon: currentReward.cost != null ? `${currentReward.cost} Steel Essence` : "Current weekly reward", description: `Rotation refreshes in ${data.steelPath.remaining || "the listed rotation window"}.` });
    if (data.steelPath.incursions?.expiry) add("Steel Path", "Steel Path Incursions", "DAILY ROTATION", "Steel Path Star Chart", "Daily Incursion rotation window", liveExpiry(data.steelPath.incursions.expiry), null, { description: "The feed supplies the daily rotation window but not mission names." });
  }
  remaining(data.archimedeas).filter(missionSet => liveExpiry(missionSet.expiry)).forEach(missionSet => {
    const personal = remaining(missionSet.personalModifiers).map(modifier => modifier.name).filter(Boolean);
    const missions = remaining(missionSet.missions);
    if (!missions.length) return;
    add("Archimedea", "Archimedea", `${missions.length} MISSIONS`, "Whispers in the Walls", missions.map(m => m.missionType).filter(Boolean).join(" · ") || "Archimedea mission set", liveExpiry(missionSet.expiry), null, {
      description: "Each Archimedea mission is listed separately below.",
      boon: personal.length ? `Personal modifiers: ${personal.join(", ")}` : "",
      missions: missions.map((mission, index) => ({
        indexLabel: `MISSION ${index + 1}`,
        name: mission.missionType || `Mission ${index + 1}`,
        node: mission.faction || "Archimedea",
        missionType: mission.missionType,
        modifier: mission.deviation?.name || "",
        description: [mission.deviation?.description, remaining(mission.risks).map(risk => `${risk.isHard ? "Elite" : "Standard"}: ${risk.name}`).filter(Boolean).join(" · ")].filter(Boolean).join(" ")
      }))
    });
  });
  const syndicateGroups = new Map();
  remaining(data.syndicateMissions).filter(mission => !mission.expiry || liveExpiry(mission.expiry)).forEach(mission => {
    const key = mission.syndicate || "Syndicate";
    if (!syndicateGroups.has(key)) syndicateGroups.set(key, { jobs: new Map(), nodes: new Set(), expiries: [] });
    const group = syndicateGroups.get(key);
    remaining(mission.nodes).forEach(node => group.nodes.add(node));
    if (liveExpiry(mission.expiry)) group.expiries.push(liveExpiry(mission.expiry));
    remaining(mission.jobs).forEach(job => {
      const label = `${job.type || "Assignment"}${job.enemyLevels?.length ? ` · Lv ${job.enemyLevels[0]}–${job.enemyLevels[job.enemyLevels.length - 1]}` : ""}`;
      group.jobs.set(label, job);
    });
  });
  syndicateGroups.forEach((group, syndicate) => {
    const jobs = [...group.jobs.keys()];
    if (!jobs.length && !group.nodes.size) return;
    add("Syndicate", `${syndicate} Assignments`, jobs.length ? `${jobs.length} JOB TYPES` : "ACTIVE NODES", [...group.nodes].join(", ") || "Syndicate mission board", jobs.join(" · ") || `${group.nodes.size} syndicate mission nodes`, group.expiries.length ? Math.min(...group.expiries) : null, null, { faction: syndicate, description: jobs.length ? "Current syndicate jobs and level ranges." : "Active syndicate mission nodes from the live feed." });
  });
  remaining(data.dailyDeals).filter(deal => liveExpiry(deal.expiry)).forEach(deal => add("Daily Deals", `Daily Deal · ${deal.item || "Item"}`, `${deal.discount ?? ""}% OFF`, "Market daily rotation", `${deal.salePrice ?? "—"} Platinum · was ${deal.originalPrice ?? "—"} Platinum · ${deal.sold ?? 0}/${deal.total ?? "—"} sold`, liveExpiry(deal.expiry), null, { description: "Time-limited in-game Market discount." }));
  const trader = data.voidTrader;
  if (trader && liveExpiry(trader.expiry)) {
    const active = Date.parse(trader.activation || "") <= now;
    const inventory = remaining(trader.inventory).map(item => item.item).filter(Boolean);
    add("Void Trader", `${trader.character || "Void Trader"} ${active ? "in Relay" : "Visit"}`, active ? "IN RELAY" : "UPCOMING", trader.location, inventory.length ? inventory.slice(0, 5).join(", ") : active ? "No inventory items supplied" : `Visit begins ${new Date(trader.activation).toLocaleString()}`, liveExpiry(trader.expiry), null, { activation: active ? null : Date.parse(trader.activation), description: active ? `${inventory.length} item(s) in current inventory.` : "Next scheduled visit from the live feed." });
  }
  if (data.duviriCycle?.expiry && liveExpiry(data.duviriCycle.expiry)) {
    const choices = remaining(data.duviriCycle.choices).map(choice => `${choice.category}: ${remaining(choice.choices).join(", ")}`).join(" · ");
    add("Duviri", "Duviri Cycle", data.duviriCycle.state || "ACTIVE", "The Duviri Experience", choices || "Current mood", liveExpiry(data.duviriCycle.expiry), null, { mapType: "Duviri", boon: choices, description: "Current Duviri mood and Circuit choices." });
  }
  const vaultTrader = data.vaultTrader;
  if (vaultTrader && liveExpiry(vaultTrader.expiry)) {
    const inventory = remaining(vaultTrader.inventory).map(item => item.item).filter(Boolean);
    const active = Date.parse(vaultTrader.activation || "") <= now;
    add("Prime Resurgence", `${vaultTrader.character || "Varzia"} · Prime Resurgence`, active ? "OFFERINGS ACTIVE" : "ROTATION", vaultTrader.location || "Maroo's Bazaar", inventory.slice(0, 5).join(", ") || "Prime Resurgence offerings", liveExpiry(vaultTrader.expiry), null, { activation: active ? null : Date.parse(vaultTrader.activation), description: inventory.length ? `${inventory.length} current offering(s) in the rotation.` : "Time window and offerings supplied by the current world-state feed." });
  }
  if (data.sentientOutposts?.active && liveExpiry(data.sentientOutposts.expiry)) add("Sentient Outpost", "Murex · Sentient Anomaly", data.sentientOutposts.mission?.type || "ACTIVE", data.sentientOutposts.mission?.node || "Veil Proxima", data.sentientOutposts.mission?.faction || "Sentient Outpost", liveExpiry(data.sentientOutposts.expiry), null, { missionType: data.sentientOutposts.mission?.type, node: data.sentientOutposts.mission?.node, faction: data.sentientOutposts.mission?.faction });
  remaining(data.kuva).filter(mission => liveExpiry(mission.expiry)).forEach(mission => add("Kuva Fortress", "Kuva Fortress Mission", mission.type || mission.missionType, mission.node, mission.enemy || "Kuva mission", liveExpiry(mission.expiry), null, { missionType: mission.type || mission.missionType, node: mission.node, faction: mission.enemy }));
  if (data.simaris?.target) add("Synthesis", `Synthesis Target · ${data.simaris.target}`, data.simaris.isTargetActive ? "ACTIVE" : "NOT ACTIVE", "Cephalon Simaris", data.simaris.isTargetActive ? "Target available for synthesis" : "Target not currently active", null, null, { description: "Target and activity status from the current world-state feed." });
  remaining(data.descendia?.challenges).forEach((challenge, index) => {
    const mode = String(challenge.typeKey || challenge.type || "Challenge").replace(/^DT_?/i, "").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());
    const name = String(challenge.challenge || "Weekly challenge").replace(/^N C_\s*/i, "");
    const auras = remaining(challenge.auras).map(aura => String(aura.name || "").replace(/^Co H\s*/i, "").replace(/\s*Aura$/i, "")).filter(Boolean);
    add("Descendia", `Descendia · ${mode} · ${name}`, auras.length ? auras.join(" · ") : "WEEKLY CHALLENGE", "Tower Challenge", challenge.specs?.map(spec => spec.name?.replace(/^Co H\s*/i, "")).filter(Boolean).join(", ") || `Challenge ${index + 1}`, liveExpiry(data.descendia?.expiry), null, { missionType: mode, mapType: challenge.level?.replace(/\.level$/i, "") || "Descendia", hazards: auras.join(" · "), boon: auras.length ? "Active challenge modifiers" : "Weekly rotation" });
  });
  remaining(data.conclaveChallenges).filter(challenge => liveExpiry(challenge.expiry) && !challenge.rootChallenge).forEach(challenge => add("Conclave", `Conclave · ${challenge.title || "Challenge"}`, challenge.daily ? "DAILY" : "WEEKLY", challenge.mode || "Conclave", challenge.description || "Conclave standing challenge", liveExpiry(challenge.expiry), null, { missionType: challenge.mode, description: `${challenge.amount ?? ""} ${challenge.category || "challenge"}`.trim(), faction: `${challenge.standing ?? 0} Standing` }));
  const news = remaining(data.news).filter(item => {
    const date = Date.parse(item.date || "");
    const expiry = item.expiry ? Date.parse(item.expiry) : null;
    return Number.isFinite(date) && date > now - 14 * DAY && (!expiry || expiry > now) && Boolean(item.message);
  }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 12);
  news.forEach(item => add("News", item.message, item.update ? "UPDATE" : item.primeAccess ? "PRIME ACCESS" : item.stream ? "COMMUNITY BROADCAST" : "VOID SIGNAL", "Official Warframe news", "Official Warframe announcement", liveExpiry(item.expiry), null, { description: item.date ? `Posted ${new Date(item.date).toLocaleDateString()}.` : "Current Warframe announcement.", sourceUrl: item.link }));
  if (data.faceoffBonus && liveExpiry(data.faceoffBonus.expiry)) add("Global Boosts", "Faceoff Bonus", "ACTIVE BONUS", "Faceoff", "Current Faceoff bonus window", liveExpiry(data.faceoffBonus.expiry), null, { description: data.faceoffBonus.next ? `Next window ${new Date(data.faceoffBonus.next).toLocaleString()}.` : "Current bonus window from the live feed." });
  if (data.clanWeeklyInitiative && liveExpiry(data.clanWeeklyInitiative.expiry)) {
    const initiative = data.clanWeeklyInitiative;
    const thresholds = remaining(initiative.rewards ?? initiative.rewwards).map(reward => reward.PointThreshold).filter(Number.isFinite);
    add("Clan Initiative", `Clan Weekly Initiative · Week ${initiative.week ?? "current"}`, "WEEKLY", initiative.bonusRegion || "Origin System", thresholds.length ? `Reward thresholds: ${thresholds.join(" · ")} points` : "Weekly clan initiative", liveExpiry(initiative.expiry), null, { mapType: initiative.bonusRegion, description: "Weekly initiative and bonus region from the live feed." });
  }
  [["Cetus", data.cetusCycle], ["Orb Vallis", data.vallisCycle], ["Cambion Drift", data.cambionCycle], ["Earth", data.earthCycle], ["Zariman", data.zarimanCycle]].forEach(([region, cycle]) => {
    if (cycle?.expiry) add("Open World", `${region} Cycle`, cycle.state || cycle.shortString || "Cycle", region, cycle.state || cycle.shortString || "Open-world cycle", liveExpiry(cycle.expiry), null, { mapType: region, description: "Current open-world environmental cycle" });
  });

  const priority = { Sorties: 0, "Archon Hunts": 1, Archimedea: 2, Arbitrations: 3, Descendia: 4, "Steel Path": 5, Nightwave: 6, "Clan Initiative": 7, Syndicate: 8, Conclave: 9, "Void Trader": 10, "Prime Resurgence": 11, "Daily Deals": 12, Duviri: 13, "Global Boosts": 14, Alerts: 15, Events: 16, Invasions: 17, Fissures: 18, "Open World": 19, News: 20 };
  return rows.sort((a, b) => (priority[a.category] ?? 99) - (priority[b.category] ?? 99) || (a.endsAt || Infinity) - (b.endsAt || Infinity));
}

function updateHudTelemetry() {
  const container = document.getElementById("hudTelemetry");
  if (!container) return;
  if (!SAMPLE.worldState.length) {
    container.innerHTML = `<button class="telemetry-chip" type="button" data-view="World State">STAR CHART <strong>SYNCING</strong></button>`;
    return;
  }
  const fissures = SAMPLE.worldState.filter(e => e.category === "Fissures").length;
  const alerts = SAMPLE.worldState.filter(e => e.category === "Alerts").length;
  const sortie = SAMPLE.worldState.find(e => e.category === "Sorties");
  const trader = SAMPLE.worldState.find(e => e.category === "Void Trader");
  const chips = [
    `<button class="telemetry-chip" type="button" data-view="World State">FISSURES <strong>${fissures}</strong></button>`,
    `<button class="telemetry-chip" type="button" data-view="World State">ALERTS <strong>${alerts}</strong></button>`
  ];
  if (sortie) chips.push(`<button class="telemetry-chip" type="button" data-view="World State">SORTIE <strong>${escapeHtml(sortie.tag || "ACTIVE")}</strong></button>`);
  if (trader) chips.push(`<button class="telemetry-chip" type="button" data-view="World State">BARO <strong>${escapeHtml(trader.tag || "RELAY")}</strong></button>`);
  container.innerHTML = chips.join("");
}

function updateOperatorLabel() {
  const label = document.getElementById("operatorRankLabel");
  if (!label) return;
  const mr = String(state.progress?.masteryRank || "").trim();
  label.textContent = mr ? `MASTERY RANK ${mr}` : "RELAY LINKED";
}

let relayHealthCache = null;

function renderRelayHealth() {
  const workerEl = document.getElementById("relayWorkerState");
  const gatewayEl = document.getElementById("relayGatewayState");
  const marketEl = document.getElementById("relayMarketState");
  if (!workerEl || !gatewayEl || !marketEl) return;
  if (!relayHealthCache) {
    workerEl.textContent = "LOCAL PREVIEW";
    workerEl.className = "warn";
    gatewayEl.textContent = "UNAVAILABLE";
    gatewayEl.className = "";
    marketEl.textContent = "UNAVAILABLE";
    marketEl.className = "";
    return;
  }
  workerEl.textContent = relayHealthCache.status === "ok" ? "ONLINE" : "DEGRADED";
  workerEl.className = relayHealthCache.status === "ok" ? "online" : "warn";
  const gwOnline = Boolean(relayHealthCache.gateway?.connected);
  gatewayEl.textContent = gwOnline ? "CONNECTED" : "STANDBY";
  gatewayEl.className = gwOnline ? "online" : "warn";
  const mfOnline = Boolean(relayHealthCache.marketFeed?.connected);
  const cached = Number(relayHealthCache.marketFeed?.cachedOrders || 0);
  marketEl.textContent = mfOnline ? `LIVE (${cached} ORDERS)` : cached > 0 ? `CACHED (${cached})` : "FALLBACK";
  marketEl.className = mfOnline ? "online" : "warn";
}

async function refreshRelayHealth() {
  try {
    const data = await getJson("/health");
    relayHealthCache = data;
  } catch {
    relayHealthCache = null;
  }
  renderRelayHealth();
}

function updateOverviewWorldState() {
  updateHudTelemetry();
  const list = document.querySelector(".world-panel .event-list");
  const note = document.querySelector(".world-panel .panel-footnote");
  if (!list || !note) return;

  const preferred = ["Sorties", "Archon Hunts", "Archimedea", "Descendia", "Arbitrations", "Steel Path", "Nightwave", "Clan Initiative", "Syndicate", "Conclave", "Void Trader", "Prime Resurgence", "Daily Deals", "Duviri", "Global Boosts", "Open World", "Alerts", "Events", "Invasions", "Fissures", "News"];
  const rows = preferred.map(category => SAMPLE.worldState.find(event => event.category === category)).filter(Boolean).slice(0, 6);
  list.innerHTML = rows.length ? rows.map(event => `<div class="event-row"><div class="event-symbol ${event.category.toLowerCase().replaceAll(" ", "-")}">${categoryIcon(event.category, "event-icon")}</div><div class="event-info"><strong>${escapeHtml(event.label)} <span class="tag">${escapeHtml(event.tag)}</span></strong><small>${escapeHtml(event.location)} · ${escapeHtml(event.reward)}</small></div><div class="event-timer">${event.endsAt ? `<strong data-ends="${event.endsAt}">${formatRemaining(event.endsAt - Date.now())}</strong><small>REMAINING</small>` : event.progress != null ? `<strong>${event.progress}%</strong><small>PROGRESS</small>` : `<strong>ACTIVE</strong><small>STATUS</small>`}</div></div>`).join("") : `<div class="state-box"><strong>${worldStateLive ? "No active world events" : "Connecting to live world state"}</strong><span>${worldStateLive ? "The current feed has no active events." : "Waiting for the Warframe Status API."}</span></div>`;
  note.innerHTML = `<span class="pulse-dot"></span> ${worldStateNote()}`;
  const count = document.getElementById("worldEventCount");
  if (count) count.textContent = String(SAMPLE.worldState.length).padStart(2, "0");
  const watchCount = document.getElementById("watchlistCount");
  if (watchCount) watchCount.textContent = String(state.watchlist.length).padStart(2, "0");
  renderRelayHealth();
}

async function refreshWorldState() {
  if (worldStateRefreshing) return;
  worldStateRefreshing = true;
  try {
    const response = await fetch("/api/worldstate", { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!response.ok) throw new Error(`World-state request failed (${response.status})`);
    const data = await response.json();
    SAMPLE.worldState = liveWorldState(data);
    worldStateFetchedAt = Date.parse(data.timestamp) || Date.now();
    worldStateLive = true;
    worldStateStale = false;
    updateOverviewWorldState();
    if (currentView === "World State") refreshResults();
  } catch {
    worldStateStale = worldStateLive || SAMPLE.worldState.length > 0;
    worldStateLive = worldStateStale;
    updateOverviewWorldState();
    if (currentView === "World State") refreshResults();
  } finally {
    worldStateRefreshing = false;
  }
}

function refreshResults() {
  const module = modules[currentView];
  const target = content ? content.querySelector("[data-results]") : null;
  if (module && module.results && target) target.innerHTML = module.results(filters[currentView]);
  if (currentView === "World State" && content) content.querySelector(".module-panel .panel-footnote")?.replaceChildren(Object.assign(document.createElement("span"), { className: "pulse-dot" }), document.createTextNode(` ${worldStateNote()}`));
  updateTimers();
}

function openSubwindow() {
  const sw = document.getElementById("subwindow");
  if (!sw) return;
  sw.classList.add("open");
  sw.setAttribute("aria-hidden", "false");
}
function setAvatarActive(active) {
  const img = document.getElementById('cephalonAvatar');
  if (!img) return;
  const next = active ? 'assets/cephalon-veyl_clicked.png' : 'assets/Cephalon_Veyl.png';
  if (img.getAttribute('src') !== next) img.setAttribute('src', next);
}

function closeSubwindow() {
  const sw = document.getElementById("subwindow");
  if (!sw) return;
  sw.classList.remove("open");
  sw.setAttribute("aria-hidden", "true");
  document.querySelectorAll(".radial-icon[data-view], .nav-item[data-view], .veyl-nav-node[data-view]").forEach(item => item.classList.remove("active"));
  currentView = "Overview";
  setAvatarActive(false);
  const bc = document.getElementById("breadcrumbCurrent");
  if (bc) bc.textContent = "OVERVIEW";
}

function setView(view, sourceEl) {
  if (!(view in viewCopy)) view = "Overview";
  currentView = view;
  setAvatarActive(view !== "Overview");
  if (state.prefs.rememberView) {
    state.lastView = view;
    saveState();
  }
  document.body.classList.toggle("interactive-view", view !== "Overview");
  document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.view === view));
  document.querySelectorAll(".veyl-nav-node[data-view], .radial-icon[data-view]").forEach(item => item.classList.toggle("active", item.dataset.view === view));
  const bc = document.getElementById("breadcrumbCurrent");
  if (bc) bc.textContent = view.toUpperCase();
  const eyebrow = document.getElementById("subwindowEyebrow");
  if (eyebrow) {
    const navButton = sourceEl || Array.from(document.querySelectorAll(".radial-icon[data-view], .veyl-nav-node[data-view], .nav-item[data-view]"))
      .find(item => item.dataset.view === view);
    eyebrow.textContent = navButton?.dataset.name || navButton?.getAttribute("aria-label") || view;
  }

  const title = document.getElementById("subwindowTitle");
  const sub = document.getElementById("subwindowSub");
  const copy = viewCopy[view] || viewCopy["Overview"];

  if (view === "Overview") {
    if (title) title.textContent = "System Overview";
    if (sub) sub.textContent = "Live origin system summary.";
    if (content) {
      content.innerHTML = `
        <div class="module-grid">
          <section class="panel module-panel">
            <div class="eyebrow">LIVE STATUS</div>
            <h3 class="panel-title">Origin System overview</h3>
            <p class="muted-note">Active events, watchlist, and relay status at a glance.</p>
            <div class="overview-stats">
              <div class="overview-stat"><span>ACTIVE EVENTS</span><strong id="worldEventCount">${String(SAMPLE.worldState.length).padStart(2,"0")}</strong></div>
              <div class="overview-stat"><span>WATCHLIST</span><strong id="watchlistCount">${String(state.watchlist.length).padStart(2,"0")}</strong></div>
              <div class="overview-stat"><span>RELAY</span><strong id="relayWorkerStatus">CHECKING</strong></div>
              <div class="overview-stat"><span>GATEWAY</span><strong id="relayGatewayStatus">CHECKING</strong></div>
              <div class="overview-stat"><span>MARKET FEED</span><strong id="relayMarketStatus">CHECKING</strong></div>
            </div>
          </section>
          <section class="panel module-panel world-panel">
            <div class="eyebrow">WORLD STATE</div>
            <h3 class="panel-title">Current signals</h3>
            <div class="event-list"></div>
            <div class="panel-footnote"><span class="pulse-dot"></span> ${worldStateNote()}</div>
          </section>
        </div>`;
    }
    openSubwindow();
    updateClock();
    updateOverviewWorldState();
    refreshRelayHealth();
    updateTimers();
    return;
  }

  if (title) title.textContent = view;
  if (sub) sub.textContent = (copy && copy[1] ? copy[1].replace(/<[^>]+>/g,"") : "");

  filters[view] = filters[view] || { ...modules[view].defaults };
  if (content) content.innerHTML = moduleShell(view);
  openSubwindow();
  refreshResults();
  loadViewData(view);
  updateClock();
  updateTimers();
}

function toggleWatch(name) {
  const index = state.watchlist.indexOf(name);
  if (index >= 0) state.watchlist.splice(index, 1);
  else state.watchlist.push(name);
  persist();
  refreshResults();
  showToast(index >= 0 ? `${name} removed from watchlist.` : `${name} added to watchlist.`);
}

function resetState() {
  if (!window.confirm("Reset Cephalon Veyl preferences and watchlist on this device?")) return;
  state = clone(defaults);
  persist();
  updateOperatorLabel();
  setView(currentView);
  showToast("Preferences reset to defaults.");
}

function onControl(event) {
  const el = event.target;
  if (el.matches && (el.matches("[data-warframe-guild]") || el.matches('[data-action="warframe-guild-select"]')) && event.type === "change") {
    fetchWarframeLinkState(el.value).then(() => { if (currentView === "Progress Tracker" || currentView === "Settings") setView(currentView); });
    return;
  }
  if (el.dataset.progressField && event.type === "change") {
    state.progress[el.dataset.progressField] = el.value;
    persist();
    updateOperatorLabel();
    showToast("Local progress saved on this device.");
    return;
  }
  if (el.dataset.filter) {
    filters[currentView][el.dataset.filter] = el.value;
    if (currentView === "Relic Tracker") relicVisibleLimit = RELIC_PAGE_SIZE;
    if (currentView === "Drop Finder" && el.dataset.filter === "q") {
      clearTimeout(dropSearchTimer);
      const value = el.value;
      dropSearchTimer = setTimeout(() => loadDrops(value), 350);
    }
    refreshResults();
    return;
  }
  if (el.dataset.pref && event.type === "change") {
    const [group, key] = el.dataset.pref.split(".");
    state[group][key] = el.type === "checkbox" ? el.checked : el.value;
    persist();
    showToast("Preference saved.");
  }
}

function onAction(event) {
  const el = event.target.closest("[data-action]");
  if (!el) return;
  const { action, id, key, value } = el.dataset;
  if (action === "set") {
    filters[currentView][key] = value;
    content.querySelectorAll(`[data-action="set"][data-key="${key}"]`).forEach(button => {
      const on = button.dataset.value === value;
      button.classList.toggle("active", on);
      button.setAttribute("aria-pressed", on);
    });
    refreshResults();
  } else if (action === "sync-generate-token") {
    const gid = warframeLinkState.guildId;
    if (!gid) { showToast("Select a server first."); return; }
    showToast("Generating sync token...");
    fetch("/api/companion/token", { method:"POST", credentials:"include", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ guildId: gid, platform: warframeLinkState.data?.linked?.platform || "pc" }) })
      .then(r => r.json().then(d => ({ ok:r.ok, d })))
      .then(({ok,d}) => {
        if (!ok || !d.ok) throw new Error(d?.error || d?.message || "Token creation failed");
        window.__veylSyncToken = d.token;
        window.__veylSyncTokenExpires = d.expiresAt;
        showToast("Sync token generated.");
        setView(currentView);
      }).catch(e => showToast(String(e?.message||e)));
  } else if (action === "sync-queue-refresh") {
    const gid = warframeLinkState.guildId;
    if (!gid) { showToast("Select a server first."); return; }
    fetch("/api/me/sync", { method:"POST", credentials:"include", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ guildId: gid }) })
      .then(r => r.json().then(d => ({ ok:r.ok, d })))
      .then(({ok,d}) => { if(!ok||!d.ok) throw new Error(d?.error||d?.message||"Refresh failed"); showToast(d.message || (d.queued ? "Sync queued." : "Sync already pending.")); })
      .catch(e => showToast(String(e?.message||e)));
  } else if (action === "sync-refresh-status") {
    fetchWarframeLinkState(warframeLinkState.guildId).then(() => setView(currentView));
  } else if (action === "sync-unlink") {
    const gid = warframeLinkState.guildId;
    if (!gid) { showToast("Select a server first."); return; }
    if (!confirm("Unlink your Warframe account from this server?")) return;
    fetch("/api/me/warframe/unlink", { method:"POST", credentials:"include", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ guildId: gid }) })
      .then(r => r.json().then(d => ({ ok:r.ok, d })))
      .then(({ok,d}) => { if(!ok) throw new Error(d?.error||d?.message||"Unlink failed"); showToast("Account unlinked."); fetchWarframeLinkState(gid).then(()=>setView(currentView)); })
      .catch(e => showToast(String(e?.message||e)));
  } else if (action === "watch") {
    toggleWatch(id);
  } else if (action === "copy-riven-seller") {
    const name = id || "";
    if (!name) return;
    navigator.clipboard?.writeText(name).then(() => showToast(`Copied seller: ${name}`)).catch(() => {
      const ta=document.createElement('textarea'); ta.value=name; ta.style.position='fixed'; ta.style.opacity='0'; document.body.appendChild(ta); ta.select(); try{document.execCommand('copy'); showToast(`Copied seller: ${name}`);}catch{} document.body.removeChild(ta);
    });
  } else if (action === "market-price") {
    if (marketQuoteLoading.has(id)) return;
    marketQuoteLoading.add(id);
    marketQuoteError.delete(id);
    refreshResults();
    (async () => {
      try {
        let quote = null;
        for (let attempt = 0; attempt < 8; attempt += 1) {
          const { status, body } = await getJsonStatus(`/api/market/top?slug=${encodeURIComponent(id)}`);
          if (status === 200 && body) {
            quote = body;
            break;
          }
          if (status !== 202) throw new Error(`Quote returned ${status}`);
          await pause(Number(body?.retryAfterMs) || 2_500);
        }
        if (!quote) throw new Error("Quote relay timed out");
        marketQuotes.set(id, quote);
      } catch {
        marketQuoteError.add(id);
        showToast("Cephalon Veyl live orders are not connected yet. Open the item on Warframe.market for current listings.");
      } finally {
        marketQuoteLoading.delete(id);
        refreshResults();
      }
    })();
  } else if (action === "relic-more") {
    relicVisibleLimit += RELIC_PAGE_SIZE;
    refreshResults();
  } else if (action === "refresh-warframe-link") {
    fetchWarframeLinkState(warframeLinkState.guildId).then(() => setView(currentView));
    setView(currentView);
  } else if (action === "use-warframe-guild-id") {
    const input = content.querySelector("[data-warframe-guild-id]");
    const gid = String(input?.value || "").trim();
    if (!gid) return showToast("Paste a Discord server ID first.");
    fetchWarframeLinkState(gid).then(() => setView(currentView));
    setView(currentView);
  } else if (action === "add-progress-goal") {
    const nameInput = content.querySelector("[data-goal-name]");
    const name = nameInput?.value.trim();
    if (!name) return showToast("Enter an item or milestone first.");
    state.progress.goals.push({ id: crypto.randomUUID(), name, category: content.querySelector("[data-goal-category]")?.value || "Other", mastered: false });
    persist();
    setView("Progress Tracker");
    showToast(`${name} added to your local progress log.`);
  } else if (action === "toggle-progress-goal") {
    const goal = state.progress.goals.find(item => item.id === id);
    if (goal) goal.mastered = !goal.mastered;
    persist();
    setView("Progress Tracker");
  } else if (action === "remove-progress-goal") {
    state.progress.goals = state.progress.goals.filter(item => item.id !== id);
    persist();
    setView("Progress Tracker");
    showToast("Goal removed from your local progress log.");
  } else if (action === "reset") {
    resetState();
  }
}

function updateClock() {
  const now = new Date();
  const time = now.toLocaleTimeString([], { hour12: false });
  const dateText = now.toLocaleDateString([], { day: "2-digit", month: "short", year: "numeric" }).toUpperCase();
  document.querySelectorAll("#clock,[data-clock]").forEach(el => { el.textContent = time; });
  const localTime = document.getElementById("localTime");
  if (localTime) localTime.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  document.querySelectorAll("#dateLabel,[data-date-label]").forEach(el => { el.textContent = dateText; });
}

function updateTimers() {
  document.querySelectorAll("[data-ends]").forEach(el => {
    el.textContent = formatRemaining(Number(el.dataset.ends) - Date.now());
  });
}

if (content) {
  content.addEventListener("input", onControl);
  content.addEventListener("change", onControl);
  content.addEventListener("click", onAction);
}

updateOverviewWorldState();
refreshWorldState();
refreshRelayHealth();
setInterval(refreshWorldState, 30 * 1000);
setInterval(() => {
  if (currentView !== "Market") return;
  loadRecentMarketListings().then(() => {
    if (currentView === "Market") refreshResults();
  });
}, 15 * 1000);

document.addEventListener("error", event => {
  const img = event.target;
  if (img && img.tagName === "IMG" && !img.dataset.fallbackApplied) {
    img.dataset.fallbackApplied = "1";
    img.src = "assets/warframe/prime/icon-prime.png";
  }
}, true);

document.addEventListener("click", event => {
  const closeBtn = event.target.closest("#subwindowClose");
  if (closeBtn) {
    closeSubwindow();
    return;
  }

  const navigation = event.target.closest("[data-view]");
  if (navigation) {
    event.preventDefault();
    setView(navigation.dataset.view, navigation);
    return;
  }

  const sw = document.getElementById("subwindow");
  if (sw && sw.classList.contains("open") && !event.target.closest(".subwindow-chrome")) {
    closeSubwindow();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeSubwindow();
});

const themeToggleBtn = document.getElementById("themeToggle");
if (themeToggleBtn) {
  themeToggleBtn.addEventListener("click", () => {
    state.prefs.theme = state.prefs.theme === "dark" ? "light" : "dark";
    persist();
    showToast(state.prefs.theme === "dark" ? "Dark theme engaged." : "Light theme engaged.");
  });
}

const sidebar = document.getElementById("sidebar");
const menuToggle = document.getElementById("menuToggle");
if (menuToggle && sidebar) {
  menuToggle.addEventListener("click", () => {
    const open = sidebar.classList.toggle("open");
    menuToggle.setAttribute("aria-expanded", String(open));
    menuToggle.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
  });
  document.addEventListener("click", event => {
    if (sidebar.classList.contains("open") && !sidebar.contains(event.target) && event.target.id !== "menuToggle") {
      sidebar.classList.remove("open");
    }
  });
}

function spawnRadialSparks(originEl) {
  const host = originEl.closest(".radial-icon") || originEl;
  const rect = host.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const count = 18;
  for (let i = 0; i < count; i++) {
    const spark = document.createElement("span");
    spark.className = "spark";
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
    const dist = 38 + Math.random() * 46;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    const len = 10 + Math.random() * 18;
    const rot = (angle * 180) / Math.PI;
    spark.style.left = cx + "px";
    spark.style.top = cy + "px";
    spark.style.setProperty("--sx", "0px");
    spark.style.setProperty("--sy", "0px");
    spark.style.setProperty("--ex", dx + "px");
    spark.style.setProperty("--ey", dy + "px");
    spark.style.setProperty("--rot", rot + "deg");
    spark.style.setProperty("--len", len + "px");
    spark.style.animationDelay = (Math.random() * 0.05) + "s";
    document.body.appendChild(spark);
    spark.addEventListener("animationend", () => spark.remove(), { once: true });
  }
  const flash = document.createElement("span");
  flash.className = "spark-flash";
  flash.style.left = cx + "px";
  flash.style.top = cy + "px";
  document.body.appendChild(flash);
  flash.addEventListener("animationend", () => flash.remove(), { once: true });
}

document.addEventListener("click", (event) => {
  const node = event.target.closest(".radial-icon");
  if (node) spawnRadialSparks(node);
}, { capture: true });

// Radial icon placement and spin are handled purely by CSS Grid (.radial-stage / .radial-menu).

function initVeylReactive() {
  const stage = document.getElementById('veylInterface') || document.querySelector('[data-veyl-reactive]');
  const eyeSvg = document.getElementById('orokinEyeSvg');
  const outerFrameGroup = document.getElementById('outerFrameGroup');
  const irisGroup = document.getElementById('irisGroup');
  const pupilGroup = document.getElementById('pupilGroup');
  const pupilHalo = document.getElementById('pupilHalo');
  const pupilCore = document.getElementById('pupilCore');
  const irisFibers = document.getElementById('irisFibers');
  const blinkTop = document.getElementById('blinkTop');
  const blinkBottom = document.getElementById('blinkBottom');

  if (!stage || !eyeSvg || !outerFrameGroup || !irisGroup || !pupilGroup || !pupilHalo || !pupilCore) return;

  if (irisFibers && !irisFibers.dataset.ready) {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const fiberCount = 48;
    for (let i = 0; i < fiberCount; i++) {
      const angle = (i / fiberCount) * Math.PI * 2;
      const innerR = i % 2 === 0 ? 34 : 42;
      const outerR = i % 4 === 0 ? 84 : 68;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', (350 + Math.cos(angle) * innerR).toFixed(1));
      line.setAttribute('y1', (280 + Math.sin(angle) * innerR).toFixed(1));
      line.setAttribute('x2', (350 + Math.cos(angle) * outerR).toFixed(1));
      line.setAttribute('y2', (280 + Math.sin(angle) * outerR).toFixed(1));
      line.setAttribute('stroke-width', i % 4 === 0 ? '1.1' : '0.6');
      irisFibers.appendChild(line);
    }
    irisFibers.dataset.ready = '1';
  }

  let targetX = 0;
  let targetY = 0;
  let currentX = 0;
  let currentY = 0;

  const FIXED_DILATION = 1.0;

  let isBlinking = false;
  const reduceMotion = !!(typeof state !== 'undefined' && state?.prefs?.reduceMotion) ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let autoBlinkEnabled = !reduceMotion;
  let blinkInterval = null;

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function updateTargetFromPoint(clientX, clientY) {
    const rect = stage.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    const dx = clientX - cx;
    const dy = clientY - cy;

    const maxDistX = Math.max(rect.width * 0.65, window.innerWidth * 0.35);
    const maxDistY = Math.max(rect.height * 0.65, window.innerHeight * 0.35);

    targetX = Math.max(-1, Math.min(1, dx / maxDistX));
    targetY = Math.max(-1, Math.min(1, dy / maxDistY));
  }

  let gazeLockedByNode = false;

  function handlePointerMove(e) {
    if (gazeLockedByNode) return;
    updateTargetFromPoint(e.clientX, e.clientY);
  }

  function handleTouchMove(e) {
    if (gazeLockedByNode) return;
    if (e.touches && e.touches.length > 0) {
      updateTargetFromPoint(e.touches[0].clientX, e.touches[0].clientY);
    }
  }

  function resetTarget() {
    if (gazeLockedByNode) return;
    targetX = 0;
    targetY = 0;
  }

  stage.querySelectorAll('.veyl-nav-node[data-gx]').forEach((node) => {
    const lock = () => {
      gazeLockedByNode = true;
      targetX = parseFloat(node.dataset.gx || '0');
      targetY = parseFloat(node.dataset.gy || '0');
    };
    const unlock = () => { gazeLockedByNode = false; };
    node.addEventListener('mouseenter', lock);
    node.addEventListener('mouseleave', unlock);
    node.addEventListener('focus', lock);
    node.addEventListener('blur', unlock);
  });

  function triggerBlink() {
    if (isBlinking || !blinkTop || !blinkBottom) return;
    isBlinking = true;
    blinkTop.style.transform = 'translateY(0%)';
    blinkBottom.style.transform = 'translateY(0%)';

    setTimeout(() => {
      blinkTop.style.transform = 'translateY(-100%)';
      blinkBottom.style.transform = 'translateY(100%)';
      setTimeout(() => {
        isBlinking = false;
      }, 180);
    }, 125);
  }

  function startAutoBlink() {
    clearInterval(blinkInterval);
    if (!autoBlinkEnabled) return;
    blinkInterval = setInterval(() => {
      if (autoBlinkEnabled && !document.hidden) {
        triggerBlink();
      }
    }, 5000);
  }

  stage.addEventListener('pointermove', handlePointerMove, { passive: true });
  stage.addEventListener('pointerleave', resetTarget, { passive: true });
  stage.addEventListener('touchmove', handleTouchMove, { passive: true });

  let raf = null;
  function animate() {
    if (!stage.isConnected) {
      if (raf) cancelAnimationFrame(raf);
      clearInterval(blinkInterval);
      return;
    }

    currentX = lerp(currentX, targetX, 0.085);
    currentY = lerp(currentY, targetY, 0.085);

    const irisX = currentX * 42;
    const irisY = currentY * 20;

    const pupilX = currentX * 62;
    const pupilY = currentY * 26;

    const frameX = currentX * 8;
    const frameY = currentY * 5;
    const frameTilt = currentX * 1.4;

    irisGroup.setAttribute('transform', `translate(${irisX.toFixed(2)}, ${irisY.toFixed(2)})`);
    pupilGroup.setAttribute('transform', `translate(${pupilX.toFixed(2)}, ${pupilY.toFixed(2)})`);

    const scaleTransform = `translate(350, 280) scale(${FIXED_DILATION.toFixed(3)}, 1) translate(-350, -280)`;
    pupilHalo.setAttribute('transform', scaleTransform);
    pupilCore.setAttribute('transform', scaleTransform);

    outerFrameGroup.setAttribute(
      'transform',
      `translate(${frameX.toFixed(2)}, ${frameY.toFixed(2)}) rotate(${frameTilt.toFixed(2)}, 350, 280)`
    );

    raf = requestAnimationFrame(animate);
  }

  animate();
  startAutoBlink();
}

applyPrefs();
updateOperatorLabel();
closeSubwindow();
updateClock();
refreshWorldState();
refreshRelayHealth();
if (typeof initVeylReactive === "function") initVeylReactive();
setInterval(() => {
  updateClock();
  updateTimers();
}, 1000);


// Auto-open Progress Tracker when returning from dashboard sign-in
try {
  const p = new URLSearchParams(location.search);
  if ((p.get('open') || '').toLowerCase() === 'progress') {
    setTimeout(() => { try { setView('Progress Tracker'); } catch {} }, 0);
  }
} catch {}

/* Cephalon Veyl eye tracking (integrated from eyeball_test.html) */
(() => {
  const EYE_CONFIG = {
    box: { x: 0.407, y: 0.354, w: 0.19, h: 0.132 },
    almond: { rxFactor: 0.478, ryFactor: 0.465, curve: 1.084 },
    warp: { maxDxFactor: 0.181, maxDyFactor: 0.18, falloffPower: 1.25, bulge: 0.137 },
    smoothing: 0.16,
    quantization: 160
  };

  const img = document.getElementById('cephalonAvatar');
  const canvas = document.getElementById('cephalonEye');
  if (!img || !canvas) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const srcCanvas = document.createElement('canvas');
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  const workCanvas = document.createElement('canvas');
  const workCtx = workCanvas.getContext('2d');
  if (!srcCtx || !workCtx) return;

  let ready = false;
  let srcImageData = null;
  let target = { x: 0, y: 0 };
  let current = { x: 0, y: 0 };
  let lastQuant = { x: 999, y: 999 };

  function traceAlmondPath(c, cx, cy, rx, ry) {
    c.beginPath();
    c.moveTo(cx - rx, cy);
    c.quadraticCurveTo(cx, cy - ry * EYE_CONFIG.almond.curve, cx + rx, cy);
    c.quadraticCurveTo(cx, cy + ry * EYE_CONFIG.almond.curve, cx - rx, cy);
    c.closePath();
  }

  function prepareSource() {
    if (!img.complete || !img.naturalWidth || !img.naturalHeight) return;
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    canvas.width = w;
    canvas.height = h;

    const sx = Math.round(w * EYE_CONFIG.box.x);
    const sy = Math.round(h * EYE_CONFIG.box.y);
    const sw = Math.max(2, Math.round(w * EYE_CONFIG.box.w));
    const sh = Math.max(2, Math.round(h * EYE_CONFIG.box.h));

    srcCanvas.width = sw;
    srcCanvas.height = sh;
    workCanvas.width = sw;
    workCanvas.height = sh;

    srcCtx.clearRect(0, 0, sw, sh);
    srcCtx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    try {
      srcImageData = srcCtx.getImageData(0, 0, sw, sh);
      ready = true;
      lastQuant = { x: 999, y: 999 };
    } catch (err) {
      ready = false;
    }
  }

  function renderWarpedEye(gx, gy) {
    if (!ready || !srcImageData) return;
    const sw = srcCanvas.width;
    const sh = srcCanvas.height;
    const src = srcImageData.data;
    const outData = workCtx.createImageData(sw, sh);
    const dst = outData.data;

    const cx = sw * 0.5;
    const cy = sh * 0.5;
    const rx = sw * 0.48;
    const ry = sh * 0.46;
    const maxDx = sw * EYE_CONFIG.warp.maxDxFactor;
    const maxDy = sh * EYE_CONFIG.warp.maxDyFactor;

    for (let y = 0; y < sh; y++) {
      const ny = (y - cy) / ry;
      const ny2 = ny * ny;
      for (let x = 0; x < sw; x++) {
        const nx = (x - cx) / rx;
        const r2 = nx * nx + ny2;
        let sampleX = x;
        let sampleY = y;
        if (r2 < 1.0) {
          const falloff = Math.pow(1 - r2, EYE_CONFIG.warp.falloffPower);
          const bulge = 1 - EYE_CONFIG.warp.bulge * falloff;
          sampleX = cx + (x - cx) * bulge - gx * maxDx * falloff;
          sampleY = cy + (y - cy) * bulge - gy * maxDy * falloff;
        }
        const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sampleX)));
        const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sampleY)));
        const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
        const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
        const fx = sampleX - x0;
        const fy = sampleY - y0;
        const i00 = (y0 * sw + x0) * 4;
        const i10 = (y0 * sw + x1) * 4;
        const i01 = (y1 * sw + x0) * 4;
        const i11 = (y1 * sw + x1) * 4;
        const di = (y * sw + x) * 4;
        for (let c = 0; c < 4; c++) {
          const top = src[i00 + c] + (src[i10 + c] - src[i00 + c]) * fx;
          const bot = src[i01 + c] + (src[i11 + c] - src[i01 + c]) * fx;
          dst[di + c] = top + (bot - top) * fy;
        }
      }
    }

    workCtx.putImageData(outData, 0, 0);
    workCtx.save();
    workCtx.globalCompositeOperation = 'destination-in';
    const feather = workCtx.createRadialGradient(cx, cy, Math.min(sw, sh) * 0.12, cx, cy, Math.max(sw, sh) * 0.50);
    feather.addColorStop(0, 'rgba(0,0,0,1)');
    feather.addColorStop(0.75, 'rgba(0,0,0,0.85)');
    feather.addColorStop(1, 'rgba(0,0,0,0)');
    workCtx.fillStyle = feather;
    workCtx.fillRect(0, 0, sw, sh);
    workCtx.restore();

    const w = canvas.width;
    const h = canvas.height;
    const dx = Math.round(w * EYE_CONFIG.box.x);
    const dy = Math.round(h * EYE_CONFIG.box.y);

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    traceAlmondPath(ctx, dx + sw * 0.5, dy + sh * 0.5, sw * EYE_CONFIG.almond.rxFactor, sh * EYE_CONFIG.almond.ryFactor);
    ctx.clip();
    const socketFill = ctx.createRadialGradient(dx + sw * 0.5, dy + sh * 0.5, 2, dx + sw * 0.5, dy + sh * 0.5, sw * 0.48);
    socketFill.addColorStop(0, '#3a0505');
    socketFill.addColorStop(0.7, '#220303');
    socketFill.addColorStop(1, 'rgba(20, 2, 2, 0)');
    ctx.fillStyle = socketFill;
    ctx.fillRect(dx, dy, sw, sh);
    ctx.drawImage(workCanvas, dx, dy);
    ctx.restore();
  }

  function updatePointer(clientX, clientY) {
    const r = img.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const cx = r.left + r.width * (EYE_CONFIG.box.x + EYE_CONFIG.box.w / 2);
    const cy = r.top + r.height * (EYE_CONFIG.box.y + EYE_CONFIG.box.h / 2);
    const nx = (clientX - cx) / (r.width * 0.25);
    const ny = (clientY - cy) / (r.height * 0.20);
    const mag = Math.hypot(nx, ny);
    const scale = mag > 1 ? 1 / mag : 1;
    target.x = nx * scale;
    target.y = ny * scale;
  }

  window.addEventListener('pointermove', (e) => updatePointer(e.clientX, e.clientY), { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 0) updatePointer(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  document.addEventListener('mouseleave', () => { target.x = 0; target.y = 0; });

  function tick() {
    current.x += (target.x - current.x) * EYE_CONFIG.smoothing;
    current.y += (target.y - current.y) * EYE_CONFIG.smoothing;
    if (ready) {
      const qx = Math.round(current.x * EYE_CONFIG.quantization);
      const qy = Math.round(current.y * EYE_CONFIG.quantization);
      if (qx !== lastQuant.x || qy !== lastQuant.y) {
        lastQuant = { x: qx, y: qy };
        renderWarpedEye(current.x, current.y);
      }
    }
    requestAnimationFrame(tick);
  }

  img.addEventListener('load', prepareSource);
  if (img.complete) prepareSource();
  tick();
})();
