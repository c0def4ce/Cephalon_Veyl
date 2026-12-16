import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createClanStore } from "../src-workers/clan.js";
import { clanApplicationButtonCustomId, handleClanComponent, handleClanModal, parseClanCustomId } from "../src-workers/clan-interactions.js";

const migrations = ["0001_clan_management.sql","0005_link_account_id.sql"].map(file => fs.readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
const GUILD = "111111111111111111";
const USER = "222222222222222222";
const OFFICER = "333333333333333333";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec(`INSERT INTO clan_ranks (guild_id,rank_key,name,position,is_default) VALUES ('${GUILD}','officer','Officer',50,1)`);
  db.exec(`INSERT INTO clan_permissions (guild_id,rank_key,permission_key,allowed) VALUES ('${GUILD}','officer','clan.manage_members',1)`);
  db.exec(`INSERT INTO clan_members (guild_id,discord_user_id,rank_key,status) VALUES ('${GUILD}','${OFFICER}','officer','verified')`);
  return db;
}

async function createApplication(db) {
  const store = createClanStore(db);
  const created = await store.createApplication(GUILD, USER, { warframeIgn: "Tenno Three", platform: "pc", note: "vouched by Tenno Two" });
  assert.equal(created.ok, true);
  return created.application.id;
}

function componentInteraction(customId, actorId = OFFICER) {
  return { type: 3, guild_id: GUILD, data: { custom_id: customId }, member: { user: { id: actorId }, permissions: "0" } };
}

function modalInteraction(customId, reason, actorId = OFFICER) {
  return {
    type: 5,
    guild_id: GUILD,
    data: { custom_id: customId, components: [{ type: 1, components: [{ type: 4, custom_id: "reason", value: reason }] }] },
    member: { user: { id: actorId }, permissions: "0" }
  };
}

test("parseClanCustomId parses application buttons and modals", () => {
  const button = parseClanCustomId(clanApplicationButtonCustomId("approve", GUILD, USER, 7));
  assert.equal(button.kind, "application");
  assert.equal(button.action, "approve");
  assert.equal(button.stage, "button");
  assert.equal(button.applicationId, 7);
  const modal = parseClanCustomId(`cv.app.reject.modal.${GUILD}.${USER}.7`);
  assert.equal(modal.kind, "application");
  assert.equal(modal.action, "reject");
  assert.equal(modal.stage, "modal");
});

test("application button opens a review modal for authorised officer", async () => {
  const db = makeDb();
  const id = await createApplication(db);
  const res = await handleClanComponent(componentInteraction(clanApplicationButtonCustomId("approve", GUILD, USER, id)), { CLAN_DB: db });
  const body = await res.json();
  assert.equal(body.type, 9);
});

test("application approval modal records status, reviewer, note and audit", async () => {
  const db = makeDb();
  const id = await createApplication(db);
  const res = await handleClanModal(modalInteraction(`cv.app.approve.modal.${GUILD}.${USER}.${id}`, "vouched"), { CLAN_DB: db });
  const body = await res.json();
  assert.equal(body.type, 4);
  const row = db.prepare("SELECT status,review_note,reviewed_by_discord_user_id FROM clan_applications WHERE id=?").get(id);
  assert.equal(row.status, "approved");
  assert.equal(row.review_note, "vouched");
  assert.equal(row.reviewed_by_discord_user_id, OFFICER);
  const audit = db.prepare("SELECT action FROM clan_audit_log WHERE target_discord_user_id=? AND action='application.approved' ORDER BY id DESC LIMIT 1").get(USER);
  assert.equal(audit.action, "application.approved");
});

test("application rejection modal records status and blocks self-review", async () => {
  const db = makeDb();
  const id = await createApplication(db);
  const self = await handleClanModal(modalInteraction(`cv.app.reject.modal.${GUILD}.${USER}.${id}`, "no", USER), { CLAN_DB: db });
  const selfBody = await self.json();
  assert.match(selfBody.data.content, /your own clan application/i);
  const res = await handleClanModal(modalInteraction(`cv.app.reject.modal.${GUILD}.${USER}.${id}`, "incomplete"), { CLAN_DB: db });
  const body = await res.json();
  assert.equal(body.type, 4);
  const row = db.prepare("SELECT status,review_note FROM clan_applications WHERE id=?").get(id);
  assert.equal(row.status, "rejected");
  assert.equal(row.review_note, "incomplete");
});
