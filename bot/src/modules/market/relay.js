import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { MarketNotFoundError } from "./client.js";

function sendJson(response, status, data, cacheSeconds = 0) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": cacheSeconds ? `public, max-age=${cacheSeconds}` : "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(data));
}

function authorized(request, token) {
  const supplied = request.headers.authorization || "";
  const expected = `Bearer ${token}`;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function startMarketRelay({ market, token, host = "127.0.0.1", port = 8788, logger }) {
  if (!token) return null;

  const server = createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://localhost");
    if (url.pathname === "/health" && request.method === "GET") {
      return sendJson(response, 200, { status: "ok", service: "CEPHALON VEYL market relay" });
    }
    if (request.method !== "GET") return sendJson(response, 405, { error: "Method not allowed" });
    if (!authorized(request, token)) return sendJson(response, 401, { error: "Unauthorized" });

    try {
      if (url.pathname === "/api/market/items") {
        const snapshot = await market.items();
        return sendJson(response, 200, snapshot, 21600);
      }
      if (url.pathname === "/api/market/top") {
        const slug = url.searchParams.get("slug") || "";
        if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) return sendJson(response, 400, { error: "A valid market item slug is required" });
        const snapshot = await market.topOrders(slug);
        return sendJson(response, 200, snapshot, 30);
      }
      if (url.pathname === "/api/market/recent") {
        const snapshot = await market.recentOrders();
        return sendJson(response, 200, {
          source: "warframe.market",
          data: snapshot.data,
          fetchedAt: snapshot.fetchedAt,
          stale: snapshot.stale
        }, 5);
      }
      return sendJson(response, 404, { error: "Not found" });
    } catch (error) {
      const status = error instanceof MarketNotFoundError ? 404 : 502;
      logger?.warn("Market relay request failed", { path: url.pathname, error });
      return sendJson(response, status, { error: status === 404 ? "Market item not found" : "Warframe.market is temporarily unavailable" });
    }
  });

  server.listen(port, host, () => logger?.info("Market relay listening", { host, port }));
  return server;
}
