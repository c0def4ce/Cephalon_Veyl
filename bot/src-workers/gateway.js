import { handleMemberJoin, handleReaction } from "./roles.js";
import { logMessageDelete, logMessageEdit, logMemberJoin, logMemberLeave, logBan } from "./logging.js";
import { handleAutomod } from "./automod.js";
import { discord } from "./discord.js";
import { getGuildSettings } from "./storage.js";

const GATEWAY_URL = "https://gateway.discord.gg/?v=10&encoding=json";
const NON_PRIVILEGED_INTENTS = (1 << 0) | (1 << 2) | (1 << 9) | (1 << 10);
const GUILD_MEMBERS_INTENT = 1 << 1;
const MESSAGE_CONTENT_INTENT = 1 << 15;
const FULL_INTENTS = NON_PRIVILEGED_INTENTS | GUILD_MEMBERS_INTENT | MESSAGE_CONTENT_INTENT;
const APP_GUILD_MEMBERS = (1 << 14) | (1 << 15);
const APP_MESSAGE_CONTENT = (1 << 18) | (1 << 19);
const INTENT_CACHE_MS = 5 * 60 * 1000;
const BASE_INTENTS = NON_PRIVILEGED_INTENTS;
const RECONNECT_MS = 2000;
const ALARM_MS = 60_000;
const MESSAGE_CACHE_LIMIT = 2000;
const GUILD_CACHE_LIMIT = 200;
const GUILD_CACHE_MS = 10 * 60 * 1000;
const SETTINGS_CACHE_MS = 30 * 1000;
const AUTOMOD_DELETE_LIMIT = 500;
const MARKET_ORDER_LIMIT = 500;
const MARKET_RECENT_API = "https://api.warframe.market/v2/orders/recent";
const MARKET_SOCKET_URL = "https://ws.warframe.market/socket";
const MARKET_SUBSCRIBE_ROUTE = "@wfm|cmd/subscribe/newOrders";
const MARKET_NEW_ORDER_ROUTE = "@wfm|event/subscriptions/newOrder";
const MARKET_USER_AGENT = "CephalonVeyl-Companion/0.4 (+https://ordis-bot.c0def4ce.workers.dev/)";
const MARKET_RECONNECT_MS = 2_000;
const MARKET_MAX_RECONNECT_MS = 60_000;
const MARKET_CONNECT_TIMEOUT_MS = 15_000;
const MARKET_FLUSH_MS = 5_000;
const MARKET_HEARTBEAT_MS = 30_000;
const MARKET_TOP_QUEUE_LIMIT = 25;
const MARKET_TOP_QUEUE_MAX_AGE_MS = 10 * 60_000;
const MARKET_TOP_FRESH_MS = 60_000;
const MARKET_TOP_KEY_PREFIX = "market:top:";
const MARKET_TOP_QUEUE_KEY = "market:top:queue";
const BOT_ACTIVITY = {
  name: "Monitoring the Origin System",
  type: 2,
  state: "Please disregard the screaming. Everything is fine."
};

export function normalizeMarketOrder(order) {
  if (!order || typeof order.id !== "string" || !["buy", "sell"].includes(order.type)) return null;
  const platinum = Number(order.platinum);
  if (!Number.isFinite(platinum) || platinum <= 0) return null;
  if (!Number.isFinite(new Date(order.createdAt).getTime()) || order.visible === false) return null;
  return {
    id: order.id,
    type: order.type,
    platinum,
    quantity: Math.max(1, Number(order.quantity) || 1),
    perTrade: order.perTrade ?? null,
    rank: order.rank ?? null,
    visible: true,
    createdAt: order.createdAt,
    itemId: typeof order.itemId === "string" ? order.itemId : null,
    user: {
      ingameName: String(order.user?.ingameName || "Unknown").slice(0, 64),
      status: String(order.user?.status || "unknown").slice(0, 24),
      platform: String(order.user?.platform || "pc").slice(0, 16)
    }
  };
}

