import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClanStore } from "../src-workers/clan.js";

const migrationsDir = new URL("../migrations/", import.meta.url);
const migrations = ["0001_clan_management.sql", "0002_clan_progress.sql", "0003_clan_profile_sync.sql", "0004_loadout_verification.sql"]
  .map(file => fs.readFileSync(new URL(file, migrationsDir), "utf8"));
const GUILD = "g1";
const USER = "u1";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  return db;
}

test("loadout code verification links account from minimal proof", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  const created = await store.createLoadoutVerification(GUILD, USER, { platform: "pc" });
  assert.equal(created.ok, true);
  assert.match(created.code, /^VEYL-/);

  const bad = await store.verifyLoadoutCode(GUILD, USER, {
    accountId: "acct-123",
    platform: "pc",
    displayName: "Tenno One",
    loadoutNames: ["My Loadout"]
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, "code_not_found");

  const ok = await store.verifyLoadoutCode(GUILD, USER, {
    accountId: "acct-123",
    platform: "pc",
    displayName: "Tenno One",
    loadoutNames: ["Main", `Loadout ${created.code}`]
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.linked.warframeIgn, "Tenno One");
  assert.equal(ok.linked.method, "loadout_name_code");

  const account = db.prepare("SELECT status,verification_method FROM warframe_accounts WHERE guild_id='g1' AND discord_user_id='u1' AND status='linked'").get();
  assert.equal(account.status, "linked");
  assert.equal(account.verification_method, "loadout_name_code");
});

test("loadout verification does not store raw user-data JSON", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  const created = await store.createLoadoutVerification(GUILD, USER, { platform: "pc" });
  await store.verifyLoadoutCode(GUILD, USER, {
    accountId: "acct-123",
    platform: "pc",
    displayName: "Tenno One",
    loadoutNames: [created.code]
  });
  const row = db.prepare("SELECT verified_profile_name, verified_loadout_name FROM clan_loadout_verifications WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(row.verified_profile_name, "Tenno One");
  assert.equal(row.verified_loadout_name, created.code);
  // schema has no raw_json column by design
  const cols = db.prepare("PRAGMA table_info(clan_loadout_verifications)").all().map(c => c.name);
  assert.ok(!cols.includes("raw_json"));
  assert.ok(!cols.includes("user_data_json"));
});
