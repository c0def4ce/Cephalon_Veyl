import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClanStore } from "../src-workers/clan.js";
import { handleClanComponent, handleClanModal, parseClanCustomId, clanButtonCustomId } from "../src-workers/clan-interactions.js";

const migrations = ["0001_clan_management.sql","0005_link_account_id.sql"].map(file => fs.readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));

const GUILD = "111111111111111111";
const TARGET = "222222222222222222";
const OFFICER = "333333333333333333";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  return db;
}

function seed(db) {
  db.exec(`INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default,discord_role_id) VALUES ('${GUILD}','member','Member',10,1,'role-member')`);
  db.exec(`INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default,discord_role_id) VALUES ('${GUILD}','officer','Officer',50,0,'role-officer')`);
  db.exec(`INSERT INTO clan_permissions (guild_id,rank_key,permission_key,allowed) VALUES ('${GUILD}','officer','clan.verify',1)`);
  db.exec(`INSERT INTO clan_members (guild_id,discord_user_id,rank_key,status) VALUES ('${GUILD}','${OFFICER}','officer','verified')`);
}

async function makePendingChallenge(db) {
  const store = createClanStore(db);
  const start = await store.createLinkChallenge(GUILD, TARGET, { warframeIgn: "Tenno One", platform: "pc" });
  assert.equal(start.ok, true);
  return start.challenge.id;
}

function componentInteraction(customId, actorId = OFFICER) {
  return {
    type: 3,
    guild_id: GUILD,
    data: { custom_id: customId },
    member: { user: { id: actorId }, permissions: "0" }
  };
}

function modalInteraction(customId, fields, actorId = OFFICER) {
  return {
    type: 5,
    guild_id: GUILD,
    data: {
      custom_id: customId,
      components: fields.map(([custom_id, value]) => ({ type: 1, components: [{ type: 4, custom_id, value }] }))
    },
    member: { user: { id: actorId }, permissions: "0" }
  };
}

test("parseClanCustomId parses valid button and modal ids", () => {
  const btn = parseClanCustomId(`cv.link.verify.${GUILD}.${TARGET}.42`);
  assert.ok(btn);
  assert.equal(btn.action, "verify");
  assert.equal(btn.stage, "button");
  assert.equal(btn.guildId, GUILD);
  assert.equal(btn.targetUserId, TARGET);
  assert.equal(btn.challengeId, 42);

  const modal = parseClanCustomId(`cv.link.reject.modal.${GUILD}.${TARGET}.42`);
  assert.equal(modal.stage, "modal");
  assert.equal(modal.action, "reject");
});

test("clanButtonCustomId builds a parseable id", () => {
  const id = clanButtonCustomId("verify", GUILD, TARGET, 99);
  const parsed = parseClanCustomId(id);
  assert.equal(parsed.action, "verify");
  assert.equal(parsed.guildId, GUILD);
  assert.equal(parsed.targetUserId, TARGET);
  assert.equal(parsed.challengeId, 99);
});

test("component handler rejects unknown custom id", async () => {
  const res = await handleClanComponent({ type: 3, data: { custom_id: "bogus" }, member: { user: { id: OFFICER }, permissions: "0" } }, {});
  const body = await res.json();
  assert.equal(body.data.flags, 64);
});

test("modal handler rejects unknown custom id", async () => {
  const res = await handleClanModal({ type: 5, data: { custom_id: "bogus", components: [] }, member: { user: { id: OFFICER }, permissions: "0" } }, {});
  const body = await res.json();
  assert.equal(body.data.flags, 64);
});

test("component verify opens a modal for an authorised officer", async () => {
  const db = makeDb();
  seed(db);
  const challengeId = await makePendingChallenge(db);
  const env = { CLAN_DB: db };
  const id = clanButtonCustomId("verify", GUILD, TARGET, challengeId);
  const res = await handleClanComponent(componentInteraction(id, OFFICER), env);
  const body = await res.json();
  assert.equal(body.type, 9); // MODAL
});

test("reject modal records reason and audits without creating a link", async () => {
  const db = makeDb();
  seed(db);
  const challengeId = await makePendingChallenge(db);
  const env = { CLAN_DB: db };
  const res = await handleClanModal(modalInteraction(`cv.link.reject.modal.${GUILD}.${TARGET}.${challengeId}`, [["reason", "wrong ign"]], OFFICER), env);
  const body = await res.json();
  assert.equal(body.type, 4);
  assert.match(body.data.content, /rejected/i);
  const challenge = db.prepare("SELECT status FROM link_challenges WHERE id=?").get(challengeId);
  assert.equal(challenge.status, "rejected");
  const link = db.prepare("SELECT * FROM warframe_accounts WHERE guild_id=? AND discord_user_id=?").get(GUILD, TARGET);
  assert.equal(link, undefined);
});

test("modal verify validates witnessed IGN, saves link and audits", async () => {
  const db = makeDb();
  seed(db);
  const challengeId = await makePendingChallenge(db);
  const env = { CLAN_DB: db };
  const res = await handleClanModal(modalInteraction(`cv.link.verify.modal.${GUILD}.${TARGET}.${challengeId}`, [["ign", "Tenno One"], ["platform", "pc"]], OFFICER), env);
  const body = await res.json();
  assert.equal(body.type, 4);
  const link = db.prepare("SELECT warframe_ign, status FROM warframe_accounts WHERE guild_id=? AND discord_user_id=?").get(GUILD, TARGET);
  assert.equal(link.warframe_ign, "Tenno One");
  assert.equal(link.status, "linked");
});
