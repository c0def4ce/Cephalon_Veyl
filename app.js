const STORE_KEY = "ordis.state.v1";
const SESSION_START = Date.now();
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SAMPLE_NOTE = "SAMPLE DATA // THIS FEED IS NOT CONNECTED";

const defaults = {
  lastView: "Overview",
  watchlist: ["Arcane Energize", "Wisp Prime Set", "Galvanized Diffusion"],
  notify: { worldState: true, market: true, riven: false, lich: true },
  prefs: { defaultView: "Overview", rememberView: true, reduceMotion: false, toasts: true }
};

const SAMPLE = {
  worldState: [],
  market: [
    { name: "Arcane Energize", type: "Arcane", price: 96, target: 120, trend: 4.2 },
    { name: "Wisp Prime Set", type: "Warframe", price: 91, target: 85, trend: -1.8 },
    { name: "Galvanized Diffusion", type: "Mod", price: 16, target: 18, trend: -6.5 },
    { name: "Primed Continuity", type: "Mod", price: 45, target: null, trend: 0.7 },
    { name: "Ash Prime Set", type: "Warframe", price: 210, target: null, trend: 2.1 },
    { name: "Orokin Catalyst", type: "Resource", price: 12, target: null, trend: -0.4 },
    { name: "Kavasa Prime Kubrow Collar", type: "Cosmetic", price: 22, target: 25, trend: 1.3 }
  ],
  riven: [
    { weapon: "Rubico", positive: ["Critical Chance", "Critical Damage"], negative: "Fire Rate", price: 180, disposition: 4 },
    { weapon: "Soma", positive: ["Multishot", "Fire Rate"], negative: "Recoil", price: 95, disposition: 3 },
    { weapon: "Lenz", positive: ["Critical Damage", "Status Chance"], negative: "Zoom", price: 260, disposition: 5 },
    { weapon: "Kohm", positive: ["Damage", "Critical Chance"], negative: "Reload Speed", price: 40, disposition: 2 }
  ],
  lich: [
    { target: "Kuva Lich · Sample A", weapon: "Kuva Bramma", element: "Heat", ephemera: "Available", status: "Tracking" },
    { target: "Sister · Sample B", weapon: "Kuva Hek", element: "Cold", ephemera: "Unavailable", status: "Waiting" },
    { target: "Kuva Lich · Sample C", weapon: "Kuva Nukor", element: "Toxin", ephemera: "Available", status: "Ready" },
    { target: "Sister · Sample D", weapon: "Kuva Ogris", element: "Electricity", ephemera: "Unavailable", status: "Tracking" }
  ],
  relics: [
    { name: "Lith C1", vaulted: false, rewards: [["Forma Blueprint", "Common"], ["Ferrite Sample", "Common"], ["Sample Prime Chassis", "Uncommon"], ["Sample Prime Systems", "Uncommon"], ["Sample Prime Neuroptics", "Rare"]] },
    { name: "Meso A1", vaulted: true, rewards: [["Sample Prime Barrel", "Common"], ["Sample Prime Stock", "Uncommon"], ["Sample Prime Receiver", "Rare"]] },
    { name: "Neo B2", vaulted: false, rewards: [["Sample Resource Cache", "Common"], ["Sample Prime Blueprint", "Uncommon"], ["Sample Prime Set", "Rare"]] }
  ]
};

const RARITY_CHANCE = {
  Common: { Intact: 25.33, Exceptional: 23.33, Flawless: 20, Radiant: 16.67 },
  Uncommon: { Intact: 11, Exceptional: 13, Flawless: 17, Radiant: 20 },
  Rare: { Intact: 2, Exceptional: 4, Flawless: 6, Radiant: 10 }
};
const REFINEMENTS = Object.keys(RARITY_CHANCE.Common);
const RIVEN_STATS = [...new Set(SAMPLE.riven.flatMap(r => r.positive))];
const LICH_ELEMENTS = [...new Set(SAMPLE.lich.map(l => l.element))];
const TIMER_ICONS = { Alerts: "◉", Fissures: "✧", Invasions: "⚔", Sorties: "⌖", Arbitrations: "⬡", "Archon Hunts": "✳", Nightwave: "♧" };
const WORLD_CATEGORIES = ["All", ...Object.keys(TIMER_ICONS)];

