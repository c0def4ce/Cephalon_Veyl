import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClanStore } from "../src-workers/clan.js";

const migrations = ["0001_clan_management.sql","0005_link_account_id.sql"].map(file => fs.readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));

function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  return db;
}

function seed(db) {
  db.exec("INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default,discord_role_id) VALUES ('g1','member','Member',10,1,'role-member')");
  db.exec("INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default,discord_role_id) VALUES ('g1','officer','Officer',50,0,'role-officer')");
  db.exec("INSERT INTO clan_permissions (guild_id,rank_key,permission_key,allowed) VALUES ('g1','officer','clan.verify',1)");
  db.exec("INSERT INTO clan_permissions (guild_id,rank_key,permission_key,allowed) VALUES ('g1','officer','clan.manage_members',1)");
  db.exec("INSERT INTO clan_members (guild_id,discord_user_id,rank_key,status) VALUES ('g1','off1','officer','verified')");
  db.exec("INSERT INTO clan_members (guild_id,discord_user_id,rank_key,status) VALUES ('g1','u1','member','verified')");
  db.exec("INSERT INTO warframe_accounts (guild_id,discord_user_id,warframe_ign,warframe_ign_normalized,platform,status,verification_method,verified_by_discord_user_id) VALUES ('g1','u1','Tenno One','tenno one','pc','linked','in_game_clan_chat_challenge','off1')");
}

test("rank upsert/list/permission", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  const up = await store.upsertRank("g1", { key: "leader", name: "Leader", position: 100, discordRoleId: "rL", isDefault: false });
  assert.equal(up.ok, true);
  await store.setRankPermission("g1", "leader", "clan.manage_ranks", true);
  const ranks = await store.listRanks("g1");
  assert.equal(ranks.length, 1);
  assert.equal(ranks[0].rank_key, "leader");
  const perms = await store.listRankPermissions("g1", "leader");
  assert.deepEqual(perms.map(p=>({permission_key:p.permission_key, allowed:p.allowed})), [{ permission_key: "clan.manage_ranks", allowed: 1 }]);
});

test("roster and member lookup are guild-scoped", async () => {
  const db = makeDb(); seed(db);
  const store = createClanStore(db);
  const roster = await store.listMembers("g1", { limit: 10 });
  assert.equal(roster.length, 2);
  const m = await store.getMember("g1", "u1");
  assert.equal(m.warframe_ign, "Tenno One");
  assert.equal(m.rank_name, "Member");
  const other = await store.getMember("g2", "u1");
  assert.equal(other ?? null, null);
});

test("setMemberRank updates rank and audits", async () => {
  const db = makeDb(); seed(db);
  const store = createClanStore(db);
  const res = await store.setMemberRank("g1", "off1", "u1", "officer");
  assert.equal(res.ok, true);
  assert.equal(res.member.rank_key, "officer");
  const audit = db.prepare("SELECT action, details_json FROM clan_audit_log WHERE action='clan.rank_changed'").get();
  assert.ok(audit);
  const details = JSON.parse(audit.details_json);
  assert.equal(details.rankKey, "officer");
  assert.equal(details.previousRankKey, "member");
});

test("suspend/reinstate update status and audit", async () => {
  const db = makeDb(); seed(db);
  const store = createClanStore(db);
  const s = await store.suspendMember("g1", "off1", "u1", "inactive");
  assert.equal(s.ok, true);
  assert.equal(s.member.status, "suspended");
  const r = await store.reinstateMember("g1", "off1", "u1", "back");
  assert.equal(r.ok, true);
  assert.equal(r.member.status, "verified");
  const actions = db.prepare("SELECT action FROM clan_audit_log WHERE target_discord_user_id='u1' ORDER BY id").all().map(x=>x.action);
  assert.deepEqual(actions, ["clan.member_suspended","clan.member_reinstated"]);
});

test("remove marks member removed, unlinks warframe account, and audits (no Warframe kick claim)", async () => {
  const db = makeDb(); seed(db);
  const store = createClanStore(db);
  const res = await store.removeMember("g1", "off1", "u1", "left server");
  assert.equal(res.ok, true);
  assert.equal(res.member.status, "removed");
  assert.equal(res.member.rank_key, null);
  const acct = db.prepare("SELECT status, unlinked_by_discord_user_id, unlink_reason FROM warframe_accounts WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(acct.status, "unlinked");
  assert.equal(acct.unlinked_by_discord_user_id, "off1");
  assert.equal(acct.unlink_reason, "left server");
  const audit = db.prepare("SELECT action, details_json FROM clan_audit_log WHERE action='clan.member_removed'").get();
  assert.ok(audit);
  const details = JSON.parse(audit.details_json);
  assert.equal(details.previousRankKey, "member");
});

test("hasClanPermission reflects rank permissions", async () => {
  const db = makeDb(); seed(db);
  const store = createClanStore(db);
  assert.equal(await store.hasClanPermission("g1","off1","clan.verify"), true);
  assert.equal(await store.hasClanPermission("g1","u1","clan.verify"), false);
  assert.equal(await store.hasClanPermission("g1","u1","clan.manage_members"), false);
});
