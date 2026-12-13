import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src-workers/index.js";
import { findCommand } from "../src-workers/commands/index.js";
import { normalizeDropQuery, searchDrops, summarizeDrops } from "../src-workers/modules/drops.js";

const ROWS = [
  { place: "Duviri/Endless: Tier 4 (Normal)", item: "Condition Overload", rarity: "Rare", chance: 1.49 },
  { place: "Leaping Thrasher", item: "Condition Overload", rarity: "Legendary", chance: 0.02 },
  { place: "Axi A21 Relic", item: "Alternox Prime Stock", rarity: "Rare", chance: 2 },
  { place: "Axi A21 Relic (Exceptional)", item: "Alternox Prime Stock", rarity: "Rare", chance: 4 },
  { place: "Axi A21 Relic (Flawless)", item: "Alternox Prime Stock", rarity: "Rare", chance: 6 },
  { place: "Axi A21 Relic (Radiant)", item: "Alternox Prime Stock", rarity: "Uncommon", chance: 10 },
  { place: "Sorties", item: "Orokin Catalyst Blueprint", rarity: "Rare", chance: 2.5 }
];

test("drop queries are trimmed, collapsed and length-checked", () => {
  assert.equal(normalizeDropQuery("  Condition   Overload  "), "Condition Overload");
  assert.equal(normalizeDropQuery("a"), null);
  assert.equal(normalizeDropQuery("   "), null);
  assert.equal(normalizeDropQuery("x".repeat(81)), null);
});

test("summarizeDrops collapses refinement variants and keeps the best chance", () => {
  const groups = summarizeDrops(ROWS);
  assert.deepEqual(groups.map(group => group.item), [
    "Condition Overload",
    "Alternox Prime Stock",
    "Orokin Catalyst Blueprint"
  ]);
  const condition = groups[0];
  assert.deepEqual(condition.sources.map(source => source.place), [
    "Duviri/Endless: Tier 4 (Normal)",
    "Leaping Thrasher"
  ]);
  assert.equal(condition.sources[0].chance, 1.49);
  assert.equal(groups[1].sources.length, 1);
  assert.equal(groups[1].sources[0].place, "Axi A21 Relic");
  assert.equal(groups[1].sources[0].chance, 10);
});

test("summarizeDrops ignores malformed rows and respects caps", () => {
  const groups = summarizeDrops([
    ...ROWS,
    { place: "", item: "Bad", rarity: "Rare", chance: 10 },
    { place: "Nowhere", item: "", rarity: "Rare", chance: 10 },
    { place: "Nowhere", item: "Bad chance", rarity: "Rare", chance: "n/a" }
  ], { perItem: 1, maxItems: 2 });
  assert.equal(groups.length, 2);
  assert.equal(groups[0].sources.length, 1);
});

test("searchDrops queries the WFCD drop endpoint and groups its rows", async () => {
  const calls = [];
  const result = await searchDrops("Condition Overload", {
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify(ROWS), { status: 200 });
    }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.warframestat.us/drops/search/Condition%20Overload");
  assert.match(calls[0].options.headers["User-Agent"], /CephalonVeyl/);
  assert.equal(result.query, "Condition Overload");
  assert.equal(result.items.length, 3);
});

test("/where is registered as a Warframe command", () => {
  const command = findCommand("where");
  assert.ok(command);
  assert.equal(command.module, "warframe");
  assert.deepEqual(command.definition.options.map(option => option.name), ["item"]);
});

test("/where renders grouped drop chances", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(ROWS), { status: 200 });
  try {
    const result = await findCommand("where").execute({
      data: { options: [{ name: "item", value: "Alternox Prime Stock" }] }
    });
    const alternox = result.embeds[0].fields.find(field => field.name === "Alternox Prime Stock");
    assert.ok(alternox);
    assert.match(alternox.value, /10%/);
    assert.doesNotMatch(alternox.value, /4%|6%/);
  } finally {
    globalThis.fetch = original;
  }
});

test("the drops API rejects short queries and returns grouped results", async () => {
  const invalid = await worker.fetch(new Request("https://veyl.test/api/drops?item=a"), {}, {});
  assert.equal(invalid.status, 400);

  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(ROWS), { status: 200 });
  try {
    const response = await worker.fetch(new Request("https://veyl.test/api/drops?item=Condition%20Overload"), {}, {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
    const body = await response.json();
    assert.equal(body.query, "Condition Overload");
    assert.equal(body.items[0].item, "Condition Overload");
  } finally {
    globalThis.fetch = original;
  }
});
