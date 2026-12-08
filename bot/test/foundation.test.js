import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { COMMANDS_DIR, EVENTS_DIR } from "../src/core/paths.js";
import { loadConfig } from "../src/config/index.js";
import { createLogger } from "../src/core/logger.js";
import { openDatabase } from "../src/database/index.js";
import { createContext } from "../src/core/context.js";
import { loadCommands } from "../src/core/command-loader.js";
import { loadEvents } from "../src/core/event-loader.js";

const VALID_ENV = { DISCORD_TOKEN: "test-token-value", DISCORD_CLIENT_ID: "12345678901234567" };

function sink() {
  const lines = [];
  return { lines, write: text => lines.push(text) };
}

test("config requires token and client ID without echoing the token", () => {
  assert.throws(() => loadConfig({ DISCORD_TOKEN: "super-secret-token" }), error => {
    assert.match(error.message, /DISCORD_CLIENT_ID/);
    assert.doesNotMatch(error.message, /super-secret-token/);
    return true;
  });
});

test("config validates snowflakes and log level and applies defaults", () => {
  assert.throws(() => loadConfig({ ...VALID_ENV, DISCORD_CLIENT_ID: "abc" }), /numeric Discord ID/);
  assert.throws(() => loadConfig({ ...VALID_ENV, LOG_LEVEL: "loud" }), /LOG_LEVEL/);
  const config = loadConfig(VALID_ENV);
  assert.equal(config.guildId, null);
  assert.equal(config.logLevel, "info");
  assert.equal(config.databasePath, "data/ordis.sqlite");
  assert.throws(() => { config.token = "x"; }, TypeError);
});

test("logger emits JSON, filters by level and redacts secrets", () => {
  const out = sink();
  const err = sink();
  const logger = createLogger({ level: "info", secrets: ["hunter2-token"], output: out, errorOutput: err, now: () => new Date("2026-01-01T00:00:00Z") });
  logger.debug("hidden");
  logger.info("connected with hunter2-token", { guildId: "1" });
  logger.error("failed", { error: new Error("boom hunter2-token") });
  assert.equal(out.lines.length, 1);
  assert.equal(err.lines.length, 1);
  const info = JSON.parse(out.lines[0]);
  assert.equal(info.level, "info");
  assert.equal(info.msg, "connected with [REDACTED]");
  assert.doesNotMatch(err.lines[0], /hunter2-token/);
  assert.equal(JSON.parse(err.lines[0]).error.message, "boom [REDACTED]");
});

test("migrations apply once and are recorded", () => {
  const db = openDatabase(":memory:");
  const rows = db.prepare("SELECT id, name FROM schema_migrations").all();
  assert.deepEqual(rows.map(r => r.name), ["foundation", "moderation", "market", "riven"]);
  db.close();
});

test("guild settings are isolated per server", () => {
  const db = openDatabase(":memory:");
  const { repositories } = createContext({ config: {}, logger: createLogger({ level: "error", output: sink(), errorOutput: sink() }), db });
  repositories.guilds.upsertGuild({ id: "111111111111111111", name: "Alpha" });
  repositories.guilds.upsertGuild({ id: "222222222222222222", name: "Beta" });
  repositories.guilds.setSetting("111111111111111111", "log.channel", { channelId: "9" });
  assert.deepEqual(repositories.guilds.getSetting("111111111111111111", "log.channel"), { channelId: "9" });
  assert.equal(repositories.guilds.getSetting("222222222222222222", "log.channel"), null);
  assert.throws(() => repositories.guilds.setSetting("999999999999999999", "x", 1));
  repositories.guilds.markGuildLeft("111111111111111111");
  assert.notEqual(repositories.guilds.findGuild("111111111111111111").left_at, null);
  db.close();
});

test("command and event modules load and validate", async () => {
  const commands = await loadCommands(COMMANDS_DIR);
  assert.ok(commands.has("ping"));
  const events = await loadEvents(EVENTS_DIR);
  assert.deepEqual(events.map(e => e.name).sort(), ["clientReady", "guildCreate", "guildDelete", "interactionCreate"]);
  assert.ok(path.isAbsolute(COMMANDS_DIR));
});
