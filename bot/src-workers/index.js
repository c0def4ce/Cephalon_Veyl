import { readVerifiedBody } from "./discord-verify.js";
import { findCommand } from "./commands/index.js";
import { interactionFollowUp } from "./discord.js";
import { handleDashboard } from "./dashboard.js";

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
    data = { content: "ORDIS could not complete that request." };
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

    if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/dashboard") || url.pathname.startsWith("/api/dashboard")) {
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

      return interactionJson({ type: 4, data: { content: "Unsupported interaction.", flags: 64 } });
    }

    if (url.pathname === "/health") {
      const gateway = await gatewayStub(env)
        .fetch("https://gateway.internal/status")
        .then(response => response.json())
        .catch(() => null);
      return json({ status: "ok", service: "ORDIS", worldStateSource: WORLDSTATE_URL, gateway }, 200, { "Cache-Control": "no-store" });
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
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(gatewayStub(env).fetch("https://gateway.internal/status"));
  }
};

export { GatewayBot } from "./gateway.js";

function gatewayStub(env) {
  return env.GATEWAY.get(env.GATEWAY.idFromName("main"));
}
