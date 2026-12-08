import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS_DIR } from "../src/core/paths.js";
import { loadCommands } from "../src/core/command-loader.js";
import { openDatabase } from "../src/database/index.js";
import { createRivenRepository, RIVEN_WATCH_LIMIT } from "../src/modules/riven/repository.js";
import { createMarketClient } from "../src/modules/market/client.js";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("riven watches are per user, capped and removable only by their owner", () => {
  const db = openDatabase(":memory:");
  const riven = createRivenRepository(db);

  const first = riven.add({ userId: "u1", weaponSlug: "kulstar", weaponName: "Kulstar", positive: [{ slug: "critical_chance", name: "Critical Chance" }], maxPrice: 50 });
  assert.equal(typeof first, "number");
  assert.deepEqual(riven.list("u1")[0].positive, [{ slug: "critical_chance", name: "Critical Chance" }]);
  assert.equal(riven.list("u1")[0].max_price, 50);
  assert.equal(riven.list("u2").length, 0);

  assert.equal(riven.remove("u2", first), false, "another user must not remove the entry");
  assert.equal(riven.list("u1").length, 1);

  for (let i = 1; i < RIVEN_WATCH_LIMIT; i += 1) {
    riven.add({ userId: "u1", weaponSlug: `w${i}`, weaponName: `W${i}`, positive: [] });
  }
  assert.equal(riven.add({ userId: "u1", weaponSlug: "overflow", weaponName: "Overflow", positive: [] }), null);
  assert.notEqual(riven.add({ userId: "u2", weaponSlug: "overflow", weaponName: "Overflow", positive: [] }), null);

  assert.equal(riven.remove("u1", first), true);
  assert.equal(riven.remove("u1", first), false);
  db.close();
});

test("riven weapon and attribute reference data is mapped from the API shape", async () => {
  const fetchImpl = async url => {
    if (url.endsWith("/riven/weapons")) {
      return json({ apiVersion: "1", error: null, data: [{ id: "w1", slug: "kulstar", rivenType: "pistol", disposition: 1.3, reqMasteryRank: 2, i18n: { en: { name: "Kulstar", thumb: "t.png" } } }] });
    }
    return json({ apiVersion: "1", error: null, data: [{ slug: "critical_chance", prefix: "Crita", suffix: "Cron", unit: "percent", positiveOnly: false, negativeOnly: false, exclusiveTo: ["pistol"], i18n: { en: { name: "Critical Chance" } } }] });
  };
  const client = createMarketClient({ fetchImpl, userAgent: "test", minIntervalMs: 0 });

  const weapons = await client.rivenWeapons();
  assert.equal(weapons.data[0].name, "Kulstar");
  assert.equal(weapons.data[0].rivenType, "pistol");
  assert.equal(weapons.data[0].disposition, 1.3);

  const attributes = await client.rivenAttributes();
  assert.equal(attributes.data[0].name, "Critical Chance");
  assert.deepEqual(attributes.data[0].exclusiveTo, ["pistol"]);
  assert.equal(client.cachedRivenWeapons()[0].slug, "kulstar");
  assert.equal(client.cachedRivenAttributes()[0].slug, "critical_chance");
});

test("/riven registers its subcommands and autocomplete", async () => {
  const commands = await loadCommands(COMMANDS_DIR);
  const riven = commands.get("riven");
  assert.equal(riven.module, "riven");
  assert.equal(typeof riven.autocomplete, "function");
  const names = riven.data.toJSON().options.map(o => o.name).sort();
  assert.deepEqual(names, ["alerts", "list", "stats", "track", "untrack", "weapons"]);
  const track = riven.data.toJSON().options.find(o => o.name === "track");
  assert.equal(track.options.find(o => o.name === "weapon").autocomplete, true);
  assert.equal(track.options.find(o => o.name === "stat_1").autocomplete, true);
});
