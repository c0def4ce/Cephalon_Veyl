import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClanStore } from "../src-workers/clan.js";
import { clanCommands } from "../src-workers/commands/clan.js";

const migrations = ["0001_clan_management.sql","0005_link_account_id.sql"].map(file => fs.readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
const GUILD = "111111111111111111";
const USER = "222222222222222222";
const OFFICER = "333333333333333333";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec(`INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default) VALUES ('${GUILD}','member','Member',10,1)`);
  db.exec(`INSERT INTO clan_permissions (guild_id,rank_key,permission_key,allowed) VALUES ('${GUILD}','member','clan.manage_members',1)`);
  db.exec(`INSERT INTO clan_members (guild_id,discord_user_id,rank_key,status) VALUES ('${GUILD}','${OFFICER}','member','verified')`);
  return db;
}

test("createApplication records open application with audit and rejects duplicate open", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  const first = await store.createApplication(GUILD, USER, { warframeIgn: "Tenno Two", platform: "pc", note: "hi" });
  assert.equal(first.ok, true);
  const dup = await store.createApplication(GUILD, USER, {});
  assert.equal(dup.ok, false);
  assert.equal(dup.error, "open_exists");
  const row = db.prepare("SELECT * FROM clan_applications WHERE guild_id=? AND discord_user_id=?").get(GUILD, USER);
  assert.equal(row.status, "open");
  assert.equal(row.warframe_ign, "Tenno Two");
  assert.equal(JSON.parse(row.answers_json).note, "hi");
  const audited = db.prepare("SELECT action FROM clan_audit_log WHERE guild_id=? AND target_discord_user_id=? ORDER BY id DESC LIMIT 1").get(GUILD, USER);
  assert.equal(audited.action, "application.created");
});

test("reviewApplication approves, stores reviewer/note and blocks self-review", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  const created = await store.createApplication(GUILD, USER, { platform: "pc" });
  const self = await store.reviewApplication(GUILD, USER, { applicationId: created.application.id, action: "approve" });
  assert.equal(self.ok, false);
  assert.equal(self.error, "self_review");
  const approved = await store.reviewApplication(GUILD, OFFICER, { applicationId: created.application.id, action: "approve", reason: "vetted" });
  assert.equal(approved.ok, true);
  const row = db.prepare("SELECT * FROM clan_applications WHERE id=?").get(created.application.id);
  assert.equal(row.status, "approved");
  assert.equal(row.review_note, "vetted");
  assert.equal(row.reviewed_by_discord_user_id, OFFICER);
  assert.ok(row.resolved_at);
  const audited = db.prepare("SELECT action FROM clan_audit_log WHERE guild_id=? AND target_discord_user_id=? ORDER BY id DESC LIMIT 1").get(GUILD, USER);
  assert.equal(audited.action, "application.approved");
});

test("reviewApplication rejects and listApplications filters correctly", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  const one = await store.createApplication(GUILD, USER, { warframeIgn: "Tenno Two" });
  await store.reviewApplication(GUILD, OFFICER, { applicationId: one.application.id, action: "reject", reason: "incomplete" });
  const two = await store.createApplication(GUILD, "444444444444444444", {});
  assert.equal(two.ok, true);
  const open = await store.listApplications(GUILD, { status: "open" });
  const rejected = await store.listApplications(GUILD, { status: "rejected" });
  const all = await store.listApplications(GUILD, { status: "all" });
  assert.equal(open.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(all.length, 2);
  assert.equal(rejected[0].reviewNote, "incomplete");
});

test("clan command definitions include apply and applications subcommands", () => {
  const names = clanCommands[0].definition.options.map(o => o.name);
  assert.ok(names.includes("apply"));
  assert.ok(names.includes("applications"));
});
