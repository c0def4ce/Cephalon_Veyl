import { test } from "node:test";
import assert from "node:assert/strict";
import { GatewayBot, normalizeMarketOrder } from "../src-workers/gateway.js";

function makeDurable() {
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
  return { durable, storage };
}

function liveOrder(overrides = {}) {
  return {
    id: "live-order-1",
    type: "sell",
    platinum: 12,
    quantity: 1,
    perTrade: 1,
    visible: true,
    createdAt: "2026-12-11T17:09:06Z",
    itemId: "item-1",
    user: { ingameName: "Tenno", status: "ingame", platform: "pc" },
    ...overrides
  };
}

test("normalizeMarketOrder keeps usable orders and rejects malformed ones", () => {
  const order = normalizeMarketOrder(liveOrder({ user: { ingameName: "A".repeat(80), status: "ingame", platform: "pc" } }));
  assert.equal(order.id, "live-order-1");
  assert.equal(order.platinum, 12);
  assert.equal(order.user.ingameName.length, 64);

  assert.equal(normalizeMarketOrder(liveOrder({ visible: false })), null);
  assert.equal(normalizeMarketOrder(liveOrder({ platinum: 0 })), null);
  assert.equal(normalizeMarketOrder(liveOrder({ type: "trade" })), null);
  assert.equal(normalizeMarketOrder(liveOrder({ createdAt: "not-a-date" })), null);
  assert.equal(normalizeMarketOrder(null), null);
});

test("live market messages are batched into the durable snapshot", async () => {
  const { durable, storage } = makeDurable();
  durable.marketConnected = true;

  durable.handleMarketMessage({
    data: JSON.stringify({
      route: "@wfm|event/subscriptions/newOrder",
      payload: liveOrder()
    })
  });
  if (durable.marketFlushTimer) {
    clearTimeout(durable.marketFlushTimer);
    durable.marketFlushTimer = null;
  }

  assert.equal(durable.marketPending.size, 1);
  await durable.flushMarketFeed();

  const snapshot = storage.get("market:recent");
  assert.equal(snapshot.source, "warframe.market");
  assert.equal(snapshot.connected, true);
  assert.equal(snapshot.data.length, 1);
  assert.equal(snapshot.data[0].id, "live-order-1");
  assert.equal(snapshot.data[0].platinum, 12);
  assert.equal(snapshot.lastOrderAt, "2026-12-11T17:09:06Z");
  assert.equal(durable.marketPending.size, 0);
});
