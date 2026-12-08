import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS_DIR } from "../src/core/paths.js";
import { loadCommands } from "../src/core/command-loader.js";
import { createLogger } from "../src/core/logger.js";
import { openDatabase } from "../src/database/index.js";
import { createContext } from "../src/core/context.js";
import { discordTimestamp, formatDuration, truncate } from "../src/core/format.js";
import { getLogChannelId, setLogChannelId } from "../src/core/guild-settings.js";
import { groupCommandsByModule } from "../src/commands/utility/help.js";

function silentLogger() {
  const sink = { write() {} };
  return createLogger({ level: "error", output: sink, errorOutput: sink });
}

function collectOptionDescriptions(options = [], out = []) {
  for (const option of options) {
    out.push(option.description);
    collectOptionDescriptions(option.options, out);
  }
  return out;
}

test("every command meets Discord name and description limits", async () => {
  const commands = await loadCommands(COMMANDS_DIR);
  for (const command of commands.values()) {
    const json = command.data.toJSON();
    assert.match(json.name, /^[\w-]{1,32}$/, `invalid name: ${json.name}`);
    assert.ok(json.description.length >= 1 && json.description.length <= 100, `description length: ${json.name}`);
    for (const description of collectOptionDescriptions(json.options)) {
      assert.ok(description.length >= 1 && description.length <= 100, `option description length: ${json.name}`);
    }
  }
});

test("Stage 2 commands are registered under their modules", async () => {
  const commands = await loadCommands(COMMANDS_DIR);
  const expected = {
    ping: "utility",
    serverinfo: "utility",
    userinfo: "utility",
    avatar: "utility",
    roleinfo: "utility",
    channelinfo: "utility",
    botinfo: "utility",
    help: "utility",
    config: "admin"
  };
  for (const [name, moduleName] of Object.entries(expected)) {
    assert.equal(commands.get(name)?.module, moduleName, name);
  }
});

test("config is restricted to Manage Server by default and guild-only", async () => {
  const commands = await loadCommands(COMMANDS_DIR);
  const json = commands.get("config").data.toJSON();
  assert.equal(json.default_member_permissions, String(1n << 5n));
  assert.deepEqual(json.contexts, [0]);
});

test("help groups commands by module in sorted order", () => {
  const commands = new Map([
    ["help", { module: "utility", data: { name: "help", description: "List commands." } }],
    ["config", { module: "admin", data: { name: "config", description: "Settings." } }],
    ["ping", { module: "utility", data: { name: "ping", description: "Latency." } }]
  ]);
  const groups = groupCommandsByModule(commands);
  assert.deepEqual(groups.map(([name]) => name), ["admin", "utility"]);
  assert.deepEqual(groups[1][1], ["`/help` — List commands.", "`/ping` — Latency."]);
});

test("discord timestamps and durations format correctly", () => {
  assert.equal(discordTimestamp(new Date(1700000000000)), "<t:1700000000:F>");
  assert.equal(discordTimestamp(new Date(1700000000000), "R"), "<t:1700000000:R>");
  assert.equal(formatDuration(0), "0s");
  assert.equal(formatDuration(3_725_000), "1h 2m 5s");
  assert.equal(formatDuration(90_061_000), "1d 1h 1m 1s");
  assert.equal(formatDuration(-1), "Unknown");
  assert.equal(truncate("abcdef", 4), "abc…");
});

test("moderation log channel is stored per server", () => {
  const db = openDatabase(":memory:");
  const { repositories } = createContext({ config: {}, logger: silentLogger(), db });
  repositories.guilds.upsertGuild({ id: "111111111111111111", name: "Alpha" });
  repositories.guilds.upsertGuild({ id: "222222222222222222", name: "Beta" });

  assert.equal(getLogChannelId(repositories.guilds, "111111111111111111"), null);
  setLogChannelId(repositories.guilds, "111111111111111111", "333333333333333333");
  assert.equal(getLogChannelId(repositories.guilds, "111111111111111111"), "333333333333333333");
  assert.equal(getLogChannelId(repositories.guilds, "222222222222222222"), null);

  setLogChannelId(repositories.guilds, "111111111111111111", null);
  assert.equal(getLogChannelId(repositories.guilds, "111111111111111111"), null);
  db.close();
});
