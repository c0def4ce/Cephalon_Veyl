import { test } from "node:test";
import assert from "node:assert/strict";
import { handleReaction } from "../src-workers/roles.js";

const GUILD_ID = "12345678901234567";
const MESSAGE_ID = "22345678901234567";
const USER_ID = "32345678901234567";
const CURRENT_ROLE = "42345678901234567";
const OTHER_ROLE = "52345678901234567";
const EXPLICIT_REPLACEMENT_ROLE = "62345678901234567";

function makeEnv(mapping) {
  const key = `rr:${GUILD_ID}:${MESSAGE_ID}`;
  return {
    DISCORD_CLIENT_ID: "62345678901234567",
    DISCORD_TOKEN: "test-token",
    ORDIS_KV: {
      async get(name, options) {
        if (name !== key) return null;
        return options?.type === "json" ? mapping : JSON.stringify(mapping);
      }
    }
  };
}

test("exclusive reaction roles grant the selected role and remove sibling menu roles once", async () => {
  const mapping = {
    "⚙️": { roleId: CURRENT_ROLE, replaceRoles: true, replaceRoleIds: [EXPLICIT_REPLACEMENT_ROLE] },
    "🔥": { roleId: OTHER_ROLE, replaceRoles: true },
    "⭐": { roleId: OTHER_ROLE, replaceRoles: true },
    "💧": { roleId: CURRENT_ROLE, replaceRoles: true }
  };
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    return new Response(null, { status: 204 });
  };

  try {
    await handleReaction(makeEnv(mapping), {
      guild_id: GUILD_ID,
      message_id: MESSAGE_ID,
      user_id: USER_ID,
      emoji: { id: null, name: "⚙️" }
    }, true);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(calls.map(call => call.method), ["PUT", "DELETE", "DELETE"]);
  assert.ok(calls[0].url.endsWith(`/roles/${CURRENT_ROLE}`));
  assert.deepEqual(calls.slice(1).map(call => call.url.match(/\/roles\/(\d+)$/)?.[1]).sort(), [
    OTHER_ROLE,
    EXPLICIT_REPLACEMENT_ROLE
  ].sort());
});

test("reaction roles remain additive unless replacement is enabled", async () => {
  const mapping = {
    "⚙️": { roleId: CURRENT_ROLE, replaceRoles: false },
    "🔥": { roleId: OTHER_ROLE, replaceRoles: false }
  };
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), method: options.method });
    return new Response(null, { status: 204 });
  };

  try {
    await handleReaction(makeEnv(mapping), {
      guild_id: GUILD_ID,
      message_id: MESSAGE_ID,
      user_id: USER_ID,
      emoji: { id: null, name: "⚙️" }
    }, true);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(calls.map(call => call.method), ["PUT"]);
  assert.ok(calls[0].url.endsWith(`/roles/${CURRENT_ROLE}`));
});
