import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClanStore } from "../src-workers/clan.js";
import { linkCommands } from "../src-workers/commands/link.js";
import { clanCommands } from "../src-workers/commands/clan.js";

const migrations = ["0001_clan_management.sql","0005_link_account_id.sql"].map(file => fs.readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
const GUILD = "g1";
const USER = "u1";
const OFFICER = "officer1";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec("INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default) VALUES ('g1','member','Member',10,1)");
  db.exec("INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default) VALUES ('g1','officer','Officer',50,0)");
  db.exec("INSERT INTO clan_permissions (guild_id,rank_key,permission_key,allowed) VALUES ('g1','officer','clan.verify',1)");
  db.exec("INSERT INTO clan_members (guild_id,discord_user_id,rank_key,status) VALUES ('g1','officer1','officer','verified')");
  return db;
}

async function createVerifiedLink(db) {
  const store = createClanStore(db);
  const challenge = await store.createLinkChallenge(GUILD, USER, { warframeIgn: "Tenno One", platform: "pc" });
  assert.equal(challenge.ok, true);
  const verified = await store.verifyLinkChallenge(GUILD, OFFICER, {
    targetDiscordUserId: USER,
    observedIgn: "Tenno One",
    observedPlatform: "pc"
  });
  assert.equal(verified.ok, true);
  return store;
}

test("verified link appears in linked identity roster", async () => {
  const db = makeDb();
  const store = await createVerifiedLink(db);

  const identity = await store.getLinkedIdentity(GUILD, USER);
  assert.equal(identity.warframeIgn, "Tenno One");
  assert.equal(identity.platform, "pc");
  assert.equal(identity.verifiedByDiscordUserId, OFFICER);
  assert.equal(identity.verificationMethod, "in_game_clan_chat_challenge");

  const linked = await store.listLinkedAccounts(GUILD, { status: "linked", limit: 10 });
  assert.equal(linked.length, 1);
  assert.equal(linked[0].discordUserId, USER);
  assert.equal(linked[0].warframeIgn, "Tenno One");
  assert.equal(linked[0].memberStatus, "verified");
});

test("self-unlink records actor/reason, downgrades member and audits", async () => {
  const db = makeDb();
  const store = await createVerifiedLink(db);

  const result = await store.unlinkWarframeAccount(GUILD, USER, USER, "no longer active");
  assert.equal(result.ok, true);
  assert.equal(result.account.status, "unlinked");

  const account = db.prepare("SELECT status,unlinked_by_discord_user_id,unlink_reason FROM warframe_accounts WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(account.status, "unlinked");
  assert.equal(account.unlinked_by_discord_user_id, USER);
  assert.equal(account.unlink_reason, "no longer active");

  const member = db.prepare("SELECT status,verified_at FROM clan_members WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(member.status, "pending");
  assert.equal(member.verified_at, null);

  const audit = db.prepare("SELECT action,details_json FROM clan_audit_log WHERE action='link.unlinked' ORDER BY id DESC LIMIT 1").get();
  assert.ok(audit);
  const details = JSON.parse(audit.details_json);
  assert.equal(details.selfUnlink, true);
  assert.equal(details.reason, "no longer active");

  const again = await store.unlinkWarframeAccount(GUILD, USER, USER, "again");
  assert.equal(again.ok, false);
  assert.equal(again.error, "not_linked");

  const unlinked = await store.listLinkedAccounts(GUILD, { status: "unlinked", limit: 10 });
  assert.equal(unlinked.length, 1);
});

test("unlink does not reinstate a suspended member", async () => {
  const db = makeDb();
  const store = await createVerifiedLink(db);
  await store.suspendMember(GUILD, OFFICER, USER, "temporary break");

  const result = await store.unlinkWarframeAccount(GUILD, USER, OFFICER, "officer cleanup");
  assert.equal(result.ok, true);

  const member = db.prepare("SELECT status FROM clan_members WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(member.status, "suspended");
});

test("/link unlink clears the verified link and explains re-verification", async () => {
  const db = makeDb();
  await createVerifiedLink(db);

  const result = await linkCommands[0].execute({
    guild_id: GUILD,
    member: { user: { id: USER }, permissions: "0" },
    data: { options: [{ type: 1, name: "unlink", options: [{ name: "reason", value: "left clan" }] }] }
  }, { CLAN_DB: db });

  assert.equal(result.embeds[0].title, "WARFRAME LINK // UNLINKED");
  assert.match(JSON.stringify(result.embeds[0]), /left clan/);
  assert.match(JSON.stringify(result.embeds[0]), /\/link start/);

  const account = db.prepare("SELECT status FROM warframe_accounts WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(account.status, "unlinked");
});

test("/clan links shows the officer-witnessed link roster", async () => {
  const db = makeDb();
  await createVerifiedLink(db);

  const result = await clanCommands[0].execute({
    guild_id: GUILD,
    member: { user: { id: OFFICER }, permissions: "8" },
    data: { options: [{ type: 1, name: "links", options: [{ name: "status", value: "linked" }, { name: "limit", value: 10 }] }] }
  }, { CLAN_DB: db });

  assert.equal(result.embeds[0].title, "LINKED WARFRAME ACCOUNTS");
  assert.match(result.embeds[0].description, /Tenno One/);
  assert.match(JSON.stringify(result.embeds[0]), /authorised officer witnessed/);
});
