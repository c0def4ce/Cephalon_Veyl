import { createContext } from "./core/context.js";
import { createClient } from "./core/client.js";
import { loadCommands } from "./core/command-loader.js";
import { loadEvents } from "./core/event-loader.js";
import { createLogger } from "./core/logger.js";
import { COMMANDS_DIR, EVENTS_DIR } from "./core/paths.js";
import { loadConfig } from "./config/index.js";
import { openDatabase } from "./database/index.js";
import { startMarketRelay } from "./modules/market/relay.js";

async function main() {
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel, secrets: [config.token] });
  const db = openDatabase(config.databasePath);
  const context = createContext({ config, logger, db });
  const marketRelay = startMarketRelay({
    market: context.services.market,
    token: config.marketRelayToken,
    host: config.marketRelayHost,
    port: config.marketRelayPort,
    logger
  });

  const client = createClient();
  client.commands = await loadCommands(COMMANDS_DIR);
  for (const event of await loadEvents(EVENTS_DIR)) {
    client[event.once ? "once" : "on"](event.name, (...args) => event.execute(context, ...args));
  }

  let shuttingDown = false;
  function shutdown(reason, exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Shutting down", { reason });
    try {
      client.destroy();
      marketRelay?.close();
      db.close();
    } catch (error) {
      logger.error("Error during shutdown", { error });
    }
    process.exit(exitCode);
  }

  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.on("uncaughtException", error => {
    logger.error("Uncaught exception", { error });
    shutdown("uncaughtException", 1);
  });
  process.on("unhandledRejection", reason => {
    logger.error("Unhandled rejection", { error: reason });
    shutdown("unhandledRejection", 1);
  });

  logger.info("Starting CEPHALON VEYL", { commands: client.commands.size });
  await client.login(config.token);
}

main().catch(error => {
  process.stderr.write(`${JSON.stringify({ time: new Date().toISOString(), level: "error", msg: "CEPHALON VEYL startup failed", error: error.message })}\n`);
  process.exit(1);
});
