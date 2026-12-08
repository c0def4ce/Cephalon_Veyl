import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS_DIR } from "../src/core/paths.js";
import { loadCommands } from "../src/core/command-loader.js";
import { openDatabase } from "../src/database/index.js";
import { createWatchlistRepository, WATCHLIST_LIMIT } from "../src/modules/market/watchlist.js";
import { createMarketClient, MarketNotFoundError, MarketUnavailableError } from "../src/modules/market/client.js";
import { findItems, resolveItem } from "../src/modules/market/search.js";

const ITEMS = [
  { id: "1", slug: "arcane_energize", name: "Arcane Energize", thumb: null, tags: [] },
  { id: "2", slug: "wisp_prime_set", name: "Wisp Prime Set", thumb: null, tags: [] },
  { id: "3", slug: "galvanized_diffusion", name: "Galvanized Diffusion", thumb: null, tags: [] },
  { id: "4", slug: "primed_continuity", name: "Primed Continuity", thumb: null, tags: [] }
];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function itemsPayload() {
  return { apiVersion: "1", error: null, data: ITEMS.map(i => ({ id: i.id, slug: i.slug, tags: [], i18n: { en: { name: i.name } } })) };
}

test("search ranks exact, prefix and substring matches", () => {
  assert.equal(findItems(ITEMS, "arcane energize")[0].slug, "arcane_energize");
  assert.equal(findItems(ITEMS, "wisp")[0].slug, "wisp_prime_set");
  assert.equal(findItems(ITEMS, "diffusion")[0].slug, "galvanized_diffusion");
  assert.deepEqual(findItems(ITEMS, "   "), []);
  assert.deepEqual(findItems(ITEMS, "nothing like this"), []);
});

test("resolveItem accepts slugs, exact names and unique partial matches", () => {
  assert.equal(resolveItem(ITEMS, "primed_continuity").item.name, "Primed Continuity");
  assert.equal(resolveItem(ITEMS, "Wisp Prime Set").item.slug, "wisp_prime_set");
  assert.equal(resolveItem(ITEMS, "continuity").item.slug, "primed_continuity");
  assert.equal(resolveItem(ITEMS, "zzz").none, true);
  assert.ok(resolveItem(ITEMS, "prime").ambiguous.length >= 2);
});

test("client caches the item list and spaces requests", async () => {
  let clock = 0;
  const waits = [];
  const fetchTimes = [];
  const fetchImpl = async (url, options) => {
    fetchTimes.push(clock);
    assert.equal(options.headers["User-Agent"], "test-agent");
    assert.equal(options.headers.Platform, "pc");
    return json(itemsPayload());
  };
  const client = createMarketClient({
    fetchImpl,
    userAgent: "test-agent",
    minIntervalMs: 350,
    now: () => clock,
    sleep: async ms => { waits.push(ms); clock += ms; }
  });

  const first = await client.items();
  const second = await client.items();
  assert.equal(first.data.length, 4);
  assert.equal(first.stale, false);
  assert.equal(second.fetchedAt, first.fetchedAt);
  assert.equal(fetchTimes.length, 1);
  assert.equal(client.cachedItems().length, 4);
  assert.deepEqual(waits, []);
});

test("requests are spaced at least minIntervalMs apart", async () => {
  let clock = 0;
  const starts = [];
  const fetchImpl = async () => {
    starts.push(clock);
    return json({ error: null, data: { sell: [], buy: [] } });
  };
  const client = createMarketClient({
    fetchImpl,
    userAgent: "test",
    minIntervalMs: 350,
    now: () => clock,
    sleep: async ms => { clock += ms; }
  });
  await Promise.all([client.topOrders("a"), client.topOrders("b"), client.topOrders("c")]);
  assert.deepEqual(starts.map((t, i) => (i === 0 ? 0 : t - starts[i - 1])), [0, 350, 350]);
});

test("unknown items report not found without serving stale data", async () => {
  const fetchImpl = async () => json({ error: { request: ["app.errors.notFound"] }, data: null }, 404);
  const client = createMarketClient({ fetchImpl, userAgent: "test", minIntervalMs: 0 });
  await assert.rejects(client.item("nope"), MarketNotFoundError);
});

test("upstream failure with no cache is reported, and with cache is marked stale", async () => {
  let clock = 0;
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) return json({ error: null, data: { sell: [{ platinum: 10, quantity: 1, user: { ingameName: "A", status: "ingame" } }], buy: [] } });
    return new Response("down", { status: 503 });
  };
  const client = createMarketClient({ fetchImpl, userAgent: "test", minIntervalMs: 0, now: () => clock, sleep: async () => {} });

  const fresh = await client.topOrders("x");
  assert.equal(fresh.data.sell[0].platinum, 10);
  clock = 120_000;
  const stale = await client.topOrders("x");
  assert.equal(stale.stale, true);

  const failing = createMarketClient({ fetchImpl: async () => new Response("down", { status: 503 }), userAgent: "test", minIntervalMs: 0 });
  await assert.rejects(failing.topOrders("y"), MarketUnavailableError);
});

test("watchlist is per user, capped, and updates targets", () => {
  const db = openDatabase(":memory:");
  db.exec("INSERT INTO guilds (id, name, joined_at, updated_at) VALUES ('1', 'g', 'x', 'x')");
  const watchlist = createWatchlistRepository(db);

  assert.equal(watchlist.add({ userId: "u1", slug: "a", name: "A" }), "added");
  assert.equal(watchlist.add({ userId: "u1", slug: "a", name: "A", targetPlatinum: 50 }), "updated");
  assert.equal(watchlist.list("u1")[0].target_platinum, 50);
  assert.equal(watchlist.list("u2").length, 0);

  for (let i = 0; i < WATCHLIST_LIMIT - 1; i += 1) watchlist.add({ userId: "u1", slug: `s${i}`, name: `S${i}` });
  assert.equal(watchlist.add({ userId: "u1", slug: "overflow", name: "Overflow" }), "limit");
  assert.equal(watchlist.add({ userId: "u2", slug: "overflow", name: "Overflow" }), "added");

  assert.equal(watchlist.remove("u1", "a"), true);
  assert.equal(watchlist.remove("u1", "a"), false);
  db.close();
});

test("/market registers all subcommands with item autocomplete", async () => {
  const commands = await loadCommands(COMMANDS_DIR);
  const market = commands.get("market");
  assert.equal(market.module, "market");
  assert.equal(typeof market.autocomplete, "function");
  const names = market.data.toJSON().options.map(o => o.name).sort();
  assert.deepEqual(names, ["item", "orders", "price", "search", "unwatch", "watch", "watchlist"]);
  const itemOption = market.data.toJSON().options.find(o => o.name === "price").options[0];
  assert.equal(itemOption.autocomplete, true);
});
