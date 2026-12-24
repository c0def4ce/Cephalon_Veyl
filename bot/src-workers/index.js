import { readVerifiedBody } from "./discord-verify.js";
import { findCommand } from "./commands/index.js";
import { interactionFollowUp } from "./discord.js";
import { handleDashboard } from "./dashboard.js";
import { createMarket } from "./market.js";
import { CODA_BATCHES, codaRotation } from "./coda.js";
import { dispatchNotifications, LAST_RUN_KEY } from "./notifications.js";
import { normalizeDropQuery, searchDrops } from "./modules/drops.js";
import { handleClanComponent, handleClanModal, parseClanCustomId } from "./clan-interactions.js";

const NO_STORE = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

function interactionJson(data) {
  return new Response(JSON.stringify(data), { headers: NO_STORE });
}

function isEphemeral(command, interaction) {
  return typeof command.ephemeral === "function" ? command.ephemeral(interaction) : Boolean(command.ephemeral);
}

async function runCommand(command, interaction, env) {
  let data;
  try {
    data = await command.execute(interaction, env);
  } catch {
    data = { content: "CEPHALON VEYL could not complete that request." };
  }
  await interactionFollowUp(interaction, data);
}

async function runAutocomplete(command, interaction, env) {
  try {
    const choices = await command.autocomplete(interaction, env);
    return interactionJson({ type: 8, data: { choices: choices.slice(0, 25) } });
  } catch {
    return interactionJson({ type: 8, data: { choices: [] } });
  }
}

const WORLDSTATE_URL = "https://api.warframestat.us/pc";
const WORLDSTATE_CACHE_SECONDS = 30;
const WFM_USER_AGENT = "CephalonVeyl-Companion/0.3 (+https://ordis-bot.c0def4ce.workers.dev/)";
const RELICS_URL = "https://drops.warframestat.us/data/relics.json";
const RELICS_ASSET_PATH = "/assets/market/relics.json";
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

function matchesBearerToken(request, expected) {
  const supplied = new TextEncoder().encode(request.headers.get("Authorization") || "");
  const token = new TextEncoder().encode(`Bearer ${expected}`);
  const size = Math.max(supplied.length, token.length);
  let mismatch = supplied.length ^ token.length;
  for (let index = 0; index < size; index += 1) {
    mismatch |= (supplied[index] ?? 0) ^ (token[index] ?? 0);
  }
  return mismatch === 0;
}

let githubOidcJwks = null;
let githubOidcJwksFetchedAt = 0;
const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
const GITHUB_OIDC_AUDIENCE = "https://ordis-bot.c0def4ce.workers.dev/api/market/push";
const GITHUB_MARKET_WORKFLOW = "c0def4ce/Cephalon_Veyl/.github/workflows/market-stream.yml@refs/heads/main";

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function githubActionsTokenIsValid(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return false;

  let header;
  let claims;
  try {
    header = decodeJwtPart(parts[0]);
    claims = decodeJwtPart(parts[1]);
  } catch {
    return false;
  }
  const nowSeconds = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (header.alg !== "RS256" || typeof header.kid !== "string") return false;
  if (claims.iss !== GITHUB_OIDC_ISSUER || !audiences.includes(GITHUB_OIDC_AUDIENCE)) return false;
  if (claims.repository !== "c0def4ce/Cephalon_Veyl" || claims.ref !== "refs/heads/main") return false;
  if (claims.sub !== "repo:c0def4ce/Cephalon_Veyl:ref:refs/heads/main" || claims.ref_type !== "branch") return false;
  if (claims.workflow_ref !== GITHUB_MARKET_WORKFLOW) return false;
  if (!["schedule", "workflow_dispatch"].includes(claims.event_name)) return false;
  if (!Number.isFinite(claims.exp) || claims.exp <= nowSeconds) return false;
  if (!Number.isFinite(claims.iat) || claims.iat < nowSeconds - 600 || claims.iat > nowSeconds + 30) return false;
  if (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > nowSeconds + 30)) return false;

  try {
    if (!githubOidcJwks || Date.now() - githubOidcJwksFetchedAt > 60 * 60 * 1000) {
      const response = await fetch(`${GITHUB_OIDC_ISSUER}/.well-known/jwks`, {
        headers: { Accept: "application/json" },
        cf: { cacheTtl: 3600, cacheEverything: true },
        signal: AbortSignal.timeout(8_000)
      });
      if (!response.ok) return false;
      const body = await response.json();
      if (!Array.isArray(body.keys)) return false;
      githubOidcJwks = body.keys;
      githubOidcJwksFetchedAt = Date.now();
    }

    const jwk = githubOidcJwks.find(key => key.kid === header.kid && key.kty === "RSA");
    if (!jwk) return false;
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    return crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    return false;
  }
}

