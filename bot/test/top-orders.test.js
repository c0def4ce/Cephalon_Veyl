import { test } from "node:test";
import assert from "node:assert/strict";
import { startTopOrderRelay } from "../src/modules/market/top-orders.js";

function makeFetch(queueSlugs) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/api/market/top/queue")) {
      return new Response(JSON.stringify({ slugs: queueSlugs }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    if (String(url).endsWith("/api/market/top/result")) {
      return new Response(JSON.stringify({ accepted: 1 }), {
        status: 202,
        headers: { "Content-Type": "application/json" }
      });
    }
    return new Response("not found", { status: 404 });
  };
  return { calls, fetchImpl };
}

function quote() {
  return {
    sell: [{ platinum: 60, quantity: 1, seller: { name: "Tenno", status: "ingame" } }],
    buy: [{ platinum: 40, quantity: 2, seller: { name: "Buyer", status: "online" } }]
  };
}

test("quote relay collects queued slugs and publishes normalized results", async () => {
  const { calls, fetchImpl } = makeFetch(["wisp_prime_set", "Bad Slug", "WISP_PRIME_SET", "ash_prime_set"]);
  const asked = [];
  const relay = startTopOrderRelay({
    market: {
      async topOrders(slug) {
        asked.push(slug);
        return quote();
      }
    },
    baseUrl: "https://ordis-bot.c0def4ce.workers.dev/api/market/push",
    pushToken: "x".repeat(40),
    fetchImpl,
    intervalMs: 60_000,
    batchSize: 2
  });

  try {
    await relay.pollOnce();
    assert.deepEqual(asked, ["wisp_prime_set", "ash_prime_set"]);
    const publish = calls.find(call => call.url.endsWith("/api/market/top/result"));
    assert.ok(publish, "publishes collected quotes");
    const body = JSON.parse(publish.options.body);
    assert.equal(body.results.length, 2);
    assert.equal(body.results[0].slug, "wisp_prime_set");
    assert.equal(body.results[0].sell[0].platinum, 60);
    assert.equal(body.results[0].buy[0].seller.name, "Buyer");
    assert.equal(relay.status().served, 2);
    assert.equal(relay.status().lastError, null);
  } finally {
    relay.close();
  }
});

test("quote relay stays quiet when the queue is empty", async () => {
  const { calls, fetchImpl } = makeFetch([]);
  const relay = startTopOrderRelay({
    market: { async topOrders() { throw new Error("should not be called"); } },
    baseUrl: "https://ordis-bot.c0def4ce.workers.dev/api/market/push",
    pushToken: "x".repeat(40),
    fetchImpl,
    intervalMs: 60_000
  });

  try {
    await relay.pollOnce();
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.endsWith("/api/market/top/queue"));
    assert.equal(relay.status().served, 0);
  } finally {
    relay.close();
  }
});
