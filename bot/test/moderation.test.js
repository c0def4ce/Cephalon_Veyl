import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS_DIR } from "../src/core/paths.js";
import { loadCommands } from "../src/core/command-loader.js";
import { createLogger } from "../src/core/logger.js";
import { openDatabase } from "../src/database/index.js";
import { createContext } from "../src/core/context.js";
import { evaluateModeration, parseDuration, TIMEOUT_MAX_MS } from "../src/modules/moderation/policy.js";

const GUILD_A = "111111111111111111";
const GUILD_B = "222222222222222222";
const MOD = "333333333333333333";
const TARGET = "444444444444444444";
const BOT = "555555555555555555";
const OWNER = "666666666666666666";

function baseInput(overrides = {}) {
  return {
    moderatorId: MOD,
    moderatorTop: 10,
    moderatorHasPermission: true,
    botId: BOT,
    botTop: 20,
    botHasPermission: true,
    ownerId: OWNER,
    targetId: TARGET,
    targetTop: 5,
    ...overrides
  };
}

function silentLogger() {
  const sink = { write() {} };
  return createLogger({ level: "error", output: sink, errorOutput: sink });
}

test("parseDuration accepts short units and rejects bad input", () => {
  assert.equal(parseDuration("30s"), 30_000);
  assert.equal(parseDuration("10m"), 600_000);
  assert.equal(parseDuration(" 2H "), 7_200_000);
  assert.equal(parseDuration("3d"), 3 * 86_400_000);
  assert.equal(parseDuration("0m"), null);
  assert.equal(parseDuration("ten minutes"), null);
  assert.equal(parseDuration("10"), null);
  assert.equal(parseDuration("1w"), null);
  assert.ok(parseDuration("28d") <= TIMEOUT_MAX_MS);
});

test("policy requires moderator permission and bot permission", () => {
  assert.equal(evaluateModeration(baseInput({ moderatorHasPermission: false })).ok, false);
  assert.match(evaluateModeration(baseInput({ botHasPermission: false })).message, /CEPHALON VEYL lacks/);
  assert.equal(evaluateModeration(baseInput({ botHasPermission: null })).ok, true);
});

test("policy blocks self, bot, and owner targets", () => {
  assert.match(evaluateModeration(baseInput({ targetId: MOD })).message, /yourself/);
  assert.match(evaluateModeration(baseInput({ targetId: BOT })).message, /itself/);
  assert.match(evaluateModeration(baseInput({ targetId: OWNER })).message, /owner/);
});

test("policy enforces role hierarchy for moderator and bot", () => {
  assert.match(evaluateModeration(baseInput({ moderatorTop: 5, targetTop: 5 })).message, /Your highest role/);
  assert.match(evaluateModeration(baseInput({ moderatorTop: 4, targetTop: 5 })).message, /Your highest role/);
  assert.match(evaluateModeration(baseInput({ botTop: 5, targetTop: 5 })).message, /CEPHALON VEYL's highest role/);
  assert.equal(evaluateModeration(baseInput({ moderatorTop: 6, botTop: 6, targetTop: 5 })).ok, true);
});

test("server owner bypasses the moderator hierarchy but not the bot hierarchy", () => {
  assert.equal(evaluateModeration(baseInput({ moderatorId: OWNER, moderatorTop: 0, targetTop: 50 })).ok, false);
  assert.equal(evaluateModeration(baseInput({ moderatorId: OWNER, moderatorTop: 0, targetTop: 5 })).ok, true);
});

test("non-members pass the hierarchy check but still need bot permission", () => {
  assert.equal(evaluateModeration(baseInput({ targetTop: null, botTop: 0 })).ok, true);
});

test("moderation cases are numbered per server", () => {
  const db = openDatabase(":memory:");
  const { repositories } = createContext({ config: {}, logger: silentLogger(), db });
  repositories.guilds.upsertGuild({ id: GUILD_A, name: "A" });
  repositories.guilds.upsertGuild({ id: GUILD_B, name: "B" });
  const moderation = repositories.moderation;

  assert.equal(moderation.addCase({ guildId: GUILD_A, action: "kick", targetId: TARGET, moderatorId: MOD }), 1);
  assert.equal(moderation.addCase({ guildId: GUILD_A, action: "ban", targetId: TARGET, moderatorId: MOD, details: { deleteDays: 1 } }), 2);
  assert.equal(moderation.addCase({ guildId: GUILD_B, action: "kick", targetId: TARGET, moderatorId: MOD }), 1);

  assert.deepEqual(moderation.listCasesForTarget(GUILD_A, TARGET).map(c => c.action), ["ban", "kick"]);
  assert.equal(moderation.listCasesForTarget(GUILD_B, TARGET).length, 1);
  db.close();
});

test("warnings can be added, counted and cleared without touching other servers", () => {
  const db = openDatabase(":memory:");
  const { repositories } = createContext({ config: {}, logger: silentLogger(), db });
  repositories.guilds.upsertGuild({ id: GUILD_A, name: "A" });
  repositories.guilds.upsertGuild({ id: GUILD_B, name: "B" });
  const moderation = repositories.moderation;

  moderation.addWarning({ guildId: GUILD_A, userId: TARGET, moderatorId: MOD, reason: "spam" });
  moderation.addWarning({ guildId: GUILD_A, userId: TARGET, moderatorId: MOD, reason: "caps" });
  moderation.addWarning({ guildId: GUILD_B, userId: TARGET, moderatorId: MOD, reason: "other server" });

  assert.equal(moderation.countActiveWarnings(GUILD_A, TARGET), 2);
  assert.deepEqual(moderation.listActiveWarnings(GUILD_A, TARGET).map(w => w.reason), ["caps", "spam"]);

  assert.equal(moderation.clearActiveWarnings(GUILD_A, TARGET), 2);
  assert.equal(moderation.countActiveWarnings(GUILD_A, TARGET), 0);
  assert.equal(moderation.countActiveWarnings(GUILD_B, TARGET), 1);
  assert.equal(moderation.clearActiveWarnings(GUILD_A, TARGET), 0);
  db.close();
});

test("all moderation commands are registered with restrictive defaults", async () => {
  const commands = await loadCommands(COMMANDS_DIR);
  const expected = [
    "warn", "warnings", "clearwarnings", "mute", "unmute", "kick", "ban", "unban",
    "timeout", "untimeout", "purge", "slowmode", "lock", "unlock"
  ];
  for (const name of expected) {
    const command = commands.get(name);
    assert.ok(command, `missing command: ${name}`);
    assert.equal(command.module, "moderation", name);
    const json = command.data.toJSON();
    assert.ok(json.default_member_permissions !== null && json.default_member_permissions !== undefined, `no default permissions: ${name}`);
    assert.deepEqual(json.contexts, [0], `not guild-only: ${name}`);
  }
});