const NOTIFY_OPTIONS = [
  ["notify.worldState", "World-state alerts", "Fissures, invasions and sortie changes."],
  ["notify.market", "Market watchlist", "Price targets reached on watched items."],
  ["notify.riven", "Riven matches", "New listings that match a saved search."],
  ["notify.lich", "Lich and Sister listings", "Matching Kuva Lich and Sister listings."]
];
const PREF_OPTIONS = [
  ["prefs.rememberView", "Remember last view", "Reopen the view you used last time."],
  ["prefs.reduceMotion", "Reduce motion", "Turn off transitions and hover animations."],
  ["prefs.toasts", "Confirmation messages", "Show short feedback after actions."]
];
const DISCORD_FEATURES = ["Server announcements", "World-state alert posts", "Market and Riven match alerts", "Role-restricted commands"];
const HISTORY = [
  { icon: "◇", tone: "gold", title: "Riven listing matched", detail: "Rubico · Critical Chance", time: "2 MIN AGO" },
  { icon: "◉", tone: "blue", title: "World-state update", detail: "New Void Fissure detected", time: "14 MIN AGO" },
  { icon: "♧", tone: "violet", title: "Discord relay not connected", detail: "ORDIS bot is not configured", time: "1 HOUR AGO" },
  { icon: "✳", tone: "red", title: "Lich watchlist updated", detail: "Kuva weapon filter saved", time: "3 HOURS AGO" }
];

const viewCopy = {
  "Overview": ["Welcome back, <em>Operator.</em>", "Your systems are ready. Here's what's happening across the Origin System."],
  "World State": ["Origin System <em>Intel.</em>", "Review current activities, rotations and event intelligence."],
  "Market": ["Market <em>Intelligence.</em>", "Search listings, compare prices and keep an eye on your saved items."],
  "Riven Watch": ["Riven <em>Surveillance.</em>", "Monitor saved weapon and stat combinations for new listings."],
  "Lich Intel": ["Lich <em>Intelligence.</em>", "Keep track of Kuva Lich and Sister listings and their attributes."],
  "Relic Tracker": ["Relic <em>Archive.</em>", "Explore relic contents, refinement options and Prime part targets."],
  "Notifications": ["Your <em>Notifications.</em>", "Manage the updates and alerts delivered through your connected services."],
  "Discord": ["Community <em>Relay.</em>", "Configure the ORDIS connection for your Discord community."],
  "Settings": ["System <em>Configuration.</em>", "Manage your account, preferences and companion settings."]
};

const content = document.querySelector(".content");
const originalContent = content.innerHTML;
const breadcrumb = document.getElementById("breadcrumbCurrent");
const toast = document.getElementById("toast");
const clone = value => JSON.parse(JSON.stringify(value));
let toastTimer;
let state = loadState();
let currentView = "Overview";
const filters = {};
let worldStateFetchedAt = null;
let worldStateLive = false;

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null") || {};
    return {
      ...clone(defaults),
      ...saved,
      watchlist: Array.isArray(saved.watchlist) ? saved.watchlist : clone(defaults.watchlist),
      notify: { ...defaults.notify, ...(saved.notify || {}) },
      prefs: { ...defaults.prefs, ...(saved.prefs || {}) }
    };
  } catch (error) {
    return clone(defaults);
  }
}

function saveState() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (error) {
    return;
  }
}

function persist() {
  saveState();
  applyPrefs();
}

