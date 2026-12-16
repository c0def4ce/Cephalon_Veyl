import { test } from "node:test";
import assert from "node:assert/strict";

test("worker command definitions include clan and link commands", async () => {
  const { commandDefinitions } = await import("../src-workers/commands/index.js");
  const defs = commandDefinitions();
  const names = new Set(defs.map(d => d.name));
  assert.ok(names.has("clan"));
  assert.ok(names.has("link"));
  assert.ok(names.has("market"));
  assert.ok(names.has("warframe"));
});

test("clan command has pending subcommand", async () => {
  const { commandDefinitions } = await import("../src-workers/commands/index.js");
  const clan = commandDefinitions().find(d => d.name === "clan");
  assert.ok(clan, "clan command should exist");
  const options = clan.options || [];
  const names = options.flatMap(o => [o.name, ...(o.options || []).map(s => s.name)]);
  assert.ok(names.includes("pending") || JSON.stringify(clan).includes("pending"), "clan should expose pending");
  assert.ok(names.includes("apply") || JSON.stringify(clan).includes("apply"), "clan should expose apply");
  assert.ok(names.includes("applications") || JSON.stringify(clan).includes("applications"), "clan should expose applications");
  assert.ok(names.includes("links") || JSON.stringify(clan).includes("links"), "clan should expose links");
});

test("link command has unlink subcommand", async () => {
  const { commandDefinitions } = await import("../src-workers/commands/index.js");
  const link = commandDefinitions().find(d => d.name === "link");
  assert.ok(link, "link command should exist");
  const names = (link.options || []).map(o => o.name);
  assert.ok(names.includes("unlink") || JSON.stringify(link).includes("unlink"), "link should expose unlink");
});
