import { test } from "node:test";
import assert from "node:assert/strict";
import { startMarketStream } from "../src/modules/market/stream.js";

class FakeWebSocket extends EventTarget {
  static OPEN = 1;
  static instances = [];

  constructor(url, protocol) {
    super();
    this.url = url;
    this.protocol = protocol;
    this.readyState = 0;
    this.sent = [];
    FakeWebSocket.instances.push(this);
  }

  send(value) {
    this.sent.push(JSON.parse(value));
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  message(value) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) }));
  }

  close(code = 1000, reason = "") {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close", { code, reason }));
  }
}

test("market stream subscribes to PC crossplay and ingests new-order events", async () => {
  FakeWebSocket.instances = [];
  const received = [];
  const market = {
    async refreshRecentOrders() {
      return { data: [] };
    },
    mergeRecentOrders(orders) {
      received.push(...orders);
    }
  };
  const stream = startMarketStream({ market, WebSocketImpl: FakeWebSocket, logger: { info() {}, warn() {} } });
  const socket = FakeWebSocket.instances[0];
  assert.equal(socket.url, "wss://ws.warframe.market/socket");
  assert.equal(socket.protocol, "wfm");

  socket.open();
  assert.equal(socket.sent[0].route, "@wfm|cmd/subscribe/newOrders");
  assert.deepEqual(socket.sent[0].payload, { platform: "pc", crossplay: true });

  const order = {
    id: "order-1",
    type: "sell",
    platinum: 100,
    quantity: 1,
    visible: true,
    createdAt: new Date().toISOString(),
    itemId: "item-1"
  };
  socket.message({ route: "@wfm|event/subscriptions/newOrder", payload: order });
  assert.deepEqual(received, [order]);
  assert.equal(stream.status().connected, true);
  assert.ok(stream.status().lastEventAt);

  stream.close();
  assert.equal(stream.status().connected, false);
});