function applyPrefs() {
  document.body.classList.toggle("reduce-motion", state.prefs.reduceMotion);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function showToast(message) {
  if (!state.prefs.toasts) return;
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function formatRemaining(ms) {
  if (ms <= 0) return "EXPIRED";
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = n => String(n).padStart(2, "0");
  const clock = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return days ? `${days}d ${clock}` : clock;
}

function emptyState(title, text, tone = "") {
  return `<div class="state-box ${tone}"><strong>${escapeHtml(title)}</strong><span>${escapeHtml(text)}</span></div>`;
}

function table(headers, rows) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

function searchField(placeholder, value) {
  return `<label class="search-field"><span>SEARCH</span><input type="search" data-filter="q" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}" autocomplete="off"></label>`;
}

function selectField(key, label, options, value, includeAll = true) {
  const list = includeAll ? ["All", ...options] : options;
  return `<label class="select-field"><span>${label}</span><select data-filter="${key}">${list.map(o => `<option value="${escapeHtml(o)}"${o === value ? " selected" : ""}>${escapeHtml(o)}</option>`).join("")}</select></label>`;
}

function chipRow(key, options, active) {
  return `<div class="chip-row" role="group" aria-label="${key}">${options.map(o => `<button class="chip${o === active ? " active" : ""}" type="button" data-action="set" data-key="${key}" data-value="${escapeHtml(o)}" aria-pressed="${o === active}">${escapeHtml(o)}</button>`).join("")}</div>`;
}

function toggleList(options) {
  return `<div class="toggle-list">${options.map(([path, label, description]) => {
    const [group, key] = path.split(".");
    return `<label class="toggle-row"><span><strong>${label}</strong><small>${description}</small></span><input type="checkbox" data-pref="${path}"${state[group][key] ? " checked" : ""}></label>`;
  }).join("")}</div>`;
}

function listModule(toolbar, note = SAMPLE_NOTE) {
  return `<section class="module-toolbar">${toolbar}</section><section class="panel module-panel"><div data-results></div><div class="panel-footnote"><span class="pulse-dot"></span> ${note}</div></section>`;
}

const modules = {
  "World State": {
    defaults: { category: "All" },
    markup: f => listModule(chipRow("category", WORLD_CATEGORIES, f.category)),
    results: f => {
      const rows = SAMPLE.worldState.filter(e => f.category === "All" || e.category === f.category);
      if (!rows.length) return emptyState("No events in this category", "Choose another category to review current activity.");
      return `<div class="data-list">${rows.map(e => `
        <div class="data-row">
          <div class="event-symbol ${e.category.toLowerCase().replace(/\s+/g, "-")}">${TIMER_ICONS[e.category]}</div>
          <div class="data-main"><strong>${escapeHtml(e.label)} <span class="tag">${escapeHtml(e.tag)}</span></strong><small>${escapeHtml(e.location)}</small></div>
          <div class="data-meta"><small>REWARD</small><span>${escapeHtml(e.reward)}</span></div>
          <div class="event-timer">${e.endsAt
            ? `<strong data-ends="${e.endsAt}">${formatRemaining(e.endsAt - Date.now())}</strong><small>REMAINING</small>`
            : `<strong>${e.progress}%</strong><small>PROGRESS</small>`}</div>
        </div>`).join("")}</div>`;
    }
  },
  "Market": {
    defaults: { q: "", scope: "All" },
    markup: f => listModule(searchField("Search items or types", f.q) + chipRow("scope", ["All", "Watchlist"], f.scope)),
    results: f => {
      const q = f.q.trim().toLowerCase();
      const watched = new Set(state.watchlist);
      const rows = SAMPLE.market.filter(m =>
        (f.scope === "All" || watched.has(m.name)) &&
        (!q || `${m.name} ${m.type}`.toLowerCase().includes(q)));
      if (!rows.length) {
        return f.scope === "Watchlist" && !q
          ? emptyState("Watchlist is empty", "Select WATCH on any item to track it here.")
          : emptyState("No matching items", "Try another item name or type.");
      }
      return table(["ITEM", "TYPE", "LOWEST SELL", "TARGET", "7-DAY TREND", "WATCH"], rows.map(m => {
        const on = watched.has(m.name);
        const trend = `${m.trend > 0 ? "+" : ""}${m.trend.toFixed(1)}%`;
        return `<tr>
          <td><span class="item-glyph">◇</span>${escapeHtml(m.name)}</td>
          <td>${escapeHtml(m.type)}</td>
          <td>${m.price}p</td>
          <td>${m.target ? `${m.target}p` : "—"}</td>
          <td class="${m.trend >= 0 ? "trend-up" : "trend-down"}">${trend}</td>
          <td><button class="watch-toggle${on ? " on" : ""}" type="button" data-action="watch" data-id="${escapeHtml(m.name)}" aria-pressed="${on}">${on ? "WATCHING" : "WATCH"}</button></td>
        </tr>`;
      }));
    }
  },
  "Riven Watch": {
    defaults: { q: "", stat: "All" },
    markup: f => listModule(searchField("Search weapon", f.q) + selectField("stat", "POSITIVE STAT", RIVEN_STATS, f.stat)),
    results: f => {
      const q = f.q.trim().toLowerCase();
      const rows = SAMPLE.riven.filter(r =>
        (!q || r.weapon.toLowerCase().includes(q)) &&
        (f.stat === "All" || r.positive.includes(f.stat)));
      if (!rows.length) return emptyState("No matching Riven listings", "Adjust the weapon or positive stat filter.");
      return table(["WEAPON", "POSITIVE STATS", "NEGATIVE", "PRICE", "DISPOSITION"], rows.map(r => `<tr>
        <td><span class="item-glyph">⌁</span>${escapeHtml(r.weapon)}</td>
        <td>${r.positive.map(escapeHtml).join(" · ")}</td>
        <td>${escapeHtml(r.negative)}</td>
        <td>${r.price}p</td>
        <td class="disposition">${"●".repeat(r.disposition)}${"○".repeat(5 - r.disposition)}</td>
      </tr>`));
    }
  },
  "Lich Intel": {
    defaults: { q: "", element: "All" },
    markup: f => listModule(searchField("Search target or weapon", f.q) + selectField("element", "ELEMENT", LICH_ELEMENTS, f.element)),
    results: f => {
      const q = f.q.trim().toLowerCase();
      const rows = SAMPLE.lich.filter(l =>
        (!q || `${l.target} ${l.weapon}`.toLowerCase().includes(q)) &&
        (f.element === "All" || l.element === f.element));
      if (!rows.length) return emptyState("No matching targets", "Adjust the weapon or element filter.");
      return table(["TARGET", "WEAPON", "ELEMENT", "EPHEMERA", "STATUS"], rows.map(l => `<tr>
        <td><span class="item-glyph">✳</span>${escapeHtml(l.target)}</td>
        <td>${escapeHtml(l.weapon)}</td>
        <td>${escapeHtml(l.element)}</td>
        <td class="${l.ephemera === "Available" ? "trend-up" : "neutral-text"}">${l.ephemera}</td>
        <td>${escapeHtml(l.status)}</td>
      </tr>`));
    }
  },
  "Relic Tracker": {
    defaults: { q: "", refinement: "Intact" },
    markup: f => listModule(searchField("Search relic", f.q) + selectField("refinement", "REFINEMENT", REFINEMENTS, f.refinement, false)),
    results: f => {
      const q = f.q.trim().toLowerCase();
      const rows = SAMPLE.relics.filter(r => !q || r.name.toLowerCase().includes(q));
      if (!rows.length) return emptyState("No matching relics", "Try a different relic name.");
      return rows.map(r => `<div class="relic-block">
        <div class="relic-head"><strong>${escapeHtml(r.name)} RELIC</strong><span class="tag${r.vaulted ? " tag-red" : ""}">${r.vaulted ? "VAULTED" : "UNVAULTED"}</span></div>
        ${table(["REWARD", "RARITY", `${f.refinement.toUpperCase()} CHANCE`], r.rewards.map(([item, rarity]) => `<tr>
          <td>${escapeHtml(item)}</td>
          <td>${rarity}</td>
          <td>${RARITY_CHANCE[rarity][f.refinement].toFixed(2)}%</td>
        </tr>`))}
      </div>`).join("");
    }
  },
  "Notifications": {
    defaults: {},
    markup: () => `<div class="module-grid two-col">
      <section class="panel module-panel"><div class="eyebrow">ALERT ROUTING</div><h3 class="panel-title">Delivery categories</h3>${toggleList(NOTIFY_OPTIONS)}<p class="muted-note">Saved on this device. Delivery begins once the bot and feed integrations exist.</p></section>
      <section class="panel module-panel"><div class="eyebrow">RELAY HISTORY</div><h3 class="panel-title">Recent notifications</h3><div class="activity-list">${HISTORY.map(h => `<div class="activity-item"><span class="activity-mark ${h.tone}">${h.icon}</span><div><strong>${h.title}</strong><p>${h.detail}</p><small>${h.time}</small></div></div>`).join("")}</div><p class="muted-note">Sample history for interface preview only.</p></section>
    </div>`
  },
  "Discord": {
    defaults: {},
    markup: () => `<div class="module-grid two-col">
      <section class="panel module-panel"><div class="eyebrow">OFFICIAL SERVER</div><h3 class="panel-title">Play Warframe</h3>
        <p class="muted-note">The official Warframe Discord server, linked from warframe.com/community.</p>
        <a class="external-link" href="https://discord.com/invite/playwarframe" target="_blank" rel="noopener noreferrer">discord.com/invite/playwarframe ↗</a>
        <div class="module-actions"><button class="secondary-button" type="button" data-action="discord-connect">CONNECT ORDIS BOT</button></div>
      </section>
      <section class="panel module-panel"><div class="eyebrow">CONNECTION</div><h3 class="panel-title">ORDIS relay</h3>
        ${emptyState("NOT CONNECTED", "The ORDIS bot is not configured yet. No server, channel or permission data is available, and nothing has been connected.")}
      </section>
      <section class="panel module-panel"><div class="eyebrow">ROUTING</div><h3 class="panel-title">Notification settings</h3>${toggleList(NOTIFY_OPTIONS)}<p class="muted-note">Saved on this device. Delivery begins once the bot integration exists.</p></section>
    </div>`
  },
  "Settings": {
    defaults: {},
    markup: () => `<section class="panel module-panel"><div class="eyebrow">DISPLAY AND BEHAVIOUR</div><h3 class="panel-title">Companion preferences</h3>
      ${toggleList(PREF_OPTIONS)}
      <label class="select-field wide-field"><span>DEFAULT VIEW ON LAUNCH</span><select data-pref="prefs.defaultView">${Object.keys(viewCopy).map(v => `<option value="${v}"${v === state.prefs.defaultView ? " selected" : ""}>${v}</option>`).join("")}</select></label>
      <p class="muted-note">Used when "Remember last view" is off.</p></section>
      <section class="panel module-panel"><div class="eyebrow">DATA</div><h3 class="panel-title">Reset</h3><p class="muted-note">Clears preferences, the watchlist and notification routing saved on this device.</p><div class="module-actions"><button class="secondary-button" type="button" data-action="reset">RESET TO DEFAULTS</button></div></section>`
  }
};

function moduleShell(view) {
  const [title, subtitle] = viewCopy[view];
  return `<section class="welcome-row">
      <div><div class="eyebrow"><span class="eyebrow-line"></span> ORDIS // ${view.toUpperCase()}</div>
      <h1>${title}</h1><p class="subheading">${subtitle}</p></div>
      <div class="date-block"><span>LOCAL SYSTEM TIME</span><strong id="clock">--:--:--</strong><small id="dateLabel">LOCAL TIME</small></div>
    </section>${modules[view].markup(filters[view])}
    <footer class="footer"><span>ORDIS // OPERATIONAL RELAY AND DIGITAL INTELLIGENCE SYSTEM</span><span>UNOFFICIAL FAN-MADE COMPANION CONCEPT · NOT AFFILIATED WITH DIGITAL EXTREMES</span></footer>`;
}

function liveExpiry(value) {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) && timestamp > Date.now() ? timestamp : null;
}

function liveWorldState(data) {
  const rows = [];
  const add = (category, label, tag, location, reward, endsAt, progress) => {
    if (endsAt && endsAt <= Date.now()) return;
    rows.push({ category, label, tag: tag || "ACTIVE", location: location || "Location unavailable", reward: reward || "—", endsAt, progress });
  };
  const remaining = list => Array.isArray(list) ? list : [];

  remaining(data.fissures).forEach(item => add("Fissures", "Void Fissure", [item.tier, item.isStorm ? "STORM" : "", item.isHard ? "STEEL PATH" : ""].filter(Boolean).join(" · "), item.node, item.missionType, liveExpiry(item.expiry)));
  remaining(data.alerts).forEach(item => add("Alerts", "Alert", item.mission?.type, item.mission?.node, item.mission?.reward?.asString || item.mission?.reward?.items?.map(reward => reward.name).join(", "), liveExpiry(item.expiry)));
  remaining(data.invasions).filter(item => !item.completed).forEach(item => add("Invasions", "Invasion", item.attacker?.faction || item.defender?.faction, item.node, item.attacker?.reward?.asString || item.defender?.reward?.asString, liveExpiry(item.expiry), Math.floor(item.completion || 0)));

  if (data.arbitration) add("Arbitrations", "Arbitration", data.arbitration.missionType, data.arbitration.node, data.arbitration.enemy, liveExpiry(data.arbitration.expiry));
  if (data.sortie) remaining(data.sortie.variants).forEach((mission, index) => add("Sorties", index === 0 ? `Sortie · ${data.sortie.boss || "Active"}` : "Sortie Mission", mission.missionType, mission.node, mission.modifier, liveExpiry(data.sortie.expiry)));
  if (data.archonHunt) remaining(data.archonHunt.variants).forEach((mission, index) => add("Archon Hunts", index === 0 ? `Archon Hunt · ${data.archonHunt.boss || "Active"}` : "Archon Hunt Mission", data.archonHunt.faction, mission.node, mission.missionType, liveExpiry(data.archonHunt.expiry)));

  return rows.sort((a, b) => (a.endsAt || Infinity) - (b.endsAt || Infinity));
}

function updateOverviewWorldState() {
  const list = document.querySelector(".world-panel .event-list");
  const note = document.querySelector(".world-panel .panel-footnote");
  if (!list || !note) return;

  const icons = { Fissures: "✧", Alerts: "◉", Invasions: "⚔", Sorties: "⌖", Arbitrations: "⬡", "Archon Hunts": "✳" };
  const rows = SAMPLE.worldState.slice(0, 6);
  list.innerHTML = rows.length ? rows.map(event => `<div class="event-row"><div class="event-symbol ${event.category.toLowerCase().replaceAll(" ", "-")}">${icons[event.category] || "◉"}</div><div class="event-info"><strong>${escapeHtml(event.label)} <span class="tag">${escapeHtml(event.tag)}</span></strong><small>${escapeHtml(event.location)} · ${escapeHtml(event.reward)}</small></div><div class="event-timer">${event.endsAt ? `<strong data-ends="${event.endsAt}">${formatRemaining(event.endsAt - Date.now())}</strong><small>REMAINING</small>` : `<strong>${event.progress ?? "—"}%</strong><small>PROGRESS</small>`}</div></div>`).join("") : `<div class="state-box"><strong>${worldStateLive ? "No active world events" : "Connecting to live world state"}</strong><span>${worldStateLive ? "The current feed has no active events." : "Waiting for the Warframe Status API."}</span></div>`;
  note.innerHTML = `<span class="pulse-dot"></span> ${worldStateLive ? `LIVE WARFRAME STATUS FEED · UPDATED ${new Date(worldStateFetchedAt).toLocaleTimeString()}` : "LIVE WARFRAME STATUS FEED · SOURCE UNAVAILABLE"}`;
  const count = document.querySelector(".metric-grid .metric-card:first-child .metric-value");
  if (count) count.textContent = String(SAMPLE.worldState.length).padStart(2, "0");
}

async function refreshWorldState() {
  try {
    const response = await fetch("/api/worldstate", { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!response.ok) throw new Error(`World-state request failed (${response.status})`);
    SAMPLE.worldState = liveWorldState(await response.json());
    worldStateFetchedAt = Date.now();
    worldStateLive = true;
    updateOverviewWorldState();
    if (currentView === "World State") refreshResults();
  } catch {
    worldStateLive = false;
    updateOverviewWorldState();
  }
}

function refreshResults() {
  const module = modules[currentView];
  const target = content.querySelector("[data-results]");
  if (module && module.results && target) target.innerHTML = module.results(filters[currentView]);
  updateTimers();
}

function setView(view) {
  if (!(view in viewCopy)) view = "Overview";
  currentView = view;
  if (state.prefs.rememberView) {
    state.lastView = view;
    saveState();
  }
  document.body.classList.toggle("interactive-view", view !== "Overview");
  document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.view === view));
  breadcrumb.textContent = view.toUpperCase();

  if (view === "Overview") {
    content.innerHTML = originalContent;
  } else {
    filters[view] = filters[view] || { ...modules[view].defaults };
    content.innerHTML = moduleShell(view);
    refreshResults();
  }
  updateClock();
  if (view === "Overview") updateOverviewWorldState();
  updateTimers();
  document.getElementById("sidebar").classList.remove("open");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function toggleWatch(name) {
  const index = state.watchlist.indexOf(name);
  if (index >= 0) state.watchlist.splice(index, 1);
  else state.watchlist.push(name);
  persist();
  refreshResults();
  showToast(index >= 0 ? `${name} removed from watchlist.` : `${name} added to watchlist.`);
}

function resetState() {
  if (!window.confirm("Reset ORDIS preferences and watchlist on this device?")) return;
  state = clone(defaults);
  persist();
  setView(currentView);
  showToast("Preferences reset to defaults.");
}

function onControl(event) {
  const el = event.target;
  if (el.dataset.filter) {
    filters[currentView][el.dataset.filter] = el.value;
    refreshResults();
    return;
  }
  if (el.dataset.pref && event.type === "change") {
    const [group, key] = el.dataset.pref.split(".");
    state[group][key] = el.type === "checkbox" ? el.checked : el.value;
    persist();
    showToast("Preference saved.");
  }
}

function onAction(event) {
  const el = event.target.closest("[data-action]");
  if (!el) return;
  const { action, id, key, value } = el.dataset;
  if (action === "set") {
    filters[currentView][key] = value;
    content.querySelectorAll(`[data-action="set"][data-key="${key}"]`).forEach(button => {
      const on = button.dataset.value === value;
      button.classList.toggle("active", on);
      button.setAttribute("aria-pressed", on);
    });
    refreshResults();
  } else if (action === "watch") {
    toggleWatch(id);
  } else if (action === "discord-connect") {
    showToast("Discord bot integration is not configured yet. Nothing was connected.");
  } else if (action === "reset") {
    resetState();
  }
}

function updateClock() {
  const now = new Date();
  const clock = document.getElementById("clock");
  const date = document.getElementById("dateLabel");
  if (clock) clock.textContent = now.toLocaleTimeString([], { hour12: false });
  if (date) date.textContent = now.toLocaleDateString([], { day: "2-digit", month: "short", year: "numeric" }).toUpperCase();
}

function updateTimers() {
  document.querySelectorAll("[data-ends]").forEach(el => {
    el.textContent = formatRemaining(Number(el.dataset.ends) - Date.now());
  });
}

content.addEventListener("input", onControl);
content.addEventListener("change", onControl);
content.addEventListener("click", onAction);

updateOverviewWorldState();
refreshWorldState();
setInterval(refreshWorldState, 60 * 1000);

document.addEventListener("click", event => {
  const navigation = event.target.closest("[data-view]");
  if (navigation) {
    event.preventDefault();
    setView(navigation.dataset.view);
  }
});

const sidebar = document.getElementById("sidebar");
document.getElementById("menuToggle").addEventListener("click", () => {
  sidebar.classList.toggle("open");
});
document.addEventListener("click", event => {
  if (sidebar.classList.contains("open") && !sidebar.contains(event.target) && event.target.id !== "menuToggle") {
    sidebar.classList.remove("open");
  }
});

// Demo-only interactions for remaining static controls: no external API calls.
document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button || button.dataset.view || button.dataset.action || button.id === "menuToggle" || button.id === "globalNotifications") return;
  if (button.classList.contains("primary-button") || button.classList.contains("secondary-button") || button.classList.contains("text-button")) return;
  showToast("ORDIS interface preview — service integration is not configured yet.");
});

applyPrefs();
setView(state.prefs.rememberView ? state.lastView : state.prefs.defaultView);
setInterval(() => {
  updateClock();
  updateTimers();
}, 1000);
