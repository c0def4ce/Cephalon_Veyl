import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migrationsDir = new URL("../migrations/", import.meta.url);
const migrations = ["0001_clan_management.sql", "0002_clan_progress.sql", "0005_link_account_id.sql"]
  .map(file => fs.readFileSync(new URL(file, migrationsDir), "utf8"));

test("Stage 6b migration creates a verified-member progress table", () => {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);

  const columns = db.prepare("PRAGMA table_info(clan_progress_entries)").all().map(column => column.name);
  assert.deepEqual(columns, [
    "guild_id", "discord_user_id", "entry_kind", "entry_key", "label",
    "category", "value", "mastered", "recorded_by_discord_user_id",
    "created_at", "updated_at"
  ]);

  const indexes = db.prepare("PRAGMA index_list(clan_progress_entries)").all().map(index => index.name);
  assert.ok(indexes.includes("idx_clan_progress_guild_user_kind"));
  assert.ok(indexes.includes("idx_clan_progress_guild_entry"));
});

test("progress rows are guild/user scoped and reject invalid entries", () => {
  const db = new DatabaseSync(":memory:");
  for (const migration of migrations) db.exec(migration);
  db.exec("INSERT INTO clan_members (guild_id,discord_user_id,status) VALUES ('g1','u1','verified')");

  db.prepare(`INSERT INTO clan_progress_entries
    (guild_id,discord_user_id,entry_kind,entry_key,label,category,recorded_by_discord_user_id)
    VALUES ('g1','u1','goal','fulmin_prime','Fulmin Prime','Primary','officer1')`).run();

  const row = db.prepare("SELECT label,category,mastered FROM clan_progress_entries WHERE guild_id='g1' AND discord_user_id='u1'").get();
  assert.equal(row.label, "Fulmin Prime");
  assert.equal(row.category, "Primary");
  assert.equal(row.mastered, 0);

  assert.throws(() => db.prepare(`INSERT INTO clan_progress_entries
    (guild_id,discord_user_id,entry_kind,entry_key,label)
    VALUES ('g1','u1','invalid','bad','Bad')`).run());
  assert.throws(() => db.prepare(`INSERT INTO clan_progress_entries
    (guild_id,discord_user_id,entry_kind,entry_key,label,mastered)
    VALUES ('g1','u1','stat','mastery_rank','Mastery Rank',1)`).run());
});
