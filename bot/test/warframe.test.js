import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS_DIR } from "../src/core/paths.js";
import { loadCommands } from "../src/core/command-loader.js";
import { createWorldStateClient, WorldStateUnavailableError } from "../src/modules/warframe/client.js";
import { alertViews, archonHuntView, eventViews, fissureViews, invasionViews, nightwaveView, sortieView } from "../src/modules/warframe/views.js";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const FUTURE = "2026-12-08T13:00:00Z";
const LATER = "2026-12-08T14:00:00Z";
const PAST = "2026-12-08T11:00:00Z";

function snapshot(overrides = {}) {
  return {
    fissures: [
      { node: "Hepit (Void)", missionType: "Survival", tier: "Axi", enemy: "Corpus", isStorm: false, isHard: false, expiry: LATER },
      { node: "Ukko (Void)", missionType: "Defense", tier: "Lith", enemy: "Grineer", isStorm: true, isHard: true, expiry: FUTURE },
      { node: "Old (Void)", missionType: "Capture", tier: "Meso", enemy: "Infested", expiry: PAST }
    ],
    invasions: [
      { node: "Cerberus (Pluto)", desc: "Test", completed: false, completion: 62.4, attacker: { faction: "Grineer", reward: { countedItems: [{ type: "Orokin Cell", count: 2 }] } }, defender: { faction: "Corpus" } },
      { node: "Done (Earth)", desc: "Done", completed: true, completion: 100, attacker: { faction: "Grineer" }, defender: { faction: "Corpus" } }
    ],
    sortie: { boss: "Jackal", faction: "Corpus", expiry: LATER, variants: [{ missionType: "Survival", node: "Node A", modifier: "Mod A" }] },
    archonHunt: { boss: "Archon Nira", faction: "Narmer", expiry: PAST, variants: [] },
    nightwave: { season: 18, tag: "Test", activeChallenges: [
      { title: "Expired", expiry: PAST, reputation: 1 },
      { title: "Live", expiry: FUTURE, reputation: 2, isDaily: true, desc: "Do it" }
    ] },
    events: [{ description: "Fracture", node: "Thermia", expiry: FUTURE }, { description: "Old", expiry: PAST }],
    alerts: [{ expiry: FUTURE, mission: { node: "Alert Node", type: "Interception", reward: { asString: "Credits" } } }],
    ...overrides
  };
}

test("fissures drop expired entries, sort by expiry and keep flags", () => {
  const views = fissureViews(snapshot(), NOW);
  assert.deepEqual(views.map(f => f.node), ["Ukko (Void)", "Hepit (Void)"]);
  assert.equal(views[0].isStorm, true);
  assert.equal(views[0].isHard, true);
});

test("invasions exclude completed ones and format rewards", () => {
  const views = invasionViews(snapshot());
  assert.equal(views.length, 1);
  assert.equal(views[0].completion, 62);
  assert.equal(views[0].reward, "2× Orokin Cell");
});

test("sortie and archon hunt are null once expired", () => {
  assert.equal(sortieView(snapshot(), NOW).boss, "Jackal");
  assert.equal(archonHuntView(snapshot(), NOW), null);
});

test("nightwave keeps only active challenges", () => {
  const view = nightwaveView(snapshot(), NOW);
  assert.equal(view.season, 18);
  assert.deepEqual(view.challenges.map(c => c.title), ["Live"]);
});

test("events and alerts filter expired entries and tolerate missing fields", () => {
  assert.deepEqual(eventViews(snapshot(), NOW).map(e => e.description), ["Fracture"]);
  assert.deepEqual(alertViews(snapshot(), NOW), [{ node: "Alert Node", missionType: "Interception", reward: "Credits", expiry: FUTURE }]);
  assert.deepEqual(alertViews({}, NOW), []);
});

function fakeFetch(responses) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetchImpl, calls };
}

test("client caches within the TTL and refetches after it", async () => {
  let clock = 0;
  const { fetchImpl, calls } = fakeFetch([
    new Response(JSON.stringify(snapshot()), { status: 200 }),
    new Response(JSON.stringify(snapshot()), { status: 200 })
  ]);
  const client = createWorldStateClient({ fetchImpl, userAgent: "test", ttlMs: 1000, now: () => clock });

  const first = await client.get();
  clock = 500;
  const second = await client.get();
  clock = 1500;
  await client.get();

  assert.equal(first.stale, false);
  assert.equal(second.fetchedAt, first.fetchedAt);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.headers["User-Agent"], "test");
});

test("concurrent callers share one upstream request", async () => {
  const { fetchImpl, calls } = fakeFetch([new Response(JSON.stringify(snapshot()), { status: 200 })]);
  const client = createWorldStateClient({ fetchImpl, userAgent: "test" });
  await Promise.all([client.get(), client.get(), client.get()]);
  assert.equal(calls.length, 1);
});

test("client reports unavailable data as an error when nothing is cached", async () => {
  const { fetchImpl } = fakeFetch([new Response("nope", { status: 503 })]);
  const client = createWorldStateClient({ fetchImpl, userAgent: "test" });
  await assert.rejects(client.get(), WorldStateUnavailableError);
});

test("client returns cached data marked stale when a refresh fails", async () => {
  let clock = 0;
  const { fetchImpl } = fakeFetch([
    new Response(JSON.stringify(snapshot()), { status: 200 }),
    new Error("network down")
  ]);
  const client = createWorldStateClient({ fetchImpl, userAgent: "test", ttlMs: 1000, now: () => clock });
  await client.get();
  clock = 5000;
  const stale = await client.get();
  assert.equal(stale.stale, true);
  assert.equal(stale.fetchedAt, 0);
});

test("client rejects malformed responses", async () => {
  const bad = [
    new Response("not json", { status: 200 }),
    new Response(JSON.stringify({ hello: "world" }), { status: 200 })
  ];
  for (const response of bad) {
    const client = createWorldStateClient({ fetchImpl: fakeFetch([response]).fetchImpl, userAgent: "test" });
    await assert.rejects(client.get(), WorldStateUnavailableError);
  }
});

test("/warframe registers all eight world-state subcommands", async () => {
  const commands = await loadCommands(COMMANDS_DIR);
  const json = commands.get("warframe").data.toJSON();
  assert.equal(commands.get("warframe").module, "warframe");
  assert.deepEqual(json.options.map(o => o.name).sort(), [
    "alerts", "archonhunt", "events", "fissures", "invasions", "nightwave", "sorties", "worldstate"
  ]);
});
