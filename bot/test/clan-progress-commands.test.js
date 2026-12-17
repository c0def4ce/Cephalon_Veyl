import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClanStore } from "../src-workers/clan.js";
import { clanCommands } from "../src-workers/commands/clan.js";

const migrationsDir = new URL("../migrations/", import.meta.url);
const migrations = ["0001_clan_management.sql", "0002_clan_progress.sql", "0005_link_account_id.sql"]
  .map(file => fs.readFileSync(new URL(file, migrationsDir), "utf8"));
const GUILD = "g1";
const USER = "u1";
const OFFICER = "officer1";
const command = clanCommands[0];

function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec("INSERT INTO clan_members (guild_id,discord_user_id,status) VALUES ('g1','officer1','verified')");
  return db;
}

async function createVerifiedLink(db) {
  const store = createClanStore(db);
  const created = await store.createLinkChallenge(GUILD, USER, { warframeIgn: "Tenno One", platform: "pc" });
  assert.equal(created.ok, true);
  const verified = await store.verifyLinkChallenge(GUILD, OFFICER, {
    targetDiscordUserId: USER,
    observedIgn: "Tenno One",
    observedPlatform: "pc"
  });
  assert.equal(verified.ok, true);
  return store;
}

function interaction(subName, options = [], { actor = USER, permissions = "0" } = {}) {
  return {
    guild_id: GUILD,
    member: { user: { id: actor }, permissions },
    data: { options: [{ type: 1, name: subName, options }] }
  };
}

async function run(subName, options, env, actorOptions) {
  return await command.execute(interaction(subName, options, actorOptions), env);
}

test("clan command exposes officer-managed progress subcommands", () => {
  const names = command.definition.options.map(option => option.name);
  for (const name of ["progress", "progress-goal", "progress-stat", "progress-clear"]) {
    assert.ok(names.includes(name), `clan should expose ${name}`);
  }
});

test("members can view their own server-side progress but cannot write it", async () => {
  const db = makeDb();
  await createVerifiedLink(db);
  const env = { CLAN_DB: db };

  const denied = await run("progress-goal", [
    { name: "member", value: USER },
    { name: "item", value: "Fulmin Prime" },
    { name: "category", value: "Primary" },
    { name: "mastered", value: false }
  ], env);
  assert.equal(denied.embeds[0].title, "CEPHALON VEYL // SYSTEM FAULT");
  assert.match(denied.embeds[0].description, /permission/i);

  const stored = createClanStore(db);
  await stored.setProgressGoal(GUILD, OFFICER, USER, { name: "Fulmin Prime", category: "Primary", mastered: false });
  await stored.setProgressStat(GUILD, OFFICER, USER, { metric: "mastery_rank", value: "18" });

  const view = await run("progress", [], env);
  assert.equal(view.embeds[0].title, "CLAN PROGRESS // SERVER RECORD");
  assert.match(JSON.stringify(view.embeds[0]), /Tenno One/);
  assert.match(JSON.stringify(view.embeds[0]), /Fulmin Prime/);
  assert.match(JSON.stringify(view.embeds[0]), /Mastery Rank/);
});

test("officers can record and clear progress through slash commands", async () => {
  const db = makeDb();
  await createVerifiedLink(db);
  const env = { CLAN_DB: db };
  const officer = { actor: OFFICER, permissions: "8" };

  const goal = await run("progress-goal", [
    { name: "member", value: USER },
    { name: "item", value: "Fulmin Prime" },
    { name: "category", value: "Primary" },
    { name: "mastered", value: true }
  ], env, officer);
  assert.equal(goal.embeds[0].title, "CLAN PROGRESS // GOAL SAVED");
  assert.match(JSON.stringify(goal.embeds[0]), /Fulmin Prime/);

  const stat = await run("progress-stat", [
    { name: "member", value: USER },
    { name: "metric", value: "mastery_rank" },
    { name: "value", value: "18" }
  ], env, officer);
  assert.equal(stat.embeds[0].title, "CLAN PROGRESS // STAT SAVED");

  const cleared = await run("progress-clear", [
    { name: "member", value: USER },
    { name: "entry", value: "Fulmin Prime" },
    { name: "kind", value: "goal" }
  ], env, officer);
  assert.equal(cleared.embeds[0].title, "CLAN PROGRESS // ENTRY CLEARED");

  const view = await run("progress", [{ name: "member", value: USER }], env, officer);
  assert.match(JSON.stringify(view.embeds[0]), /Mastery Rank/);
  assert.doesNotMatch(JSON.stringify(view.embeds[0]), /Fulmin Prime/);
});
