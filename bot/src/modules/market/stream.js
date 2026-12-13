import WebSocket from "ws";

const WFM_SOCKET_URL = "wss://ws.warframe.market/socket";
const SUBSCRIBE_ROUTE = "@wfm|cmd/subscribe/newOrders";
const NEW_ORDER_ROUTE = "@wfm|event/subscriptions/newOrder";
const MIN_RECONNECT_MS = 5_000;
const MAX_RECONNECT_MS = 5 * 60_000;
const PUSH_BATCH_MS = 5_000;

export function startMarketStream({
  market,
  pushUrl,
  pushToken,
  getPushToken,
  fetchImpl = fetch,
  WebSocketImpl = WebSocket,
  logger,
  now = () => Date.now()
}) {
  const state = {
    connected: false,
    lastEventAt: null,
    lastPushAt: null,
    lastError: null,
    reconnectAttempts: 0
  };
  let stopped = false;
  let socket = null;
  let reconnectTimer = null;
  let flushTimer = null;
  let reconnectDelay = MIN_RECONNECT_MS;
  let pushRetryDelay = 10_000;
  let flushInProgress = false;
  let pendingOrders = new Map();
  let pendingConnected = null;
  let socketSequence = 0;
  let heartbeatTimer = null;
  const canPush = Boolean(pushUrl && (pushToken || getPushToken));

  function scheduleFlush(delay = PUSH_BATCH_MS) {
    if (!canPush || flushTimer || stopped) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush();
    }, delay);
    flushTimer.unref?.();
  }

  async function flush() {
    if (flushInProgress || stopped || (!pendingOrders.size && pendingConnected === null)) return;
    flushInProgress = true;
    const queued = [...pendingOrders.values()];
    const orders = queued.slice(0, 500);
    const connected = pendingConnected;
    pendingOrders = new Map(queued.slice(500).map(order => [String(order.id), order]));
    pendingConnected = null;

    try {
      const response = await fetchImpl(pushUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${pushToken || await getPushToken()}`,
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": "CephalonVeyl-Companion/0.4 (+https://ordis-bot.c0def4ce.workers.dev/)"
        },
        body: JSON.stringify({ orders, connected, sentAt: new Date(now()).toISOString() }),
        signal: AbortSignal.timeout(10_000)
      });
      if (!response.ok) throw new Error(`Worker market push returned HTTP ${response.status}`);
      state.lastPushAt = new Date(now()).toISOString();
      state.lastError = null;
      pushRetryDelay = 10_000;
    } catch (error) {
      for (const order of orders) pendingOrders.set(order.id, order);
      if (connected !== null) pendingConnected = connected;
      state.lastError = error.message || "Market feed push failed";
      logger?.warn("Could not publish the live market feed to the Worker", { error });
      const delay = pushRetryDelay;
      pushRetryDelay = Math.min(MAX_RECONNECT_MS, pushRetryDelay * 2);
      scheduleFlush(delay);
    } finally {
      flushInProgress = false;
      if (pendingOrders.size || pendingConnected !== null) scheduleFlush();
    }
  }

  function queueOrders(orders, live = false) {
    if (!Array.isArray(orders)) return;
    const accepted = orders.filter(order =>
      order && order.id && ["buy", "sell"].includes(order.type) &&
      Number.isFinite(Number(order.platinum)) && order.visible !== false
    );
    if (!accepted.length) return;
    market.mergeRecentOrders?.(accepted);
    for (const order of accepted) pendingOrders.set(String(order.id), order);
    if (live) state.lastEventAt = new Date(now()).toISOString();
    scheduleFlush();
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    state.reconnectAttempts += 1;
    const delay = reconnectDelay;
    reconnectDelay = Math.min(MAX_RECONNECT_MS, reconnectDelay * 2);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
    reconnectTimer.unref?.();
  }

  async function refreshSnapshot() {
    try {
      const snapshot = await market.refreshRecentOrders();
      queueOrders(snapshot.data);
    } catch (error) {
      state.lastError = error.message || "Could not refresh recent market orders";
      logger?.warn("Could not seed live market orders", { error });
    }
  }

  function connect() {
    if (stopped || !WebSocketImpl) {
      if (!WebSocketImpl) state.lastError = "This Node.js runtime does not provide a WebSocket client";
      return;
    }
    socketSequence += 1;
    let current;
    try {
      current = new WebSocketImpl(WFM_SOCKET_URL, "wfm", {
        headers: {
          "User-Agent": "CephalonVeyl-Companion/0.4 (+https://ordis-bot.c0def4ce.workers.dev/)"
        }
      });
      socket = current;
    } catch (error) {
      state.lastError = error.message || "Could not open Warframe.market WebSocket";
      logger?.warn("Could not connect to Warframe.market WebSocket", { error });
      scheduleReconnect();
      return;
    }

    current.addEventListener("open", () => {
      if (stopped || socket !== current) return;
      state.connected = true;
      state.reconnectAttempts = 0;
      reconnectDelay = MIN_RECONNECT_MS;
      state.lastError = null;
      pendingConnected = true;
      scheduleFlush(0);
      logger?.info("Connected to Warframe.market live order stream");
      try {
        current.send(JSON.stringify({
          route: SUBSCRIBE_ROUTE,
          id: `veyl-new-orders-${socketSequence}`,
          payload: { platform: "pc", crossplay: true }
        }));
      } catch (error) {
        state.lastError = error.message || "Could not subscribe to Warframe.market new orders";
        logger?.warn("Could not send the Warframe.market subscription", { error });
        current.close();
        return;
      }
      void refreshSnapshot();
    });

    current.addEventListener("message", event => {
      if (stopped || socket !== current) return;
      let message;
      try {
        message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
      } catch {
        logger?.warn("Ignoring malformed message from Warframe.market WebSocket");
        return;
      }

      if (message.route === NEW_ORDER_ROUTE && message.payload) {
        queueOrders([message.payload], true);
      } else if (message.route === `${SUBSCRIBE_ROUTE}:ok`) {
        logger?.info("Subscribed to Warframe.market PC/crossplay new orders");
      } else if (message.route === `${SUBSCRIBE_ROUTE}:error` || message.route === "@wfm|protect/error") {
        state.lastError = String(message.payload || "Warframe.market subscription was rejected");
        logger?.warn("Warframe.market live order subscription was rejected", { reason: state.lastError });
      }
    });

    current.addEventListener("error", () => {
      if (socket === current) state.lastError = "Warframe.market WebSocket connection error";
    });

    current.addEventListener("close", event => {
      if (socket !== current) return;
      socket = null;
      state.connected = false;
      pendingConnected = false;
      scheduleFlush(0);
      if (stopped) return;
      logger?.warn("Warframe.market live order stream disconnected", { code: event.code, reason: event.reason });
      scheduleReconnect();
    });
  }

  if (canPush) {
    heartbeatTimer = setInterval(() => {
      pendingConnected = state.connected;
      scheduleFlush(0);
    }, 60_000);
    heartbeatTimer.unref?.();
  } else {
    logger?.warn("Live market stream will not reach the Worker until MARKET_RELAY_TOKEN is configured");
  }

  connect();

  return {
    status() {
      return {
        ...state,
        configured: canPush,
        connected: state.connected
      };
    },
    close() {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (flushTimer) clearTimeout(flushTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      reconnectTimer = null;
      flushTimer = null;
      heartbeatTimer = null;
      socket?.close(1000, "CEPHALON VEYL shutting down");
      socket = null;
      state.connected = false;
    }
  };
}
