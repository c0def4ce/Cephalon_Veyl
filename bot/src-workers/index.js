const WORLDSTATE_URL = "https://api.warframestat.us/pc";
const WORLDSTATE_CACHE_SECONDS = 30;
const WFM_USER_AGENT = "ORDIS-Companion/0.3 (+https://ordis-bot.c0def4ce.workers.dev/)";
const RELICS_URL = "https://drops.warframestat.us/data/relics.json";
const RIVEN_STATS_URL = "https://api.warframestat.us/pc/rivens";

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=30, stale-while-revalidate=60",
      ...headers
    }
  });
}

async function proxyJson(url, { cacheSeconds, headers = {} }) {
  const upstream = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
    cf: { cacheTtl: cacheSeconds, cacheEverything: true }
  });
  if (!upstream.ok) return json({ error: "Data source unavailable", status: upstream.status }, 502);
  return new Response(upstream.body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${cacheSeconds}, stale-while-revalidate=${Math.max(cacheSeconds, 60)}`,
      "Access-Control-Allow-Origin": "*"
    }
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return json({ status: "ok", service: "ORDIS", worldStateSource: WORLDSTATE_URL });
    }

    if (url.pathname === "/api/worldstate") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });

      try {
        const upstream = await fetch(WORLDSTATE_URL, {
          headers: { Accept: "application/json", "User-Agent": "ORDIS-Companion/1.0" },
          cf: { cacheTtl: WORLDSTATE_CACHE_SECONDS, cacheEverything: true }
        });
        if (!upstream.ok) return json({ error: "World-state source unavailable", status: upstream.status }, 502);

        return new Response(upstream.body, {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": `public, max-age=${WORLDSTATE_CACHE_SECONDS}, stale-while-revalidate=60`,
            "Access-Control-Allow-Origin": "*"
          }
        });
      } catch {
        return json({ error: "World-state source unavailable" }, 502);
      }
    }

    if (request.method !== "GET" && url.pathname.startsWith("/api/")) {
      return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
    }

    if (url.pathname === "/api/relics") {
      try {
        return await proxyJson(RELICS_URL, { cacheSeconds: 3600, headers: { "User-Agent": WFM_USER_AGENT } });
      } catch {
        return json({ error: "Relic reference data is temporarily unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/riven-stats") {
      try {
        return await proxyJson(RIVEN_STATS_URL, { cacheSeconds: 3600, headers: { "User-Agent": WFM_USER_AGENT } });
      } catch {
        return json({ error: "Riven market statistics are temporarily unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/market/items") {
      try {
        if (env.MARKET_RELAY_URL && env.MARKET_RELAY_TOKEN) {
          const relayUrl = `${env.MARKET_RELAY_URL.replace(/\/+$/, "")}/items`;
          return await proxyJson(relayUrl, { cacheSeconds: 21600, headers: { Authorization: `Bearer ${env.MARKET_RELAY_TOKEN}` } });
        }
        return await env.ASSETS.fetch(new Request(new URL("/assets/market/catalog.json", url)));
      } catch {
        return json({ error: "Warframe.market catalogue is temporarily unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/market/top") {
      const slug = url.searchParams.get("slug") || "";
      if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) return json({ error: "A valid market item slug is required" }, 400);
      if (!env.MARKET_RELAY_URL || !env.MARKET_RELAY_TOKEN) return json({ error: "Market relay is not connected yet" }, 503);
      try {
        const relayUrl = `${env.MARKET_RELAY_URL.replace(/\/+$/, "")}/top?slug=${encodeURIComponent(slug)}`;
        return await proxyJson(relayUrl, { cacheSeconds: 30, headers: { Authorization: `Bearer ${env.MARKET_RELAY_TOKEN}` } });
      } catch {
        return json({ error: "Live market orders are temporarily unavailable" }, 502);
      }
    }

    const marketRoutes = {
      "/api/market/riven-weapons": ["/riven/weapons", 21600],
      "/api/market/riven-attributes": ["/riven/attributes", 21600]
    };
    if (marketRoutes[url.pathname]) {
      const [path, cacheSeconds] = marketRoutes[url.pathname];
      try {
        return await proxyJson(`${MARKET_API}${path}`, {
          cacheSeconds,
          headers: { "User-Agent": WFM_USER_AGENT, Language: "en", Platform: "pc" }
        });
      } catch {
        return json({ error: "Warframe.market reference data is temporarily unavailable" }, 502);
      }
    }

    return env.ASSETS.fetch(request);
  }
};
