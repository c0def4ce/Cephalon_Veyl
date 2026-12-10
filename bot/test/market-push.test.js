import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src-workers/index.js";
import { GatewayBot } from "../src-workers/gateway.js";

const TOKEN = "ordis-market-push-test-token-123456789012345";

function makeEnv(token = TOKEN) {
  const storage = new Map();
  const durable = new GatewayBot({
    storage: {
      async get(key) {
        return storage.get(key);
      },
      async put(key, value) {
        storage.set(key, value);
      }
    }
  }, {});
  return {
    env: {
      MARKET_RELAY_TOKEN: token,
      GATEWAY: {
        idFromName: name => name,
        get: () => ({
          fetch: request => durable.fetch(request)
        })
      },
      storage
    }
  };
}

test("market push requires a configured bearer token", async () => {
  const { env } = makeEnv("");
  const response = await worker.fetch(new Request("https://ordis.test/api/market/push", {
    method: "POST",
    body: JSON.stringify({ orders: [] })
  }), env, {});
  assert.equal(response.status, 503);
});

test("market push validates auth and sends a sanitized batch to the durable market feed", async () => {
  const { env } = makeEnv();
  const request = new Request("https://ordis.test/api/market/push", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      connected: true,
      orders: [{
        id: "order-1",
        type: "sell",
        platinum: 150,
        quantity: 1,
        visible: true,
        createdAt: "2026-12-10T12:00:00.000Z",
        itemId: "item-1",
        user: { ingameName: "Tester", status: "ingame", platform: "pc" }
      }]
    })
  });
  const response = await worker.fetch(request, env, {});
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { accepted: 1, total: 1, connected: true });

  const snapshot = env.storage.get("market:recent");
  assert.equal(snapshot.data[0].id, "order-1");
  assert.equal(snapshot.data[0].user.ingameName, "Tester");
  assert.equal(snapshot.connected, true);
  assert.equal(snapshot.lastOrderAt, "2026-12-10T12:00:00.000Z");
});

test("market push rejects an invalid bearer token", async () => {
  const { env } = makeEnv();
  const response = await worker.fetch(new Request("https://ordis.test/api/market/push", {
    method: "POST",
    headers: { Authorization: "Bearer wrong", "Content-Type": "application/json" },
    body: JSON.stringify({ orders: [] })
  }), env, {});
  assert.equal(response.status, 401);
});

test("market push endpoint rejects malformed batches at the durable feed", async () => {
  const state = new Map();
  const durable = new GatewayBot({
    storage: {
      async get(key) { return state.get(key); },
      async put(key, value) { state.set(key, value); }
    }
  }, {});
  const response = await durable.fetch(new Request("https://gateway.internal/market-feed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orders: "not-an-array" })
  }));
  assert.equal(response.status, 400);
});
