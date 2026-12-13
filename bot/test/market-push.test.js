import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import worker from "../src-workers/index.js";
import { GatewayBot } from "../src-workers/gateway.js";

const TOKEN = "veyl-market-push-test-token-123456789012345";

function makeEnv(token = TOKEN) {
  const storage = new Map();
  const kv = new Map();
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
  const kvStore = {
    async get(key, type) {
      if (!kv.has(key)) return null;
      const value = kv.get(key);
      if (type === "json") return typeof value === "string" ? JSON.parse(value) : value;
      return value;
    },
    async put(key, value) {
      kv.set(key, value);
    }
  };
  return {
    env: {
      MARKET_RELAY_TOKEN: token,
      ORDIS_KV: kvStore,
      GATEWAY: {
        idFromName: name => name,
        get: () => ({
          fetch: request => durable.fetch(request)
        })
      },
      storage
    },
    kv,
    kvStore
  };
}

test("market push requires a valid bearer credential", async () => {
  const { env } = makeEnv("");
  const response = await worker.fetch(new Request("https://veyl.test/api/market/push", {
    method: "POST",
    body: JSON.stringify({ orders: [] })
  }), env, {});
  assert.equal(response.status, 401);
});

test("market push validates auth and sends a sanitized batch to the durable market feed", async () => {
  const { env } = makeEnv();
  const request = new Request("https://veyl.test/api/market/push", {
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
  const response = await worker.fetch(new Request("https://veyl.test/api/market/push", {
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

test("market push accepts a signed GitHub Actions OIDC token for the main-branch workflow", async () => {
  const keyPair = await webcrypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: Uint8Array.of(1, 0, 1),
    hash: "SHA-256"
  }, true, ["sign", "verify"]);
  const jwk = await webcrypto.subtle.exportKey("jwk", keyPair.publicKey);
  jwk.kid = "market-stream-test-key";
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "RS256", typ: "JWT", kid: jwk.kid });
  const claims = encode({
    iss: "https://token.actions.githubusercontent.com",
    aud: "https://ordis-bot.c0def4ce.workers.dev/api/market/push",
    repository: "c0def4ce/Cephalon_Veyl",
    ref: "refs/heads/main",
    ref_type: "branch",
    sub: "repo:c0def4ce/Cephalon_Veyl:ref:refs/heads/main",
    workflow_ref: "c0def4ce/Cephalon_Veyl/.github/workflows/market-stream.yml@refs/heads/main",
    event_name: "schedule",
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 300
  });
  const signingInput = `${header}.${claims}`;
  const signature = await webcrypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    keyPair.privateKey,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${Buffer.from(signature).toString("base64url")}`;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] }), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });

  try {
    const { env } = makeEnv("");
    const response = await worker.fetch(new Request("https://veyl.test/api/market/push", {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ orders: [], connected: true })
    }), env, {});
    assert.equal(response.status, 202);
    assert.equal((await response.json()).connected, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("market quote requests queue for the stream runner and serve published results", async () => {
  const { env } = makeEnv();

  const queued = await worker.fetch(new Request("https://veyl.test/api/market/top?slug=wisp_prime_set"), env, {});
  assert.equal(queued.status, 202);
  assert.deepEqual(await queued.json(), {
    pending: true,
    slug: "wisp_prime_set",
    retryAfterMs: 2500,
    message: "The live quote was queued for the market stream."
  });

  const unauthorized = await worker.fetch(new Request("https://veyl.test/api/market/top/queue"), env, {});
  assert.equal(unauthorized.status, 401);

  const queue = await worker.fetch(new Request("https://veyl.test/api/market/top/queue", {
    headers: { Authorization: `Bearer ${TOKEN}` }
  }), env, {});
  assert.equal(queue.status, 200);
  assert.deepEqual(await queue.json(), { slugs: ["wisp_prime_set"] });

  const published = await worker.fetch(new Request("https://veyl.test/api/market/top/result", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      results: [{
        slug: "wisp_prime_set",
        sell: [{ platinum: 60, quantity: 2, seller: { name: "Tenno", status: "ingame" } }],
        buy: [{ platinum: 42, quantity: 1, seller: { name: "Buyer", status: "online" } }]
      }]
    })
  }), env, {});
  assert.equal(published.status, 202);
  assert.deepEqual(await published.json(), { accepted: 1, slugs: ["wisp_prime_set"] });

  const quote = await worker.fetch(new Request("https://veyl.test/api/market/top?slug=wisp_prime_set"), env, {});
  assert.equal(quote.status, 200);
  const body = await quote.json();
  assert.equal(body.sell[0].platinum, 60);
  assert.equal(body.sell[0].seller.name, "Tenno");
  assert.equal(body.buy[0].platinum, 42);
  assert.equal(body.source, "warframe.market");

  const empty = await worker.fetch(new Request("https://veyl.test/api/market/top/queue", {
    headers: { Authorization: `Bearer ${TOKEN}` }
  }), env, {});
  assert.deepEqual(await empty.json(), { slugs: [] });
});

test("market quote results reject unauthorized publishers and malformed slugs", async () => {
  const { env } = makeEnv();
  const unauthorized = await worker.fetch(new Request("https://veyl.test/api/market/top/result", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ results: [{ slug: "wisp_prime_set" }] })
  }), env, {});
  assert.equal(unauthorized.status, 401);

  const malformed = await worker.fetch(new Request("https://veyl.test/api/market/top?slug=../etc/passwd"), env, {});
  assert.equal(malformed.status, 400);
});
