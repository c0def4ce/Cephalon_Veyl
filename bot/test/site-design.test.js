import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("../../", import.meta.url);
const read = file => fs.readFileSync(new URL(file, root), "utf8");

test("operational dark interface is the pre-paint default", () => {
  const html = read("index.html");
  const app = read("app.js");
  assert.match(html, /<meta name="theme-color" content="#08090b">/);
  assert.match(html, /saved\.prefs\.theme === "light"\s*\?\s*"light"\s*:\s*"dark"/);
  assert.match(app, /theme: "dark"/);
  assert.doesNotMatch(app, /theme: "light"/);
});

test("design tokens and component overrides implement the new direction", () => {
  const css = read("styles.css");
  assert.match(css, /--gold-bright:\s*#f0d59a/);
  assert.match(css, /--red-bright:\s*#f0444e/);
  assert.match(css, /--red-glow:/);
  assert.match(css, /background:\s*var\(--red-bright\)/);
  assert.match(css, /@keyframes pulse/);
  assert.match(css, /\.orbiter-ambient/);
});

test("responsive layout covers desktop, tablet and mobile breakpoints", () => {
  const css = read("styles.css");
  for (const width of ["1200px", "900px", "620px"]) {
    assert.ok(css.includes(width), `missing breakpoint ${width}`);
  }
});

test("navigation and skip link are keyboard accessible", () => {
  const html = read("index.html");
  const css = read("styles.css");
  assert.match(html, /<a class="skip-link" href="#mainContent">/);
  assert.match(html, /<main[^>]*class="[^"]*main-area[^"]*"[^>]*id="mainContent"/);
  assert.match(html, /id="menuToggle"[^>]*aria-controls="[^"]+"[^>]*aria-expanded="false"/);
  assert.match(html, /id="orbitNav"[^>]*aria-label=/);
  assert.match(css, /\.skip-link:focus/);
  assert.match(css, /:focus-visible/);
});

test("public pages offer bot install instead of a personal Discord invite", () => {
  const html = read("index.html");
  const app = read("app.js");
  assert.doesNotMatch(app, /discord\.gg/i);
  assert.doesNotMatch(html, /discord\.gg/i);
  assert.doesNotMatch(app, /JOIN THE CEPHALON VEYL DISCORD SERVER/i);
  assert.doesNotMatch(app, /follow community updates in Discord/i);
  assert.doesNotMatch(html, /Join the Cephalon Veyl Discord community/i);
  assert.match(app, /const CEPHALON_VEYL_ADD_TO_SERVER_URL = "https:\/\/discord\.com\/oauth2\/authorize/);
  assert.match(html, /href="https:\/\/discord\.com\/oauth2\/authorize\?client_id=1579898887999725610/);
});

test("item icons have bounded dimensions and contain their artwork", () => {
  const css = read("styles.css");
  assert.match(css, /\.item-image\s*\{[^}]*width:\s*30px[^}]*height:\s*30px[^}]*object-fit:\s*contain/s);
  assert.match(css, /\.goal-row\s+\.item-image\s*\{[^}]*width:\s*34px[^}]*height:\s*34px/s);
});

test("module welcome artwork icons are sized as icons, not hero images", () => {
  const css = read("styles.css");
  const app = read("app.js");
  assert.match(css, /\.welcome-icon\s*\{[^}]*width:\s*28px[^}]*height:\s*28px[^}]*object-fit:\s*contain/s);
  assert.match(css, /\.welcome-artwork\s*\{[^}]*display:\s*inline-flex/s);
  assert.match(app, /primeIcon\(artwork\[0\], "welcome-icon"\)/);
});

test("world state groups multi-mission sorties/archon hunts into separate mission rows", () => {
  const app = read("app.js");
  const css = read("styles.css");
  assert.match(app, /missions:\s*variants\.map/);
  assert.match(app, /missions:\s*missions\.map/);
  assert.match(app, /world-mission-list/);
  assert.match(css, /\.world-mission-row\s*\{/);
  assert.match(css, /\.world-state-grid\s*\{/);
});
