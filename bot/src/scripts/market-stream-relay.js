import { createMarketClient } from "../modules/market/client.js";
import { startMarketStream } from "../modules/market/stream.js";

const token = process.env.MARKET_RELAY_TOKEN?.trim();
const pushUrl = process.env.MARKET_PUSH_URL?.trim() || "https://ordis-bot.c0def4ce.workers.dev/api/market/push";
const userAgent = "ORDIS-Companion/0.4 (+https://ordis-bot.c0def4ce.workers.dev/)";

if (!token || token.length < 32) {
  process.stderr.write("Set MARKET_RELAY_TOKEN (32+ characters) in this process environment.\n");
  process.exit(1);
}

if (!pushUrl.startsWith("https://")) {
  process.stderr.write("MARKET_PUSH_URL must use HTTPS.\n");
  process.exit(1);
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
const stream = startMarketStream({ market, pushUrl, pushToken: token, logger });

function shutdown() {
  stream.close();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
