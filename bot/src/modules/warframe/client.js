export const WORLDSTATE_URL = "https://api.warframestat.us/pc";
export const DEFAULT_TTL_MS = 60_000;
export const DEFAULT_TIMEOUT_MS = 10_000;

export class WorldStateUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = "WorldStateUnavailableError";
  }
}

export function createWorldStateClient({
  fetchImpl = fetch,
  url = WORLDSTATE_URL,
  userAgent,
  ttlMs = DEFAULT_TTL_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now = () => Date.now(),
  logger
} = {}) {
  let cache = null;
  let inFlight = null;

  async function download() {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": userAgent, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) {
      throw new WorldStateUnavailableError(`World-state source responded with HTTP ${response.status}`);
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new WorldStateUnavailableError("World-state source returned invalid JSON");
    }
    if (!data || typeof data !== "object" || !Array.isArray(data.fissures)) {
      throw new WorldStateUnavailableError("World-state source returned an unexpected response");
    }

    cache = { data, fetchedAt: now() };
    return cache;
  }

  async function get() {
    if (cache && now() - cache.fetchedAt < ttlMs) {
      return { data: cache.data, fetchedAt: cache.fetchedAt, stale: false };
    }

    if (!inFlight) {
      inFlight = download().finally(() => {
        inFlight = null;
      });
    }

    try {
      const fresh = await inFlight;
      return { data: fresh.data, fetchedAt: fresh.fetchedAt, stale: false };
    } catch (error) {
      logger?.warn("World-state refresh failed", { error });
      if (cache) {
        return { data: cache.data, fetchedAt: cache.fetchedAt, stale: true };
      }
      throw error;
    }
  }

  return { get };
}
