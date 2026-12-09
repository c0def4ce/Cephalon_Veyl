import { handleMemberJoin, handleReaction } from "./roles.js";
import { logMessageDelete, logMessageEdit, logMemberJoin, logMemberLeave, logBan } from "./logging.js";

const GATEWAY_URL = "https://gateway.discord.gg/?v=10&encoding=json";
const INTENTS = (1 << 0) | (1 << 1) | (1 << 2) | (1 << 9) | (1 << 10) | (1 << 15);
const RECONNECT_MS = 2000;
const ALARM_MS = 60_000;
const MESSAGE_CACHE_LIMIT = 2000;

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

  async fetch() {
    await this.ensureConnected();
    return new Response(JSON.stringify({
      connected: this.connected,
      session: Boolean(this.sessionId),
      lastEvent: this.lastEvent
    }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }

  async alarm() {
    await this.ensureConnected();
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
      ws.addEventListener("close", () => this.disconnected());
      ws.addEventListener("error", () => this.disconnected());
    } catch (error) {
      console.error("gateway connect failed", error);
      this.connected = false;
    } finally {
      this.connecting = false;
    }
  }

  disconnected() {
    this.connected = false;
    this.ws = null;
    this.stopHeartbeat();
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
      intents: INTENTS,
      properties: { os: "cloudflare", browser: "ordis", device: "ordis" }
    });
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
      return;
    }
    if (type === "RESUMED") return;
    if (type === "GUILD_MEMBER_ADD") {
      await Promise.all([handleMemberJoin(this.env, d), logMemberJoin(this.env, d)]);
      return;
    }
    if (type === "GUILD_MEMBER_REMOVE") return logMemberLeave(this.env, d);
    if (type === "GUILD_BAN_ADD") return logBan(this.env, d, true);
    if (type === "GUILD_BAN_REMOVE") return logBan(this.env, d, false);
    if (type === "MESSAGE_CREATE") {
      if (d.author && !d.author.bot) this.remember(d.id, { authorId: d.author.id, content: d.content, channelId: d.channel_id });
      return;
    }
    if (type === "MESSAGE_UPDATE") return logMessageEdit(this.env, this.messageCache, d);
    if (type === "MESSAGE_DELETE") return logMessageDelete(this.env, this.messageCache, d);
    if (type === "MESSAGE_REACTION_ADD") return handleReaction(this.env, d, true);
    if (type === "MESSAGE_REACTION_REMOVE") return handleReaction(this.env, d, false);
  }
}
