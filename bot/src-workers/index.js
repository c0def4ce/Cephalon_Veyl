const WORLDSTATE_URL = "https://api.warframestat.us/pc";
const WORLDSTATE_CACHE_SECONDS = 30;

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

    return env.ASSETS.fetch(request);
  }
};
