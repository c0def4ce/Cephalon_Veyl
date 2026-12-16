import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClanStore } from "../src-workers/clan.js";

const migrationsDir = new URL("../migrations/", import.meta.url);
const migrations = ["0001_clan_management.sql", "0002_clan_progress.sql", "0005_link_account_id.sql"]
  .map(file => fs.readFileSync(new URL(file, migrationsDir), "utf8"));
const GUILD = "g1";
const USER = "u1";
const OFFICER = "officer1";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec("INSERT INTO clan_members (guild_id,discord_user_id,status) VALUES ('g1','officer1','verified')");
  return db;
}

async function createVerifiedLink(store) {
  const created = await store.createLinkChallenge(GUILD, USER, { warframeIgn: "Tenno One", platform: "pc" });
  assert.equal(created.ok, true);
  const verified = await store.verifyLinkChallenge(GUILD, OFFICER, {
    targetDiscordUserId: USER,
    observedIgn: "Tenno One",
    observedPlatform: "pc"
  });
  assert.equal(verified.ok, true);
}

test("progress writes require an active officer-witnessed Warframe link", async () => {
  const store = createClanStore(makeDb());

  const goal = await store.setProgressGoal(GUILD, OFFICER, USER, { name: "Fulmin Prime" });
  assert.equal(goal.ok, false);
  assert.equal(goal.error, "not_linked");

  const stat = await store.setProgressStat(GUILD, OFFICER, USER, { metric: "mastery_rank", value: "18" });
  assert.equal(stat.ok, false);
  assert.equal(stat.error, "not_linked");

  const view = await store.getProgress(GUILD, USER);
  assert.equal(view.ok, false);
  assert.equal(view.error, "not_linked");
});

test("officers can record goals and stats against the verified identity", async () => {
  const store = createClanStore(makeDb());
  await createVerifiedLink(store);

  const goal = await store.setProgressGoal(GUILD, OFFICER, USER, { name: "Fulmin Prime", category: "Primary", mastered: false });
  assert.equal(goal.ok, true);
  assert.equal(goal.entry.label, "Fulmin Prime");
  assert.equal(goal.entry.mastered, false);

  const stat = await store.setProgressStat(GUILD, OFFICER, USER, { metric: "mastery_rank", value: "18" });
  assert.equal(stat.ok, true);
  assert.equal(stat.entry.key, "mastery_rank");

  const view = await store.getProgress(GUILD, USER);
  assert.equal(view.ok, true);
  assert.equal(view.account.warframeIgn, "Tenno One");
  assert.equal(view.stats.mastery_rank.value, "18");
  assert.equal(view.goals.length, 1);
  assert.equal(view.summary.total, 1);
  assert.equal(view.summary.mastered, 0);
});

test("updating and clearing progress entries are audited", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  await createVerifiedLink(store);

  await store.setProgressGoal(GUILD, OFFICER, USER, { name: "Fulmin Prime", category: "Primary", mastered: false });
  const updated = await store.setProgressGoal(GUILD, OFFICER, USER, { name: "Fulmin Prime", category: "Primary", mastered: true });
  assert.equal(updated.ok, true);
  assert.equal(updated.entry.mastered, true);

  const view = await store.getProgress(GUILD, USER);
  assert.equal(view.goals.length, 1);
  assert.equal(view.summary.mastered, 1);

  const cleared = await store.clearProgressEntry(GUILD, OFFICER, USER, { kind: "goal", name: "Fulmin Prime" });
  assert.equal(cleared.ok, true);
  const empty = await store.getProgress(GUILD, USER);
  assert.equal(empty.goals.length, 0);

  const audit = db.prepare("SELECT action,details_json FROM clan_audit_log WHERE action LIKE 'progress.%' ORDER BY id DESC LIMIT 3").all();
  assert.ok(audit.some(row => row.action === "progress.goal_set"));
  assert.ok(audit.some(row => row.action === "progress.entry_cleared"));
  const updateAudit = audit.find(row => {
    const details = JSON.parse(row.details_json);
    return row.action === "progress.goal_set" && details.previous?.mastered === false;
  });
  assert.ok(updateAudit, "goal update should record its previous mastered state");
});
