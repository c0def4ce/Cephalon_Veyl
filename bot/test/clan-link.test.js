import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClanStore, generateChallengeCode, sha256Hex, normalizeIgn } from "../src-workers/clan.js";

const migrations = ["0001_clan_management.sql","0005_link_account_id.sql"].map(file => fs.readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));

function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec("INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default) VALUES ('g1','member','Member',10,1)");
  db.exec("INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default) VALUES ('g1','officer','Officer',50,0)");
  db.exec("INSERT INTO clan_permissions (guild_id,rank_key,permission_key,allowed) VALUES ('g1','officer','clan.verify',1)");
  db.exec("INSERT INTO clan_members (guild_id,discord_user_id,rank_key,status) VALUES ('g1','officer1','officer','verified')");
  return db;
}

test("generateChallengeCode is random-looking and formatted", () => {
  const a = generateChallengeCode();
  const b = generateChallengeCode();
  assert.match(a, /^VEYL-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.match(b, /^VEYL-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.notEqual(a, b);
});

test("sha256Hex hashes deterministically", async () => {
  const h1 = await sha256Hex("VEYL-ABCD-EFGH");
  const h2 = await sha256Hex("VEYL-ABCD-EFGH");
  assert.equal(h1, h2);
  assert.match(h1, /^[a-f0-9]{64}$/);
});

test("link start creates pending challenge with hashed code and 15-min expiry", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  const before = Date.now();
  const res = await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });
  assert.equal(res.ok, true);
  assert.equal(res.challenge.warframeIgn, "Tenno One");
  assert.equal(res.challenge.platform, "pc");
  assert.match(res.code, /^VEYL-/);
  const expires = new Date(res.expiresAt).getTime();
  assert.ok(expires >= before + 14 * 60 * 1000);
  assert.ok(expires <= before + 16 * 60 * 1000);

  // plaintext code is not stored
  const row = db.prepare("SELECT challenge_code_hash FROM link_challenges WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.notEqual(row.challenge_code_hash, res.code);
  assert.equal(row.challenge_code_hash, await sha256Hex(res.code));
});

test("link status reports pending and linked states", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });
  const pending = await store.getLinkStatus("g1", "u1");
  assert.equal(pending.pending.warframeIgn, "Tenno One");
  assert.equal(pending.linked ?? null, null);

  await store.verifyLinkChallenge("g1", "officer1", { targetDiscordUserId: "u1", observedIgn: "Tenno One", observedPlatform: "pc" });
  const linked = await store.getLinkStatus("g1", "u1");
  assert.equal(linked.pending, null);
  assert.equal(linked.linked.warframe_ign, "Tenno One");
});

test("link cancel cancels pending challenge and writes audit", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });
  const cancelled = await store.cancelLinkChallenge("g1", "u1");
  assert.equal(cancelled.ok, true);
  const status = await store.getLinkStatus("g1", "u1");
  assert.equal(status.pending, null);
  const row = db.prepare("SELECT status FROM link_challenges WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(row.status, "cancelled");
  const audit = db.prepare("SELECT action FROM clan_audit_log WHERE action='link.challenge_cancelled'").get();
  assert.ok(audit);
});

test("duplicate pending challenge is blocked", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });
  const dup = await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });
  assert.equal(dup.ok, false);
  assert.equal(dup.error, "pending_exists");
});

test("self-approval is blocked", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });
  const res = await store.verifyLinkChallenge("g1", "u1", { targetDiscordUserId: "u1", observedIgn: "Tenno One", observedPlatform: "pc" });
  assert.equal(res.ok, false);
  assert.equal(res.error, "self_approve");
});

test("verification rejects wrong IGN/platform and accepts exact witnessed match", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });

  const wrongIgn = await store.verifyLinkChallenge("g1", "officer1", { targetDiscordUserId: "u1", observedIgn: "Other", observedPlatform: "pc" });
  assert.equal(wrongIgn.ok, false);
  assert.equal(wrongIgn.error, "ign_mismatch");

  const wrongPlat = await store.verifyLinkChallenge("g1", "officer1", { targetDiscordUserId: "u1", observedIgn: "Tenno One", observedPlatform: "psn" });
  assert.equal(wrongPlat.ok, false);
  assert.equal(wrongPlat.error, "platform_mismatch");

  const ok = await store.verifyLinkChallenge("g1", "officer1", { targetDiscordUserId: "u1", observedIgn: "Tenno One", observedPlatform: "pc" });
  assert.equal(ok.ok, true);
  assert.equal(ok.linked.verifiedByDiscordUserId, "officer1");
});

test("expired challenge cannot be verified", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });
  db.prepare("UPDATE link_challenges SET expires_at = '2000-01-01T00:00:00.000Z' WHERE guild_id='g1' AND discord_user_id='u1'").run();
  const res = await store.verifyLinkChallenge("g1", "officer1", { targetDiscordUserId: "u1", observedIgn: "Tenno One", observedPlatform: "pc" });
  assert.equal(res.ok, false);
  // status call also marks expired
  const status = await store.getLinkStatus("g1", "u1");
  assert.equal(status.pending, null);
});

test("conflicting active links are prevented (IGN and discord account)", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });
  await store.verifyLinkChallenge("g1", "officer1", { targetDiscordUserId: "u1", observedIgn: "Tenno One", observedPlatform: "pc" });

  const taken = await store.createLinkChallenge("g1", "u2", { warframeIgn: "Tenno One", platform: "pc" });
  assert.equal(taken.ok, false);
  assert.equal(taken.error, "ign_taken");

  const already = await store.createLinkChallenge("g1", "u1", { warframeIgn: "Different", platform: "pc" });
  assert.equal(already.ok, false);
  assert.equal(already.error, "already_linked");
});

test("successful verification creates linked account, consumes challenge, records officer and audit", async () => {
  const db = makeDb();
  const store = createClanStore(db);
  await store.createLinkChallenge("g1", "u1", { warframeIgn: "Tenno One", platform: "pc" });
  const res = await store.verifyLinkChallenge("g1", "officer1", { targetDiscordUserId: "u1", observedIgn: "Tenno One", observedPlatform: "pc" });
  assert.equal(res.ok, true);

  const account = db.prepare("SELECT * FROM warframe_accounts WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(account.status, "linked");
  assert.equal(account.warframe_ign_normalized, normalizeIgn("Tenno One"));
  assert.equal(account.verified_by_discord_user_id, "officer1");
  assert.equal(account.verification_method, "in_game_clan_chat_challenge");

  const challenge = db.prepare("SELECT * FROM link_challenges WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(challenge.status, "approved");
  assert.equal(challenge.resolved_by_discord_user_id, "officer1");

  const audit = db.prepare("SELECT * FROM clan_audit_log WHERE action='link.verified'").get();
  assert.equal(audit.actor_discord_user_id, "officer1");
  assert.equal(audit.target_discord_user_id, "u1");
  const details = JSON.parse(audit.details_json);
  assert.equal(details.method, "in_game_clan_chat_challenge");
});
