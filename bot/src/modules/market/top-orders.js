const DEFAULT_INTERVAL_MS = 4_000;
const DEFAULT_BATCH_SIZE = 3;
const MAX_BATCH_SIZE = 10;
const REQUEST_TIMEOUT_MS = 10_000;
const SLUG_PATTERN = /^[a-z0-9_-]{1,120}$/i;

function relayRoot(pushUrl) {
  const trimmed = String(pushUrl || "").replace(/\/+$/, "");
  if (/\/api\/market\/push$/i.test(trimmed)) return trimmed.replace(/\/api\/market\/push$/i, "");
  try {
    return new URL(trimmed).origin;
  } catch {
    return "";
  }
}

function uniqueSlugs(value, limit) {
  const seen = new Set();
  const slugs = [];
  for (const entry of Array.isArray(value) ? value : []) {
    const slug = String(entry || "").trim().toLowerCase();
    if (!SLUG_PATTERN.test(slug) || seen.has(slug)) continue;
    seen.add(slug);
    slugs.push(slug);
    if (slugs.length >= limit) break;
  }
  return slugs;
}

/**
 * Serves per-item order books from the same documented Warframe.market HTTP API
 * used by the live stream. The Worker cannot reach the marketplace directly, so
 * visitors' quote requests wait in KV until this runner collects them.
 */
export function startTopOrderRelay({
  market,
  baseUrl,
  pushToken,
  getPushToken,
  fetchImpl = fetch,
  logger,
  userAgent = "CephalonVeyl-Companion/0.4 (+https://ordis-bot.c0def4ce.workers.dev/)",
  intervalMs = DEFAULT_INTERVAL_MS,
  batchSize = DEFAULT_BATCH_SIZE
}) {
  const root = relayRoot(baseUrl);
  const limit = Math.min(MAX_BATCH_SIZE, Math.max(1, Number(batchSize) || DEFAULT_BATCH_SIZE));
  const canRelay = Boolean(root && market?.topOrders && (pushToken || getPushToken));
  const state = {
    configured: canRelay,
    running: false,
    lastPollAt: null,
    lastResultAt: null,
    lastError: null,
    served: 0
  };
  let stopped = false;
  let timer = null;
  let busy = false;

  async function authorization() {
    const token = pushToken || await getPushToken();
    if (!token) throw new Error("No relay authorization token is available");
    return `Bearer ${token}`;
  }

  function schedule(delay = intervalMs) {
    if (stopped || !canRelay || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void poll();
    }, Math.max(0, delay));
    timer.unref?.();
  }

  async function poll() {
    if (stopped || busy) {
      schedule();
      return;
    }
    busy = true;
    state.running = true;
    try {
      const authorizationHeader = await authorization();
      const queueResponse = await fetchImpl(`${root}/api/market/top/queue`, {
        headers: { Authorization: authorizationHeader, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
      if (!queueResponse.ok) throw new Error(`Worker quote queue returned HTTP ${queueResponse.status}`);
      const queue = await queueResponse.json().catch(() => ({}));
      state.lastPollAt = new Date().toISOString();
      const slugs = uniqueSlugs(queue?.slugs, limit);
      if (!slugs.length) {
        state.lastError = null;
        return;
      }

      const results = [];
      for (const slug of slugs) {
        try {
          const snapshot = await market.topOrders(slug);
          const quote = snapshot?.data ?? snapshot;
          results.push({ slug, sell: quote?.sell ?? [], buy: quote?.buy ?? [] });
        } catch (error) {
          logger?.warn?.("Could not read a live market quote", { slug, error });
        }
      }
      if (!results.length) return;

      const publishResponse = await fetchImpl(`${root}/api/market/top/result`, {
        method: "POST",
        headers: {
          Authorization: authorizationHeader,
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": userAgent
        },
        body: JSON.stringify({ results }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
      if (!publishResponse.ok) throw new Error(`Worker quote publish returned HTTP ${publishResponse.status}`);
      state.lastResultAt = new Date().toISOString();
      state.lastError = null;
      state.served += results.length;
      logger?.info?.("Published live market quotes", { count: results.length });
    } catch (error) {
      state.lastError = error?.message || "Live quote relay failed";
      logger?.warn?.("Could not relay live market quotes", { error });
    } finally {
      busy = false;
      state.running = false;
      schedule();
    }
  }

  if (canRelay) {
    schedule(intervalMs);
  } else {
    logger?.warn?.("Live quote relay is not configured");
  }

  return {
    status() {
      return { ...state };
    },
    pollOnce: poll,
    close() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    }
  };
}