async function relayRequestAuthorized(request, env) {
  if (env.MARKET_RELAY_TOKEN && matchesBearerToken(request, env.MARKET_RELAY_TOKEN)) return true;
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  return githubActionsTokenIsValid(token);
}

async function marketTopRequest(env, path, init) {
  const response = await gatewayStub(env).fetch(new Request(`https://gateway.internal${path}`, init));
  const body = await response.text();
  return new Response(body, {
    status: response.status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/dashboard") || url.pathname.startsWith("/api/dashboard") || url.pathname.startsWith("/api/link/") || url.pathname.startsWith("/api/me/")) {
      return handleDashboard(request, env);
    }

    if (url.pathname === "/interactions") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, { Allow: "POST" });

      const body = await readVerifiedBody(request, env.DISCORD_PUBLIC_KEY);
      if (body === null) return new Response("Invalid request signature", { status: 401 });

      const interaction = JSON.parse(body);
      if (interaction.type === 1) return interactionJson({ type: 1 });

      if (interaction.type === 4) {
        const command = findCommand(interaction.data?.name);
        if (!command?.autocomplete) return interactionJson({ type: 8, data: { choices: [] } });
        return runAutocomplete(command, interaction, env);
      }

      if (interaction.type === 2) {
        const command = findCommand(interaction.data?.name);
        if (!command) return interactionJson({ type: 4, data: { content: "This command is not available yet.", flags: 64 } });
        ctx.waitUntil(runCommand(command, interaction, env));
        return interactionJson({ type: 5, data: isEphemeral(command, interaction) ? { flags: 64 } : {} });
      }

      if (interaction.type === 3) {
        if (parseClanCustomId(interaction.data?.custom_id)) return handleClanComponent(interaction, env);
        return interactionJson({ type: 4, data: { content: "Unsupported interaction.", flags: 64 } });
      }

      if (interaction.type === 5) {
        if (parseClanCustomId(interaction.data?.custom_id)) return handleClanModal(interaction, env);
        return interactionJson({ type: 4, data: { content: "Unsupported interaction.", flags: 64 } });
      }

      return interactionJson({ type: 4, data: { content: "Unsupported interaction.", flags: 64 } });
    }

    if (url.pathname === "/health") {
      const [gateway, marketFeed, notificationRun] = await Promise.all([
        gatewayStub(env)
          .fetch("https://gateway.internal/status")
          .then(response => response.json())
          .catch(() => null),
        gatewayStub(env)
          .fetch("https://gateway.internal/market-feed")
          .then(response => response.json())
          .catch(() => null),
        env.ORDIS_KV.get(LAST_RUN_KEY, { type: "json" }).catch(() => null)
      ]);
      const marketFeedAge = Date.now() - new Date(marketFeed?.updatedAt || 0).getTime();
      return json({
        status: "ok",
        service: "CEPHALON VEYL",
        worldStateSource: WORLDSTATE_URL,
        gateway,
        marketFeed: {
          connected: Boolean(marketFeed?.connected) && marketFeedAge < 90_000,
          connecting: Boolean(marketFeed?.connecting),
          lastError: marketFeed?.lastError ?? null,
          lastAttemptAt: marketFeed?.lastAttemptAt ?? null,
          lastEventAt: marketFeed?.lastEventAt ?? null,
          cachedOrders: marketFeed?.data?.length ?? 0,
          updatedAt: marketFeed?.updatedAt ?? null,
          lastOrderAt: marketFeed?.lastOrderAt ?? null
        },
        notifications: notificationRun ?? { status: "not run yet" }
      }, 200, { "Cache-Control": "no-store" });
    }

    if (url.pathname === "/api/worldstate") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });

      try {
        const upstream = await fetch(WORLDSTATE_URL, {
          headers: { Accept: "application/json", "User-Agent": "CephalonVeyl-Companion/1.0" },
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

    if (url.pathname === "/api/market/push") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, { Allow: "POST" });
      const authorizedBySecret = env.MARKET_RELAY_TOKEN && matchesBearerToken(request, env.MARKET_RELAY_TOKEN);
      const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
      const authorizedByGithub = !authorizedBySecret && await githubActionsTokenIsValid(token);
      if (!authorizedBySecret && !authorizedByGithub) return json({ error: "Unauthorized" }, 401);
      const contentLength = Number(request.headers.get("Content-Length") || 0);
      if (contentLength > 512_000) return json({ error: "Payload is too large" }, 413);

      let payload;
      try {
        payload = await request.json();
      } catch {
        return json({ error: "Invalid JSON payload" }, 400);
      }
      if (!Array.isArray(payload?.orders) || payload.orders.length > 500) {
        return json({ error: "orders must be an array of at most 500 entries" }, 400);
      }

      const incoming = payload.orders
        .filter(order => order && typeof order.id === "string" && order.id.length <= 100)
        .filter(order => ["buy", "sell"].includes(order.type) && Number.isFinite(Number(order.platinum)) && Number(order.platinum) > 0)
        .filter(order => order.visible !== false && Number.isFinite(new Date(order.createdAt).getTime()))
        .map(order => ({
          id: order.id,
          type: order.type,
          platinum: Number(order.platinum),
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
        }));

      try {
        const response = await gatewayStub(env).fetch(new Request("https://gateway.internal/market-feed", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orders: incoming, connected: payload.connected })
        }));
        return new Response(response.body, {
          status: response.status,
          headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
        });
      } catch {
        return json({ error: "Market feed storage is temporarily unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/relics") {
      try {
        const asset = await env.ASSETS.fetch(new Request(new URL(RELICS_ASSET_PATH, url)));
        if (asset.ok) {
          const headers = new Headers(asset.headers);
          headers.set("Cache-Control", "public, max-age=21600, stale-while-revalidate=86400");
          headers.set("Access-Control-Allow-Origin", "*");
          return new Response(asset.body, { status: 200, headers });
        }
      } catch {
        // Fall through to the live drop-table source.
      }
      try {
        return await proxyJson(RELICS_URL, { cacheSeconds: 3600, headers: { "User-Agent": WFM_USER_AGENT } });
      } catch {
        return json({ error: "Relic reference data is temporarily unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/drops") {
      const item = normalizeDropQuery(url.searchParams.get("item"));
      if (!item) return json({ error: "A drop query between 2 and 80 characters is required" }, 400);
      try {
        const result = await searchDrops(item);
        return json(result, 200, {
          "Cache-Control": "public, max-age=600, stale-while-revalidate=1800",
          "Access-Control-Allow-Origin": "*"
        });
      } catch {
        return json({ error: "Drop data is temporarily unavailable" }, 502);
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

    if (url.pathname === "/api/market/top/queue") {
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
      if (!await relayRequestAuthorized(request, env)) return json({ error: "Unauthorized" }, 401);
      try {
        return await marketTopRequest(env, "/market-top/queue");
      } catch {
        return json({ error: "Live market orders are temporarily unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/market/top/result") {
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, { Allow: "POST" });
      if (!await relayRequestAuthorized(request, env)) return json({ error: "Unauthorized" }, 401);
      try {
        return await marketTopRequest(env, "/market-top/result", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: await request.text()
        });
      } catch {
        return json({ error: "Live market orders are temporarily unavailable" }, 502);
      }
    }

    if (request.method !== "GET" && url.pathname.startsWith("/api/")) {
      return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
    }

    if (url.pathname === "/api/market/top") {
      const slug = url.searchParams.get("slug") || "";
      if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) return json({ error: "A valid market item slug is required" }, 400);

      try {
        if (env.MARKET_RELAY_URL && env.MARKET_RELAY_TOKEN) {
          const relayUrl = `${env.MARKET_RELAY_URL.replace(/\/+$/, "")}/api/market/top?slug=${encodeURIComponent(slug)}`;
          return await proxyJson(relayUrl, { cacheSeconds: 30, headers: { Authorization: `Bearer ${env.MARKET_RELAY_TOKEN}` } });
        }
        return await marketTopRequest(env, `/market-top?slug=${encodeURIComponent(slug)}`);
      } catch {
        return json({ error: "Live market orders are temporarily unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/market/recent") {
      try {
        const recent = await createMarket(env).recentOrders();
        return json(recent, 200, { "Cache-Control": "public, max-age=10, stale-while-revalidate=20" });
      } catch {
        return json({ error: "Recent market listings are temporarily unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/riven-auctions") {
      const weapon = (url.searchParams.get("weapon") || "").toLowerCase();
      if (weapon && !/^[a-z0-9_]{1,60}$/.test(weapon)) return json({ error: "A valid weapon slug is required" }, 400);
      try {
        const auctions = await createMarket(env).rivenAuctions(weapon);
        return json({ auctions }, 200, { "Cache-Control": "public, max-age=60, stale-while-revalidate=120" });
      } catch {
        return json({ error: "Live riven auctions are temporarily unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/coda") {
      try {
        const response = await fetch("https://api.warframestat.us/weapons/search/coda", {
          headers: { Accept: "application/json", "User-Agent": WFM_USER_AGENT },
          signal: AbortSignal.timeout(8_000),
          cf: { cacheTtl: 3600, cacheEverything: true }
        });
        if (!response.ok) throw new Error(`Coda source responded with HTTP ${response.status}`);
        const weapons = await response.json();
        return json({ weapons, rotation: codaRotation() }, 200, { "Cache-Control": "public, max-age=3600, stale-while-revalidate=600" });
      } catch {
        const weapons = [...CODA_BATCHES.A, ...CODA_BATCHES.B].map(name => ({
          name,
          category: "Coda Weapon"
        }));
        return json(
          { weapons, rotation: codaRotation(), degraded: true },
          200,
          { "Cache-Control": "public, max-age=300, stale-while-revalidate=600" }
        );
      }
    }

    if (url.pathname === "/api/market/riven-weapons") {
      try {
        return json({ data: await createMarket(env).rivenWeapons() }, 200, { "Cache-Control": "public, max-age=21600, stale-while-revalidate=3600" });
      } catch {
        return json({ error: "Riven weapon reference data is temporarily unavailable" }, 502);
      }
    }

    if (url.pathname === "/api/market/riven-attributes") {
      try {
        return json({ data: await createMarket(env).rivenAttributes() }, 200, { "Cache-Control": "public, max-age=21600, stale-while-revalidate=3600" });
      } catch {
        return json({ error: "Riven attribute reference data is temporarily unavailable" }, 502);
      }
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(gatewayStub(env).fetch("https://gateway.internal/status"));
    ctx.waitUntil(dispatchNotifications(env)
      .then(result => console.log("notification dispatch completed", result))
      .catch(error => console.error("notification dispatch crashed", error)));
    if (env.CLAN_DB) {
      ctx.waitUntil((async () => {
        const { createSyncService } = await import("./sync.js");
        const svc = createSyncService(env.CLAN_DB);
        const result = await svc.processDueJobs({ limit: 5 });
        console.log("profile sync jobs processed", result);
      })().catch(error => console.error("profile sync jobs crashed", error)));
    }
  }
};

export { GatewayBot } from "./gateway.js";

function gatewayStub(env) {
  return env.GATEWAY.get(env.GATEWAY.idFromName("main"));
}
