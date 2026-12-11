import { test } from "node:test";
import assert from "node:assert/strict";
import { handleDashboard } from "../src-workers/dashboard.js";
import { normalizeAutomod } from "../src-workers/automod.js";

const GUILD_ID = "12345678901234567";
const SESSION_ID = "a".repeat(64);

function makeEnv() {
  const entries = new Map([
    [`session:${SESSION_ID}`, JSON.stringify({
      guilds: [{ id: GUILD_ID, permissions: "32" }]
    })]
  ]);
  return {
    entries,
    env: {
      DISCORD_CLIENT_ID: "12345678901234567",
      ORDIS_KV: {
        async get(key, options = {}) {
          const value = entries.get(key);
          if (value === undefined) return null;
          return options.type === "json" ? JSON.parse(value) : value;
        },
        async put(key, value) {
          entries.set(key, value);
        }
      }
    }
  };
}

test("saving auto-moderation persists without Discord role/member lookups", async () => {
  const { env, entries } = makeEnv();
  const originalFetch = globalThis.fetch;
  let externalRequests = 0;
  globalThis.fetch = async () => {
    externalRequests += 1;
    throw new Error("Auto-moderation saves should not make Discord API requests");
  };

  try {
    const response = await handleDashboard(new Request(`https://ordis.test/api/dashboard/guilds/${GUILD_ID}`, {
      method: "PUT",
      headers: {
        Cookie: `ordis_session=${SESSION_ID}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        automod: {
          enabled: true,
          rules: {
            blockedWords: { enabled: true, words: ["spoiler"] }
          }
        }
      })
    }), env);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(externalRequests, 0);
    const saved = JSON.parse(entries.get(`settings:${GUILD_ID}`));
    assert.equal(saved.automod.enabled, true);
    assert.deepEqual(saved.automod.rules.blockedWords.words, ["spoiler"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("dashboard can toggle replacement mode on an existing reaction role", async () => {
  const { env, entries } = makeEnv();
  const messageId = "22345678901234567";
  const key = `rr:${GUILD_ID}:${messageId}`;
  entries.set(key, JSON.stringify({
    "🔥": { roleId: "32345678901234567", channelId: "42345678901234567" }
  }));
  const response = await handleDashboard(new Request(`https://ordis.test/api/dashboard/guilds/${GUILD_ID}/reaction-roles`, {
    method: "PATCH",
    headers: {
      Cookie: `ordis_session=${SESSION_ID}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ messageId, emoji: "🔥", replaceRoles: true })
  }), env);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, replaceRoles: true });
  assert.equal(JSON.parse(entries.get(key))["🔥"].replaceRoles, true);
});

test("normalizeAutomod accepts comma-separated allowed domains inside array entries", () => {
  const normalized = normalizeAutomod({
    enabled: true,
    rules: {
      links: {
        enabled: true,
        allow: ["example.com, https://www.wiki.warframe.com/w/Main_Page"]
      }
    }
  });
  assert.deepEqual(normalized.rules.links.allow, ["example.com", "wiki.warframe.com"]);
});

test("dashboard HTML script parses cleanly and confirms auto-moderation saves", async () => {
  const { env } = makeEnv();
  const response = await handleDashboard(new Request("https://ordis.test/dashboard"), env);
  assert.equal(response.status, 200);
  const html = await response.text();
  const scriptMatch = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(scriptMatch, "Expected inline script in dashboard HTML");
  assert.doesNotThrow(() => new Function(scriptMatch[1]));
  assert.match(scriptMatch[1], /Auto-moderation enabled and saved\./);
  assert.doesNotMatch(scriptMatch[1], /control\.extra\.value\b/);
});
