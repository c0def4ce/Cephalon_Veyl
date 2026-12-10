import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatchNotifications } from "../src-workers/notifications.js";

const GUILD_ID = "12345678901234567";
const CHANNEL_ID = "22345678901234567";

function makeEnv({ state, channels = { alerts: CHANNEL_ID } } = {}) {
  const values = new Map();
  if (state) values.set("notify:state", JSON.stringify(state));
  if (channels) values.set(`settings:${GUILD_ID}`, JSON.stringify({ notifyChannels: channels }));

  return {
    values,
    env: {
      ORDIS_KV: {
        async get(key, options = {}) {
          const value = values.get(key);
          if (value === undefined) return null;
          return options.type === "json" ? JSON.parse(value) : value;
        },
        async put(key, value) {
          values.set(key, value);
        },
        async list({ prefix }) {
          return {
            keys: [...values.keys()].filter(name => name.startsWith(prefix)).map(name => ({ name })),
            list_complete: true
          };
        }
      }
    }
  };
}

function worldState(alertCount, now) {
  return {
    alerts: Array.from({ length: alertCount }, (_, index) => ({
      id: `alert-${index}`,
      expiry: new Date(now + 60 * 60 * 1000).toISOString(),
      mission: { type: "Defense", node: `Node ${index}`, reward: { asString: "Credits" } }
    }))
  };
}

test("notification state advances only for delivered or unrouted items", async () => {
  const now = Date.parse("2026-12-10T12:00:00.000Z");
  const { env, values } = makeEnv({
    state: { categories: { alerts: [] }, seededAt: new Date(now - 60_000).toISOString() }
  });
  let attempts = 0;
  const options = {
    fetchWorldStateImpl: async () => worldState(1, now),
    discordImpl: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary Discord failure");
    }
  };

  const failed = await dispatchNotifications(env, now, options);
  assert.equal(failed.sent, 0);
  assert.equal(failed.failed, 1);
  assert.equal(failed.pending, 1);
  assert.deepEqual(JSON.parse(values.get("notify:state")).categories.alerts, []);

  const retried = await dispatchNotifications(env, now + 5 * 60_000, {
    ...options,
    discordImpl: async () => { attempts += 1; }
  });
  assert.equal(retried.sent, 1);
  assert.equal(retried.pending, 0);
  assert.deepEqual(JSON.parse(values.get("notify:state")).categories.alerts, ["alert:alert-0:Node 0"]);
});

test("notification message cap leaves the remaining new items queued for the next run", async () => {
  const now = Date.parse("2026-12-10T12:00:00.000Z");
  const { env, values } = makeEnv({
    state: { categories: { alerts: [] }, seededAt: new Date(now - 60_000).toISOString() }
  });
  const data = worldState(21, now);
  const first = await dispatchNotifications(env, now, {
    fetchWorldStateImpl: async () => data,
    discordImpl: async () => {}
  });
  assert.equal(first.sent, 20);
  assert.equal(first.pending, 1);
  assert.equal(JSON.parse(values.get("notify:state")).categories.alerts.length, 20);

  const next = await dispatchNotifications(env, now + 5 * 60_000, {
    fetchWorldStateImpl: async () => data,
    discordImpl: async () => {}
  });
  assert.equal(next.sent, 1);
  assert.equal(next.pending, 0);
  assert.equal(JSON.parse(values.get("notify:state")).categories.alerts.length, 21);
});

test("notification categories without configured channels are recorded without sending", async () => {
  const now = Date.parse("2026-12-10T12:00:00.000Z");
  const { env, values } = makeEnv({
    state: { categories: { alerts: [] }, seededAt: new Date(now - 60_000).toISOString() },
    channels: {}
  });
  let sent = 0;
  const report = await dispatchNotifications(env, now, {
    fetchWorldStateImpl: async () => worldState(1, now),
    discordImpl: async () => { sent += 1; }
  });
  assert.equal(sent, 0);
  assert.equal(report.sent, 0);
  assert.deepEqual(JSON.parse(values.get("notify:state")).categories.alerts, ["alert:alert-0:Node 0"]);
});
