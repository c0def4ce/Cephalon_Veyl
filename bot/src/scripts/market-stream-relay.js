import { createMarketClient } from "../modules/market/client.js";
import { startMarketStream } from "../modules/market/stream.js";
import { startTopOrderRelay } from "../modules/market/top-orders.js";

const token = process.env.MARKET_RELAY_TOKEN?.trim();
const pushUrl = process.env.MARKET_PUSH_URL?.trim() || "https://ordis-bot.c0def4ce.workers.dev/api/market/push";
const userAgent = "CephalonVeyl-Companion/0.4 (+https://ordis-bot.c0def4ce.workers.dev/)";
const oidcAudience = "https://ordis-bot.c0def4ce.workers.dev/api/market/push";
const oidcRequestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
const oidcRequestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
const hasGithubOidc = Boolean(oidcRequestUrl && oidcRequestToken);

if ((!token || token.length < 32) && !hasGithubOidc) {
  process.stderr.write("Run this relay from GitHub Actions with id-token permission, or set MARKET_RELAY_TOKEN.\n");
  process.exit(1);
}

if (!pushUrl.startsWith("https://")) {
  process.stderr.write("MARKET_PUSH_URL must use HTTPS.\n");
  process.exit(1);
}

let cachedOidcToken = null;
let cachedOidcExpiry = 0;
async function getGithubActionsToken() {
  if (cachedOidcToken && cachedOidcExpiry > Date.now() + 60_000) return cachedOidcToken;
  const endpoint = new URL(oidcRequestUrl);
  if (endpoint.protocol !== "https:" || endpoint.hostname !== "pipelines.actions.githubusercontent.com") {
    throw new Error("Unexpected GitHub Actions OIDC request endpoint");
  }
  endpoint.searchParams.set("audience", oidcAudience);
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${oidcRequestToken}`, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error(`GitHub Actions OIDC token request returned HTTP ${response.status}`);
  const body = await response.json();
  if (typeof body.value !== "string") throw new Error("GitHub Actions returned no OIDC token");
  const encodedClaims = body.value.split(".")[1];
  if (!encodedClaims) throw new Error("GitHub Actions returned a malformed OIDC token");
  const claims = JSON.parse(Buffer.from(encodedClaims, "base64url").toString("utf8"));
  cachedOidcToken = body.value;
  cachedOidcExpiry = Number(claims.exp) * 1000;
  return cachedOidcToken;
}

const logger = {
  info(message, fields = {}) {
    process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level: "info", message, ...fields })}\n`);
  },
  warn(message, fields = {}) {
    process.stderr.write(`${JSON.stringify({ time: new Date().toISOString(), level: "warn", message, ...fields })}\n`);
  }
};

const market = createMarketClient({ userAgent, logger });
const stream = startMarketStream({
  market,
  pushUrl,
  pushToken: token && token.length >= 32 ? token : null,
  getPushToken: hasGithubOidc ? getGithubActionsToken : null,
  logger
});
const quotes = startTopOrderRelay({
  market,
  baseUrl: pushUrl,
  pushToken: token && token.length >= 32 ? token : null,
  getPushToken: hasGithubOidc ? getGithubActionsToken : null,
  logger,
  userAgent
});

const maxRuntimeMs = Number(process.env.MARKET_STREAM_MAX_RUNTIME_MS || 0);
if (Number.isFinite(maxRuntimeMs) && maxRuntimeMs > 0) {
  setTimeout(() => {
    logger.info("Scheduled market-stream window ended");
    stream.close();
    quotes.close();
  }, maxRuntimeMs);
}

function shutdown() {
  stream.close();
  quotes.close();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