function marketTopSlug(value) {
  const slug = String(value || "").trim().toLowerCase();
  return /^[a-z0-9_-]{1,120}$/.test(slug) ? slug : null;
}

function normalizeQuoteOrders(orders) {
  return (Array.isArray(orders) ? orders : [])
    .map(order => ({
      platinum: Number(order?.platinum),
      quantity: Math.max(1, Number(order?.quantity) || 1),
      perTrade: order?.perTrade ?? null,
      rank: order?.rank ?? null,
      seller: {
        name: String(order?.seller?.name ?? order?.user?.ingameName ?? "Unknown").slice(0, 64),
        status: String(order?.seller?.status ?? order?.user?.status ?? "unknown").slice(0, 24),
        reputation: order?.seller?.reputation ?? null
      }
    }))
    .filter(order => Number.isFinite(order.platinum) && order.platinum > 0)
    .slice(0, 10);
}

function quoteJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export class GatewayBot {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.ws = null;
    this.connected = false;
    this.connecting = false;
    this.sessionId = null;
    this.resumeUrl = null;
    this.seq = null;
    this.heartbeatTimer = null;
    this.awaitingAck = false;
    this.lastEvent = null;
    this.messages = new Map();
    this.guilds = new Map();
    this.settings = new Map();
    this.spam = new Map();
    this.automodDeleted = new Set();
    this.intents = FULL_INTENTS;
    this.messageContent = true;
    this.members = true;
    this.intentCheckedAt = 0;
    this.intentRetryAt = 0;
    this.marketWs = null;
    this.marketConnected = false;
    this.marketConnecting = false;
    this.marketSeq = 0;
    this.marketPending = new Map();
    this.marketFlushTimer = null;
    this.marketHeartbeatTimer = null;
    this.marketFlushing = false;
    this.marketFlushAgain = false;
    this.marketReconnectTimer = null;
    this.marketReconnectDelay = MARKET_RECONNECT_MS;
    this.marketLastError = null;
    this.marketLastEventAt = null;
    this.marketLastAttemptAt = null;
    this.marketPersistedConnected = null;
    this.marketPersistedAt = 0;
  }

  async pickIntents() {
    if (this.intentRetryAt > Date.now()) {
      this.intents = BASE_INTENTS;
      this.messageContent = false;
      this.members = false;
      return;
    }
    if (Date.now() - this.intentCheckedAt < INTENT_CACHE_MS) return;
    this.intentCheckedAt = Date.now();
    let flags;
    try {
      const application = await discord(this.env, "GET", "/applications/@me");
      flags = Number(application.flags ?? 0);
    } catch {
      return;
    }
    this.messageContent = (flags & APP_MESSAGE_CONTENT) !== 0;
    this.members = (flags & APP_GUILD_MEMBERS) !== 0;
    this.intents = NON_PRIVILEGED_INTENTS
      | (this.members ? GUILD_MEMBERS_INTENT : 0)
      | (this.messageContent ? MESSAGE_CONTENT_INTENT : 0);
    console.log(`gateway intents: members ${this.members ? "on" : "off"}, message content ${this.messageContent ? "on" : "off"}`);
  }

  async refreshIntents() {
    if (this.members && this.messageContent) return;
    const previous = this.intents;
    await this.pickIntents();
    if (this.intents === previous) return;
    this.sessionId = null;
    this.resumeUrl = null;
    this.seq = null;
    this.reconnect();
  }

  async guildSettings(guildId) {
    const cached = this.settings.get(guildId);
    if (cached && Date.now() - cached.at < SETTINGS_CACHE_MS) return cached.value;
    const value = await getGuildSettings(this.env.ORDIS_KV, guildId);
    this.settings.delete(guildId);
    this.settings.set(guildId, { value, at: Date.now() });
    if (this.settings.size > GUILD_CACHE_LIMIT) this.settings.delete(this.settings.keys().next().value);
    return value;
  }

  async guildMeta(guildId) {
    const cached = this.guilds.get(guildId);
    if (cached && Date.now() - cached.at < GUILD_CACHE_MS) return cached;

    const [guild, roleList] = await Promise.all([
      discord(this.env, "GET", `/guilds/${guildId}`),
      discord(this.env, "GET", `/guilds/${guildId}/roles`)
    ]);
    const meta = { ownerId: guild.owner_id, roles: new Map(roleList.map(role => [role.id, role])), at: Date.now() };
    this.guilds.delete(guildId);
    this.guilds.set(guildId, meta);
    if (this.guilds.size > GUILD_CACHE_LIMIT) this.guilds.delete(this.guilds.keys().next().value);
    return meta;
  }

  markAutomodDeleted(messageId) {
    this.automodDeleted.add(messageId);
    if (this.automodDeleted.size > AUTOMOD_DELETE_LIMIT) {
      this.automodDeleted.delete(this.automodDeleted.values().next().value);
    }
  }

  get messageCache() {
    return {
      get: id => this.messages.get(id),
      set: (id, entry) => this.remember(id, entry),
      delete: id => this.messages.delete(id)
    };
  }

  remember(id, entry) {
    this.messages.delete(id);
    this.messages.set(id, entry);
    if (this.messages.size > MESSAGE_CACHE_LIMIT) {
      this.messages.delete(this.messages.keys().next().value);
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/market-feed") {
      if (request.method === "GET") return this.marketFeedResponse();
      if (request.method === "POST") return this.updateMarketFeed(request);
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json", Allow: "GET, POST" }
      });
    }

    if (url.pathname.startsWith("/market-top")) {
      return this.handleMarketTop(request, url);
    }

    await this.ensureConnected();
    await this.ensureMarketFeed();
    return new Response(JSON.stringify({
      connected: this.connected,
      session: Boolean(this.sessionId),
      lastEvent: this.lastEvent,
      activity: "Listening to Monitoring the Origin System",
      membersIntent: this.members,
      messageContentIntent: this.messageContent
    }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }

  async handleMarketTop(request, url) {
    if (url.pathname === "/market-top/queue") {
      if (request.method !== "GET") return quoteJson({ error: "Method not allowed" }, 405);
      const queue = await this.marketTopQueue();
      return quoteJson({ slugs: queue.map(entry => entry.slug) });
    }

    if (url.pathname === "/market-top/enqueue") {
      if (request.method !== "POST") return quoteJson({ error: "Method not allowed" }, 405);
      let body;
      try {
        body = await request.json();
      } catch {
        return quoteJson({ error: "Invalid JSON payload" }, 400);
      }
      const slug = marketTopSlug(body?.slug);
      if (!slug) return quoteJson({ error: "A valid market item slug is required" }, 400);
      await this.enqueueMarketTop(slug);
      return quoteJson({ queued: true, slug }, 202);
    }

    if (url.pathname === "/market-top/result") {
      if (request.method !== "POST") return quoteJson({ error: "Method not allowed" }, 405);
      let payload;
      try {
        payload = await request.json();
      } catch {
        return quoteJson({ error: "Invalid JSON payload" }, 400);
      }
      const results = Array.isArray(payload?.results) ? payload.results.slice(0, 10) : [];
      const accepted = [];
      for (const result of results) {
        const slug = marketTopSlug(result?.slug);
        if (!slug) continue;
        const quote = {
          sell: normalizeQuoteOrders(result?.sell ?? result?.quote?.sell),
          buy: normalizeQuoteOrders(result?.buy ?? result?.quote?.buy),
          source: "warframe.market",
          fetchedAt: Date.now()
        };
        await this.state.storage.put(`${MARKET_TOP_KEY_PREFIX}${slug}`, quote);
        accepted.push(slug);
      }
      if (accepted.length) {
        const done = new Set(accepted);
        const queue = await this.marketTopQueue();
        await this.writeMarketTopQueue(queue.filter(entry => !done.has(entry.slug)));
      }
      return quoteJson({ accepted: accepted.length, slugs: accepted }, 202);
    }

    if (url.pathname === "/market-top") {
      if (request.method !== "GET") return quoteJson({ error: "Method not allowed" }, 405);
      const slug = marketTopSlug(url.searchParams.get("slug"));
      if (!slug) return quoteJson({ error: "A valid market item slug is required" }, 400);
      const quote = await this.state.storage.get(`${MARKET_TOP_KEY_PREFIX}${slug}`);
      if (quote && Number.isFinite(Number(quote.fetchedAt)) && Date.now() - Number(quote.fetchedAt) < MARKET_TOP_FRESH_MS) {
        return quoteJson(quote);
      }
      await this.enqueueMarketTop(slug);
      return quoteJson({
        pending: true,
        slug,
        retryAfterMs: 2_500,
        message: "The live quote was queued for the market stream."
      }, 202);
    }

    return quoteJson({ error: "Not found" }, 404);
  }

  async marketTopQueue() {
    const stored = await this.state.storage.get(MARKET_TOP_QUEUE_KEY);
    const entries = Array.isArray(stored) ? stored : [];
    const now = Date.now();
    return entries
      .filter(entry => entry && marketTopSlug(entry.slug) && now - Number(entry.at || 0) < MARKET_TOP_QUEUE_MAX_AGE_MS)
      .slice(0, MARKET_TOP_QUEUE_LIMIT);
  }

  async writeMarketTopQueue(entries) {
    await this.state.storage.put(MARKET_TOP_QUEUE_KEY, entries.slice(0, MARKET_TOP_QUEUE_LIMIT));
  }

  async enqueueMarketTop(slug) {
    const queue = await this.marketTopQueue();
    if (queue.some(entry => entry.slug === slug)) return;
    queue.push({ slug, at: Date.now() });
    await this.writeMarketTopQueue(queue);
  }

  async marketFeedResponse() {
    try {
      await this.ensureMarketFeed();
    } catch {
      // The snapshot below still reflects the last successful feed write.
    }
    const snapshot = await this.state.storage.get("market:recent");
    const age = Date.now() - new Date(snapshot?.updatedAt || 0).getTime();
    return new Response(JSON.stringify({
      source: "warframe.market",
      data: snapshot?.data ?? [],
      connected: this.marketConnected || (Boolean(snapshot?.connected) && age < 90_000),
      connecting: this.marketConnecting,
      lastError: this.marketLastError,
      lastAttemptAt: this.marketLastAttemptAt,
      lastEventAt: this.marketLastEventAt ?? snapshot?.lastOrderAt ?? null,
      updatedAt: snapshot?.updatedAt ?? null,
      lastOrderAt: snapshot?.lastOrderAt ?? null
    }), {
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
    });
  }

  async updateMarketFeed(request) {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON payload" }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }
    if (!Array.isArray(payload?.orders) || payload.orders.length > MARKET_ORDER_LIMIT) {
      return new Response(JSON.stringify({ error: "Invalid market order batch" }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }

    const existing = await this.state.storage.get("market:recent");
    const orders = new Map((existing?.data ?? []).map(order => [order.id, order]));
    for (const raw of payload.orders) {
      const order = normalizeMarketOrder(raw);
      if (order) orders.set(order.id, order);
    }

    const data = [...orders.values()]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, MARKET_ORDER_LIMIT);
    const lastOrderAt = data[0]?.createdAt ?? existing?.lastOrderAt ?? null;
    const snapshot = {
      source: "warframe.market",
      data,
      connected: typeof payload.connected === "boolean" ? payload.connected : Boolean(existing?.connected),
      updatedAt: new Date().toISOString(),
      lastOrderAt
    };
    await this.state.storage.put("market:recent", snapshot);
    return new Response(JSON.stringify({
      accepted: payload.orders.length,
      total: data.length,
      connected: snapshot.connected
    }), {
      status: 202,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
    });
  }

  async ensureMarketFeed() {
    // Warframe.market answers Worker-originated upgrades with a Cloudflare
    // managed challenge, so the live feed is ingested by the documented
    // WebSocket client running in GitHub Actions and pushed into this Durable
    // Object. Leave the direct socket available for controlled experiments.
    if (this.env?.MARKET_DIRECT_SOCKET !== "true") return;
    if (this.marketConnected || this.marketConnecting) return;
    await this.connectMarketFeed();
  }

  async connectMarketFeed() {
    if (this.marketConnected || this.marketConnecting) return;
    this.marketConnecting = true;
    this.marketLastAttemptAt = new Date().toISOString();
    try {
      const response = await fetch(MARKET_SOCKET_URL, {
        headers: {
          Upgrade: "websocket",
          "Sec-WebSocket-Protocol": "wfm",
          Origin: "https://warframe.market",
          "User-Agent": MARKET_USER_AGENT
        },
        signal: AbortSignal.timeout(MARKET_CONNECT_TIMEOUT_MS)
      });
      const ws = response.webSocket;
      if (!ws) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Warframe.market did not accept the websocket upgrade (HTTP ${response.status}${detail ? `: ${detail.slice(0, 160)}` : ""})`);
      }
      ws.accept();
      this.marketWs = ws;
      this.marketConnected = true;
      this.marketLastError = null;
      this.marketReconnectDelay = MARKET_RECONNECT_MS;
      ws.addEventListener("message", event => this.handleMarketMessage(event));
      ws.addEventListener("close", event => {
        if (this.marketWs !== ws) return;
        this.marketWs = null;
        this.marketConnected = false;
        console.warn("market feed disconnected", event?.code, event?.reason);
        this.scheduleMarketFlush(0);
        this.scheduleMarketReconnect();
      });
      ws.addEventListener("error", () => {
        if (this.marketWs !== ws) return;
        this.marketLastError = "Warframe.market socket error";
        this.scheduleMarketFlush(0);
      });
      ws.send(JSON.stringify({
        route: MARKET_SUBSCRIBE_ROUTE,
        id: `veyl-live-orders-${++this.marketSeq}`,
        payload: { platform: "pc", crossplay: true }
      }));
      this.startMarketHeartbeat();
      this.scheduleMarketFlush(0);
      console.log("market feed connected");
      this.seedMarketFeed();
    } catch (error) {
      this.marketConnected = false;
      this.marketLastError = error?.message || "Could not connect to Warframe.market";
      console.warn("market feed connect failed", this.marketLastError);
      this.scheduleMarketReconnect();
    } finally {
      this.marketConnecting = false;
    }
  }

  handleMarketMessage(event) {
    let message;
    try {
      message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
    } catch {
      return;
    }
    if (message.route === MARKET_NEW_ORDER_ROUTE && message.payload) {
      const order = normalizeMarketOrder(message.payload);
      if (!order) return;
      this.marketPending.set(order.id, order);
      this.marketLastEventAt = new Date().toISOString();
      this.scheduleMarketFlush();
      return;
    }
    if (message.route === `${MARKET_SUBSCRIBE_ROUTE}:ok`) {
      console.log("market feed subscribed to PC/crossplay new orders");
      return;
    }
    if (message.route === `${MARKET_SUBSCRIBE_ROUTE}:error` || message.route === "@wfm|protect/error") {
      this.marketLastError = String(message.payload || "Warframe.market subscription was rejected");
      console.warn("market feed subscription rejected", this.marketLastError);
    }
  }

  async seedMarketFeed() {
    try {
      const response = await fetch(MARKET_RECENT_API, {
        headers: {
          Accept: "application/json",
          "User-Agent": MARKET_USER_AGENT,
          Language: "en",
          Platform: "pc"
        },
        signal: AbortSignal.timeout(10_000)
      });
      if (!response.ok) return;
      const body = await response.json();
      const orders = Array.isArray(body?.data) ? body.data : [];
      let added = 0;
      for (const raw of orders.slice(0, 200)) {
        const order = normalizeMarketOrder(raw);
        if (!order) continue;
        this.marketPending.set(order.id, order);
        added += 1;
      }
      if (added) this.scheduleMarketFlush(0);
    } catch {
      // Live orders will fill the feed even when the snapshot endpoint is unavailable.
    }
  }

  scheduleMarketFlush(delay = MARKET_FLUSH_MS) {
    if (this.marketFlushTimer) return;
    this.marketFlushTimer = setTimeout(() => {
      this.marketFlushTimer = null;
      void this.flushMarketFeed().catch(error => console.error("market feed flush failed", error));
    }, delay);
  }

  async flushMarketFeed() {
    if (this.marketFlushing) {
      this.marketFlushAgain = true;
      return;
    }
    this.marketFlushing = true;
    const queued = [...this.marketPending.values()];
    this.marketPending.clear();
    try {
      const existing = await this.state.storage.get("market:recent");
      const orders = new Map((existing?.data ?? []).map(order => [order.id, order]));
      for (const order of queued) orders.set(order.id, order);
      const data = [...orders.values()]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, MARKET_ORDER_LIMIT);
      await this.state.storage.put("market:recent", {
        source: "warframe.market",
        data,
        connected: this.marketConnected,
        updatedAt: new Date().toISOString(),
        lastOrderAt: data[0]?.createdAt ?? existing?.lastOrderAt ?? null
      });
      this.marketPersistedConnected = this.marketConnected;
      this.marketPersistedAt = Date.now();
    } catch (error) {
      for (const order of queued) {
        if (!this.marketPending.has(order.id)) this.marketPending.set(order.id, order);
      }
      throw error;
    } finally {
      this.marketFlushing = false;
      if (this.marketFlushAgain || this.marketPending.size) {
        this.marketFlushAgain = false;
        this.scheduleMarketFlush();
      }
    }
  }

  scheduleMarketReconnect() {
    if (this.marketReconnectTimer) return;
    const delay = this.marketReconnectDelay;
    this.marketReconnectDelay = Math.min(MARKET_MAX_RECONNECT_MS, this.marketReconnectDelay * 2);
    this.marketReconnectTimer = setTimeout(() => {
      this.marketReconnectTimer = null;
      void this.connectMarketFeed();
    }, delay);
  }

  startMarketHeartbeat() {
    if (this.marketHeartbeatTimer) return;
    this.marketHeartbeatTimer = setInterval(() => {
      if (!this.marketConnected) return;
      void this.flushMarketFeed().catch(error => console.error("market feed heartbeat failed", error));
    }, MARKET_HEARTBEAT_MS);
  }

  async alarm() {
    await this.refreshIntents();
    await this.ensureConnected();
    await this.ensureMarketFeed();
    await this.state.storage.setAlarm(Date.now() + ALARM_MS);
  }

  async ensureConnected() {
    if (this.connected || this.connecting) return;
    await this.connect();
    const pending = await this.state.storage.getAlarm();
    if (!pending) await this.state.storage.setAlarm(Date.now() + ALARM_MS);
  }

  async connect() {
    this.connecting = true;
    try {
      if (!this.sessionId) await this.pickIntents();
      const base = this.resumeUrl ? `${this.resumeUrl.replace(/^wss:/, "https:")}/?v=10&encoding=json` : GATEWAY_URL;
      const response = await fetch(base, { headers: { Upgrade: "websocket" } });
      const ws = response.webSocket;
      if (!ws) throw new Error("Gateway did not accept the websocket upgrade");
      ws.accept();
      this.ws = ws;
      this.connected = true;
      ws.addEventListener("message", event => {
        this.handle(JSON.parse(event.data)).catch(error => console.error("gateway handler failed", error));
      });
      ws.addEventListener("close", event => this.disconnected(event));
      ws.addEventListener("error", () => this.disconnected());
    } catch (error) {
      console.error("gateway connect failed", error);
      this.connected = false;
    } finally {
      this.connecting = false;
    }
  }

  disconnected(event) {
    this.connected = false;
    this.ws = null;
    this.stopHeartbeat();
    if (event?.code === 4014 && this.intents !== BASE_INTENTS) {
      console.error("Gateway rejected a privileged intent. Retrying without privileged intents.");
      this.messageContent = false;
      this.members = false;
      this.intents = BASE_INTENTS;
      this.intentCheckedAt = Date.now();
      this.intentRetryAt = Date.now() + INTENT_CACHE_MS;
    }
    setTimeout(() => this.ensureConnected(), RECONNECT_MS);
  }

  reconnect() {
    try {
      this.ws?.close(4000, "reconnecting");
    } catch {
      // socket already closed
    }
    this.disconnected();
  }

  send(op, d) {
    this.ws?.send(JSON.stringify({ op, d }));
  }

  startHeartbeat(intervalMs) {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.awaitingAck) {
        this.reconnect();
        return;
      }
      this.awaitingAck = true;
      this.send(1, this.seq);
    }, intervalMs);
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    this.awaitingAck = false;
  }

  identify() {
    this.send(2, {
      token: this.env.DISCORD_TOKEN,
      intents: this.intents,
      properties: { os: "cloudflare", browser: "veyl", device: "veyl" },
      presence: this.presence()
    });
  }

  presence() {
    return {
      since: null,
      status: "online",
      afk: false,
      activities: [{ ...BOT_ACTIVITY }]
    };
  }

  updatePresence() {
    this.send(3, this.presence());
  }

  resume() {
    this.send(6, { token: this.env.DISCORD_TOKEN, session_id: this.sessionId, seq: this.seq });
  }

  async handle(payload) {
    const { op, d, s, t } = payload;
    if (typeof s === "number") this.seq = s;

    switch (op) {
      case 10:
        this.startHeartbeat(d.heartbeat_interval);
        if (this.sessionId) this.resume();
        else this.identify();
        return;
      case 11:
        this.awaitingAck = false;
        return;
      case 1:
        this.send(1, this.seq);
        return;
      case 7:
        this.reconnect();
        return;
      case 9:
        if (!d) {
          this.sessionId = null;
          this.seq = null;
          this.reconnect();
          return;
        }
        this.reconnect();
        return;
      case 0:
        await this.dispatch(t, d);
        return;
      default:
        return;
    }
  }

  async dispatch(type, d) {
    this.lastEvent = type;
    if (type === "READY") {
      this.sessionId = d.session_id;
      this.resumeUrl = d.resume_gateway_url;
      this.updatePresence();
      return;
    }
    if (type === "RESUMED") {
      this.updatePresence();
      return;
    }
    if (type === "GUILD_MEMBER_ADD") {
      await Promise.all([handleMemberJoin(this.env, d), logMemberJoin(this.env, d)]);
      return;
    }
    if (type === "GUILD_MEMBER_REMOVE") return logMemberLeave(this.env, d);
    if (type === "GUILD_BAN_ADD") return logBan(this.env, d, true);
    if (type === "GUILD_BAN_REMOVE") return logBan(this.env, d, false);
    if (type === "MESSAGE_CREATE") {
      if (!d.author || d.author.bot) return;
      this.remember(d.id, { authorId: d.author.id, content: d.content, channelId: d.channel_id });
      if (!this.messageContent) return;
      return handleAutomod(this.env, d, {
        guildMeta: () => this.guildMeta(d.guild_id),
        getSettings: () => this.guildSettings(d.guild_id),
        spam: this.spam,
        onDelete: id => this.markAutomodDeleted(id)
      });
    }
    if (type === "MESSAGE_UPDATE") return logMessageEdit(this.env, this.messageCache, d);
    if (type === "MESSAGE_DELETE") {
      if (this.automodDeleted.delete(d.id)) {
        this.messages.delete(d.id);
        return;
      }
      return logMessageDelete(this.env, this.messageCache, d);
    }
    if (type === "MESSAGE_REACTION_ADD") return handleReaction(this.env, d, true);
    if (type === "MESSAGE_REACTION_REMOVE") return handleReaction(this.env, d, false);
  }
}
