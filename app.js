const STORE_KEY = "ordis.state.v1";
const SESSION_START = Date.now();
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SAMPLE_NOTE = "SAMPLE DATA // THIS FEED IS NOT CONNECTED";
const ORDIS_DISCORD_INVITE = "https://discord.gg/4m3Ya3Yqz9";
const WARFRAME_ITEM_IMAGES = {
  "Arcane Energize": "ArcaneProjectionBI.png",
  "Wisp Prime": "WispPrime.png",
  "Wisp Prime Set": "WispPrime.png",
  "Galvanized Diffusion": "WeaponFireIterationsSPModMods.jpg",
  "Primed Continuity": "AbilityDurationMod.jpg",
  "Ash Prime": "AshPrime.png",
  "Ash Prime Set": "AshPrime.png",
  "Orokin Catalyst": "ComponentCatalyst.png",
  "Kavasa Prime Kubrow Collar": "KubrowCollarPrimeA.png",
  Rubico: "Rubico.png",
  Soma: "Soma.png",
  Lenz: "Lenz.png",
  Kohm: "Kohm.png",
  "Kuva Bramma": "KuvaGrnBow.png",
  "Kuva Hek": "KuvaHek.png",
  "Kuva Nukor": "KuvaNukor.png",
  "Kuva Ogris": "KuvaLichOgrisSkin.png",
  "Lith C1": "RelicLithA.png",
  "Meso A1": "RelicMesoA.png",
  "Neo B2": "RelicNeoA.png"
};

const defaults = {
  lastView: "Overview",
  watchlist: ["Arcane Energize", "Wisp Prime Set", "Galvanized Diffusion"],
  progress: { masteryRank: "", masteryXp: "", goals: [] },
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
const TIMER_ICONS = {
  Alerts: "star-chart-alert-node.png", Fissures: "star-chart-void-fissure-node.png", Invasions: "star-chart-invasion-node.png",
  Sorties: "star-chart-sortie-node.png", Arbitrations: "star-chart-arbitration-node.png", "Archon Hunts": "ArchonHunter.png",
  "Global Boosts": "star-chart-node-container.png", Events: "star-chart-alert-node.png", "Open World": "star-chart-landscape-node.png",
  Nightwave: "Nightwave.png", "Steel Path": "star-chart-steel-meridian-node.png", Archimedea: "star-chart-arbitration-node.png",
  Syndicate: "star-chart-steel-meridian-node.png", "Void Trader": "star-chart-node-container.png", "Prime Resurgence": "star-chart-node-container.png",
  "Daily Deals": "star-chart-node-container.png", Duviri: "star-chart-landscape-node.png", "Kuva Fortress": "star-chart-kuva-flood-node.png",
  "Sentient Outpost": "star-chart-node-container.png", Synthesis: "star-chart-node-container.png", Descendia: "star-chart-landscape-node.png",
  Conclave: "star-chart-steel-meridian-node.png", "Clan Initiative": "star-chart-node-container.png", News: "star-chart-alert-node.png"
};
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
  { icon: "riven-splicer.png", tone: "gold", title: "Riven listing matched", detail: "Rubico · Critical Chance", time: "2 MIN AGO" },
  { icon: "star-chart-void-fissure-node.png", tone: "blue", title: "World-state update", detail: "New Void Fissure detected", time: "14 MIN AGO" },
  { icon: "star-chart-node-container.png", tone: "violet", title: "Discord relay not connected", detail: "ORDIS bot is not configured", time: "1 HOUR AGO" },
  { icon: "star-chart-kuva-siphon-node.png", tone: "red", title: "Lich watchlist updated", detail: "Kuva weapon filter saved", time: "3 HOURS AGO" }
];

const viewCopy = {
  "Overview": ["Welcome back, <em>Operator.</em>", "Your systems are ready. Here's what's happening across the Origin System."],
  "World State": ["Origin System <em>Intel.</em>", "Review current activities, rotations and event intelligence."],
  "Progress Tracker": ["Operator <em>Progress.</em>", "Keep a private, manual record of mastery and collection goals on this device."],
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
let worldStateStale = false;
let worldStateRefreshing = false;

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null") || {};
    return {
      ...clone(defaults),
      ...saved,
      watchlist: Array.isArray(saved.watchlist) ? saved.watchlist : clone(defaults.watchlist),
      progress: { ...clone(defaults.progress), ...(saved.progress || {}), goals: Array.isArray(saved.progress?.goals) ? saved.progress.goals : [] },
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

function uiIcon(file, className = "") {
  return `<img class="${className}" src="assets/warframe/ui/${file}" alt="" loading="lazy" decoding="async">`;
}

function categoryIcon(category, className = "") {
  return uiIcon(TIMER_ICONS[category] || "star-chart-node-container.png", className);
}

function warframeItemIcon(name) {
  const image = WARFRAME_ITEM_IMAGES[name];
  return image
    ? `<img class="item-image" src="assets/warframe/${image}" alt="" loading="lazy" decoding="async">`
    : uiIcon("star-chart-node-container.png", "item-image item-fallback");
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

function progressModuleMarkup() {
  const goals = state.progress.goals;
  const mastered = goals.filter(goal => goal.mastered).length;
  const percent = goals.length ? Math.round(mastered / goals.length * 100) : 0;
  return `<div class="module-grid two-col progress-layout">
    <section class="panel module-panel progress-panel"><div class="eyebrow">OPERATOR PROFILE</div><h3 class="panel-title">Progress log <span class="local-stamp">LOCAL ONLY</span></h3>
      <p class="muted-note">Record your own mastery details. ORDIS does not read your Warframe account.</p>
      <div class="progress-inputs"><label class="search-field"><span>MASTERY RANK</span><input type="number" min="0" max="34" step="1" data-progress-field="masteryRank" value="${escapeHtml(state.progress.masteryRank)}" placeholder="e.g. 18"></label><label class="search-field"><span>MASTERY XP (OPTIONAL)</span><input type="number" min="0" step="1" data-progress-field="masteryXp" value="${escapeHtml(state.progress.masteryXp)}" placeholder="Enter from in-game profile"></label></div>
      <div class="progress-meter"><div><strong>${mastered} / ${goals.length}</strong><span>TRACKED ITEMS MASTERED</span></div><div class="meter-track"><span style="width:${percent}%"></span></div><small>${percent}% of your manually tracked list complete</small></div>
    </section>
    <section class="panel module-panel"><div class="eyebrow">COLLECTION INTEL</div><h3 class="panel-title">Add a goal</h3><label class="search-field"><span>ITEM OR MILESTONE</span><input type="text" data-goal-name maxlength="80" placeholder="e.g. Fulmin Prime"></label><label class="select-field wide-field"><span>CATEGORY</span><select data-goal-category><option>Warframe</option><option>Primary</option><option>Secondary</option><option>Melee</option><option>Companion</option><option>Archwing</option><option>Necramech</option><option>Mod</option><option>Quest</option><option>Other</option></select></label><div class="module-actions"><button class="secondary-button" type="button" data-action="add-progress-goal">ADD TO PROGRESS LOG</button></div>
    </section>
  </div>
  <section class="panel module-panel progress-goals"><div class="panel-heading"><div><div class="eyebrow">PERSONAL TRACKING</div><h3>Collection goals</h3></div><span class="local-stamp">SAVED ON THIS DEVICE</span></div>
    ${goals.length ? `<div class="goal-list">${goals.map(goal => `<article class="goal-row${goal.mastered ? " mastered" : ""}"><button class="goal-toggle" type="button" data-action="toggle-progress-goal" data-id="${escapeHtml(goal.id)}" aria-pressed="${Boolean(goal.mastered)}"><span>${goal.mastered ? "✓" : ""}</span>${warframeItemIcon(goal.name)}<div><strong>${escapeHtml(goal.name)}</strong><small>${escapeHtml(goal.category)} · ${goal.mastered ? "MASTERED" : "IN PROGRESS"}</small></div></button><button class="goal-remove" type="button" data-action="remove-progress-goal" data-id="${escapeHtml(goal.id)}" aria-label="Remove ${escapeHtml(goal.name)}">×</button></article>`).join("")}</div>` : emptyState("No goals tracked yet", "Add items or milestones above. Your progress log stays in this browser.")}
  </section>`;
}

const modules = {
  "World State": {
    defaults: { category: "All" },
    markup: f => listModule(chipRow("category", WORLD_CATEGORIES, f.category), worldStateNote()),
    results: f => {
      const rows = SAMPLE.worldState.filter(e => f.category === "All" || e.category === f.category);
      if (!rows.length) return emptyState("No events in this category", "Choose another category to review current activity.");
      return `<div class="world-state-grid">${rows.map(renderWorldEvent).join("")}</div>`;
    }
  },
  "Progress Tracker": {
    defaults: {},
    markup: progressModuleMarkup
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
          <td>${warframeItemIcon(m.name)}${escapeHtml(m.name)}</td>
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
        <td>${warframeItemIcon(r.weapon, "⌁")}${escapeHtml(r.weapon)}</td>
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
        <td><span class="item-glyph" aria-hidden="true">✳</span>${escapeHtml(l.target)}</td>
        <td>${warframeItemIcon(l.weapon)}${escapeHtml(l.weapon)}</td>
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
        <div class="relic-head"><strong>${warframeItemIcon(r.name)}${escapeHtml(r.name)} RELIC</strong><span class="tag${r.vaulted ? " tag-red" : ""}">${r.vaulted ? "VAULTED" : "UNVAULTED"}</span></div>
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
      <section class="panel module-panel"><div class="eyebrow">RELAY HISTORY</div><h3 class="panel-title">Recent notifications</h3><div class="activity-list">${HISTORY.map(h => `<div class="activity-item"><span class="activity-mark ${h.tone}">${uiIcon(h.icon, "activity-image")}</span><div><strong>${h.title}</strong><p>${h.detail}</p><small>${h.time}</small></div></div>`).join("")}</div><p class="muted-note">Sample history for interface preview only.</p></section>
    </div>`
  },
  "Discord": {
    defaults: {},
    markup: () => `<div class="module-grid two-col">
      <section class="panel module-panel"><div class="eyebrow">ORDIS COMMUNITY</div><h3 class="panel-title">Development relay</h3>
        <p class="muted-note">Join the ORDIS development community for project updates, testing and support.</p>
        <a class="external-link" href="${ORDIS_DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">JOIN THE ORDIS DISCORD SERVER ↗</a>
      </section>
      <section class="panel module-panel"><div class="eyebrow">CONNECTION</div><h3 class="panel-title">ORDIS relay</h3>
        ${emptyState("NOT CONNECTED", "The ORDIS bot is not configured yet. No server, channel or permission data is available, and nothing has been connected.")}
      </section>
      <section class="panel module-panel"><div class="eyebrow">ROUTING</div><h3 class="panel-title">Notification settings</h3>${toggleList(NOTIFY_OPTIONS)}<p class="muted-note">Saved on this device. Delivery begins once the bot integration exists.</p></section>
    </div>`
  },
  "Settings": {
    defaults: {},
    markup: () => `<section class="panel module-panel connection-settings"><div class="eyebrow">CONNECTION</div><h3 class="panel-title">ORDIS relay</h3>
      <p class="muted-note">Connect with the ORDIS community for development updates, testing and support.</p>
      <a class="external-link" href="${ORDIS_DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">JOIN THE ORDIS DISCORD SERVER ↗</a>
    </section>
    <section class="panel module-panel account-sync-panel"><div class="eyebrow">ACCOUNT SYNC · NOT AVAILABLE</div><h3 class="panel-title">Warframe profile connection</h3>
      <div class="account-pending"><span class="pending-mark">⌁</span><div><strong>Awaiting Digital Extremes confirmation</strong><p>Account authorization and automatic inventory sync are intentionally on hold until DE confirms an approved integration path and project continuity. ORDIS will never ask for or store your Warframe password.</p></div></div>
      <button class="secondary-button" type="button" disabled aria-disabled="true">ACCOUNT LINKING PENDING APPROVAL</button>
      <p class="muted-note">The Progress Log is manual and saved only in this browser. No account data is sent to ORDIS or Cloudflare.</p>
    </section>
    <section class="panel module-panel"><div class="eyebrow">ARTWORK CREDITS</div><h3 class="panel-title">Warframe item icons</h3>
      <p class="muted-note">Item images are from Warframe’s Public Export. Warframe and its game assets are owned by Digital Extremes. ORDIS is an unofficial fan project and is not endorsed by Digital Extremes.</p>
      <div class="module-actions"><a class="external-link" href="https://wiki.warframe.com/w/Category:Official_Image_Asset" target="_blank" rel="noopener noreferrer">OFFICIAL IMAGE ASSET CATEGORY ↗</a><a class="external-link" href="https://www.warframe.com/en/contentpolicy" target="_blank" rel="noopener noreferrer">WARFRAME CONTENT POLICY ↗</a></div>
    </section>
    <section class="panel module-panel"><div class="eyebrow">DISPLAY AND BEHAVIOUR</div><h3 class="panel-title">Companion preferences</h3>
      ${toggleList(PREF_OPTIONS)}
      <label class="select-field wide-field"><span>DEFAULT VIEW ON LAUNCH</span><select data-pref="prefs.defaultView">${Object.keys(viewCopy).map(v => `<option value="${v}"${v === state.prefs.defaultView ? " selected" : ""}>${v}</option>`).join("")}</select></label>
      <p class="muted-note">Used when "Remember last view" is off.</p></section>
      <section class="panel module-panel"><div class="eyebrow">DATA</div><h3 class="panel-title">Reset</h3><p class="muted-note">Clears preferences, the watchlist and notification routing saved on this device.</p><div class="module-actions"><button class="secondary-button" type="button" data-action="reset">RESET TO DEFAULTS</button></div></section>`
  }
};

function moduleShell(view) {
  const [title, subtitle] = viewCopy[view];
  const artwork = { "World State": ["star-chart-node-container.png", "Origin System chart"], "Progress Tracker": ["star-chart-landscape-node.png", "Warframe collection"], Market: ["star-chart-node-container.png", "Market inventory"], "Riven Watch": ["riven-splicer.png", "Riven mod"], "Lich Intel": ["star-chart-kuva-siphon-node.png", "Kuva siphon"], "Relic Tracker": ["star-chart-arbitration-node.png", "Relic archive"], Notifications: ["star-chart-alert-node.png", "Alerts"], Discord: ["star-chart-node-container.png", "Relay link"], Settings: ["star-chart-node-container.png", "System settings"] }[view];
  return `<section class="welcome-row">
      <div class="welcome-heading"><div class="eyebrow"><span class="eyebrow-line"></span> ORDIS // ${view.toUpperCase()}</div>
      <h1>${title}</h1><p class="subheading">${subtitle}</p></div>
      <div class="welcome-side">${artwork ? `<div class="welcome-artwork">${uiIcon(artwork[0], "welcome-icon")}<span>${artwork[1]}</span></div>` : ""}<div class="date-block"><span>LOCAL SYSTEM TIME</span><strong id="clock">--:--:--</strong><small id="dateLabel">LOCAL TIME</small></div></div>
    </section>${modules[view].markup(filters[view])}
    <footer class="footer"><span>ORDIS // OPERATIONAL RELAY AND DIGITAL INTELLIGENCE SYSTEM</span><span>UNOFFICIAL FAN-MADE COMPANION CONCEPT · NOT AFFILIATED WITH DIGITAL EXTREMES</span></footer>`;
}

function liveExpiry(value) {
  const timestamp = Date.parse(value || "");
  const remaining = timestamp - Date.now();
  // Ignore malformed upstream rotations that would otherwise render century-long timers.
  return Number.isFinite(timestamp) && remaining > 0 && remaining <= 30 * 24 * 60 * 60 * 1000 ? timestamp : null;
}

function worldStateNote() {
  if (!worldStateLive) return SAMPLE.worldState.length ? "WORLD STATE OFFLINE · NO LIVE DATA YET" : "CONNECTING TO WARFRAME STATUS API";
  return `${worldStateStale ? "STALE COPY · LAST GOOD UPDATE" : "LIVE WARFRAME STATUS API"} · ${new Date(worldStateFetchedAt).toLocaleTimeString()}`;
}

function renderWorldEvent(e) {
  const icon = categoryIcon(e.category, "event-icon");
  const timer = e.endsAt
    ? `<strong data-ends="${e.endsAt}">${formatRemaining(e.endsAt - Date.now())}</strong><small>REMAINING</small>`
    : e.progress != null
      ? `<strong>${e.progress}%</strong><small>PROGRESS</small>`
      : `<strong>ACTIVE</strong><small>STATUS</small>`;
  const facts = [e.missionType && ["MISSION", e.missionType], e.node && ["STAR CHART", e.node], e.modifier && ["MODIFIER", e.modifier], e.faction && ["FACTION", e.faction], e.boss && ["TARGET", e.boss], e.level && ["LEVEL", e.level], e.mapType && ["MAP TYPE", e.mapType], e.hazards && ["HAZARDS", e.hazards], e.boon && ["BOON", e.boon]]
    .filter(Boolean);
  const footerLabel = { "Global Boosts": "SYSTEM BOOST", "Daily Deals": "MARKET PRICE", "Void Trader": "TRADER STOCK", Syndicate: "BOUNTY BOARD", "Steel Path": "TESHIN ROTATION", Nightwave: "NIGHTWAVE REPUTATION", Archimedea: "MISSION INTEL", Duviri: "CIRCUIT CHOICES", Synthesis: "SIMARIS TARGET" }[e.category] || "REWARD / INTEL";
  const timing = e.activation && e.activation > Date.now() ? `<small class="starts-at">OPENS IN ${formatRemaining(e.activation - Date.now())}</small>` : "";
  const sourceLink = e.sourceUrl && /^https:\/\//i.test(e.sourceUrl) ? `<a class="external-link event-source" href="${escapeHtml(e.sourceUrl)}" target="_blank" rel="noopener noreferrer">OPEN SOURCE ↗</a>` : "";
  return `<article class="world-event-card">
    <header class="world-event-head"><div class="event-symbol ${e.category.toLowerCase().replace(/\s+/g, "-")}">${icon}</div><div class="world-event-title"><strong>${escapeHtml(e.label)}</strong><small>${escapeHtml(e.location)}</small></div><span class="tag">${escapeHtml(e.tag)}</span></header>
    ${e.description ? `<p class="world-event-description">${escapeHtml(e.description)}</p>` : ""}
    ${sourceLink}
    ${facts.length ? `<div class="world-event-facts">${facts.map(([label, value]) => `<div><small>${escapeHtml(label)}</small><span>${escapeHtml(value)}</span></div>`).join("")}</div>` : ""}
    <footer class="world-event-foot"><div><small>${footerLabel}</small><span>${escapeHtml(e.reward || "No reward details supplied")}</span></div><div class="event-timer">${timing}${timer}</div></footer>
  </article>`;
}

function liveWorldState(data) {
  const rows = [];
  const add = (category, label, tag, location, reward, endsAt, progress, extra = {}) => {
    if (endsAt && endsAt <= Date.now()) return;
    rows.push({ category, label, tag: tag || "ACTIVE", location: location || "Location unavailable", reward: reward || "—", endsAt, progress, ...extra });
  };
  const remaining = list => Array.isArray(list) ? list : [];

  const rewardText = reward => reward?.asString || reward?.items?.map(item => item.name).join(", ") || reward?.countedItems?.map(item => `${item.count}× ${item.type}`).join(", ") || "—";
  remaining(data.fissures).forEach(item => add("Fissures", "Void Fissure", [item.tier, item.isStorm ? "STORM" : "", item.isHard ? "STEEL PATH" : ""].filter(Boolean).join(" · "), item.node, item.missionType, liveExpiry(item.expiry), null, { missionType: item.missionType, node: item.node, faction: item.enemy, description: item.isStorm ? "Void Storm active on this node." : "" }));
  remaining(data.alerts).forEach(item => add("Alerts", "Alert", item.mission?.type, item.mission?.node, rewardText(item.mission?.reward), liveExpiry(item.expiry), null, { missionType: item.mission?.type, node: item.mission?.node, faction: item.mission?.faction, level: item.mission?.minEnemyLevel && `${item.mission.minEnemyLevel}–${item.mission.maxEnemyLevel}` }));
  remaining(data.invasions).filter(item => !item.completed).forEach(item => add("Invasions", "Invasion", `${item.attacker?.faction || "Attacker"} vs ${item.defender?.faction || "Defender"}`, item.node, `Attacker: ${rewardText(item.attacker?.reward)} · Defender: ${rewardText(item.defender?.reward)}`, liveExpiry(item.expiry), Math.floor(item.completion || 0), { node: item.node, faction: `${item.attacker?.faction || "Unknown"} / ${item.defender?.faction || "Unknown"}` }));

  if (data.arbitration && !data.arbitration.expired && data.arbitration.type && data.arbitration.type !== "Unknown" && liveExpiry(data.arbitration.expiry)) {
    const arbitrationNode = String(data.arbitration.node || "");
    const readableNode = arbitrationNode.startsWith("SolNode") ? "Node details unavailable" : arbitrationNode;
    const missionType = data.arbitration.missionType || data.arbitration.type;
    add("Arbitrations", "Arbitration", missionType, readableNode, data.arbitration.rewardPool || "Arbitration rotation", liveExpiry(data.arbitration.expiry), null, { missionType, node: readableNode, faction: data.arbitration.enemy });
  }
  if (data.sortie) remaining(data.sortie.variants).forEach((mission, index) => add("Sorties", `Sortie · ${data.sortie.boss || "Active"}${data.sortie.variants.length > 1 ? ` · ${index + 1}/3` : ""}`, mission.missionType, mission.node, data.sortie.rewardPool || "Sortie reward pool", liveExpiry(data.sortie.expiry), null, { missionType: mission.missionType, node: mission.node, faction: data.sortie.faction, boss: data.sortie.boss, modifier: mission.modifier, description: mission.modifierDescription }));
  if (data.archonHunt) {
    const missions = remaining(data.archonHunt.missions).length ? data.archonHunt.missions : remaining(data.archonHunt.variants);
    missions.forEach((mission, index) => add("Archon Hunts", `Archon Hunt · ${data.archonHunt.boss || "Active"}${missions.length > 1 ? ` · ${index + 1}/${missions.length}` : ""}`, mission.type || mission.missionType || data.archonHunt.faction, mission.node, data.archonHunt.rewardPool || "Archon Hunt reward pool", liveExpiry(data.archonHunt.expiry), null, { missionType: mission.type || mission.missionType, node: mission.node, faction: data.archonHunt.faction, boss: data.archonHunt.boss, description: [mission.nightmare && "Nightmare mission", mission.archwingRequired && "Archwing required", mission.isSharkwing && "Archwing underwater"].filter(Boolean).join(" · "), hazards: Array.isArray(mission.levelAuras) ? mission.levelAuras.map(aura => typeof aura === "string" ? aura : aura.name || aura.description || "").filter(Boolean).join(", ") : "" }));
  }
  remaining(data.globalUpgrades).forEach(boost => add("Global Boosts", boost.upgrade || "System Boost", `${boost.operation || "Boost"} ${boost.operationSymbol || ""}${boost.upgradeOperationValue ?? ""}`.trim(), "Origin System", boost.upgrade || "Global upgrade", liveExpiry(boost.expiry), null, { description: "Active system-wide booster", boon: `${boost.operation || "Boost"} ${boost.operationSymbol || ""}${boost.upgradeOperationValue ?? ""}`.trim() }));
  remaining(data.events).forEach(event => add("Events", event.name || "System Event", event.tooltip || "EVENT", event.node || event.victimNode || "Origin System", rewardText(event.reward) !== "—" ? rewardText(event.reward) : event.description, liveExpiry(event.expiry), null, { node: event.node || event.victimNode, faction: event.faction, description: event.description || event.tooltip }));
  const now = Date.now();
  const nightwave = data.nightwave;
  remaining(nightwave?.activeChallenges).filter(challenge => (challenge.isPermanent || !challenge.expiry || liveExpiry(challenge.expiry)) && !challenge.desc?.includes("[PH]")).forEach(challenge => add("Nightwave", challenge.title || "Nightwave Challenge", [challenge.isElite ? "ELITE" : "", challenge.isDaily ? "DAILY" : "WEEKLY"].filter(Boolean).join(" · "), "Nightwave", `${challenge.reputation ?? 0} Standing`, liveExpiry(challenge.expiry), null, { description: challenge.desc, faction: challenge.isPermanent ? "Permanent" : "Limited time" }));
  if (data.steelPath) {
    const currentReward = data.steelPath.currentReward;
    if (currentReward) add("Steel Path", "Steel Path · Teshin's Offering", `${currentReward.cost ?? "—"} STEEL ESSENCE`, "Teshin · weekly rotation", currentReward.name || "Current Steel Path offering", liveExpiry(data.steelPath.expiry), null, { boon: currentReward.cost != null ? `${currentReward.cost} Steel Essence` : "Current weekly reward", description: `Rotation refreshes in ${data.steelPath.remaining || "the listed rotation window"}.` });
    if (data.steelPath.incursions?.expiry) add("Steel Path", "Steel Path Incursions", "DAILY ROTATION", "Steel Path Star Chart", "Daily Incursion rotation window", liveExpiry(data.steelPath.incursions.expiry), null, { description: "The feed supplies the daily rotation window but not mission names." });
  }
  remaining(data.archimedeas).filter(missionSet => liveExpiry(missionSet.expiry)).forEach(missionSet => {
    const missionNames = remaining(missionSet.missions).map(mission => mission.missionType).filter(Boolean);
    const personal = remaining(missionSet.personalModifiers).map(modifier => modifier.name).filter(Boolean);
    remaining(missionSet.missions).forEach((mission, index) => add("Archimedea", `Archimedea · ${mission.missionType || "Mission"}`, mission.deviation?.name || "MISSION DEVIATION", "Whispers in the Walls", mission.faction || "Archimedea mission", liveExpiry(missionSet.expiry), null, { missionType: mission.missionType, faction: mission.faction, modifier: mission.deviation?.name, description: mission.deviation?.description, hazards: remaining(mission.risks).map(risk => `${risk.isHard ? "Elite" : "Standard"}: ${risk.name}${risk.description ? ` — ${risk.description}` : ""}`).join(" · "), boon: index === 0 && personal.length ? `Personal modifiers: ${personal.join(", ")}` : "" }));
  });
  const syndicateGroups = new Map();
  remaining(data.syndicateMissions).filter(mission => !mission.expiry || liveExpiry(mission.expiry)).forEach(mission => {
    const key = mission.syndicate || "Syndicate";
    if (!syndicateGroups.has(key)) syndicateGroups.set(key, { jobs: new Map(), nodes: new Set(), expiries: [] });
    const group = syndicateGroups.get(key);
    remaining(mission.nodes).forEach(node => group.nodes.add(node));
    if (liveExpiry(mission.expiry)) group.expiries.push(liveExpiry(mission.expiry));
    remaining(mission.jobs).forEach(job => {
      const label = `${job.type || "Assignment"}${job.enemyLevels?.length ? ` · Lv ${job.enemyLevels[0]}–${job.enemyLevels[job.enemyLevels.length - 1]}` : ""}`;
      group.jobs.set(label, job);
    });
  });
  syndicateGroups.forEach((group, syndicate) => {
    const jobs = [...group.jobs.keys()];
    if (!jobs.length && !group.nodes.size) return;
    add("Syndicate", `${syndicate} Assignments`, jobs.length ? `${jobs.length} JOB TYPES` : "ACTIVE NODES", [...group.nodes].join(", ") || "Syndicate mission board", jobs.join(" · ") || `${group.nodes.size} syndicate mission nodes`, group.expiries.length ? Math.min(...group.expiries) : null, null, { faction: syndicate, description: jobs.length ? "Current syndicate jobs and level ranges." : "Active syndicate mission nodes from the live feed." });
  });
  remaining(data.dailyDeals).filter(deal => liveExpiry(deal.expiry)).forEach(deal => add("Daily Deals", `Daily Deal · ${deal.item || "Item"}`, `${deal.discount ?? ""}% OFF`, "Market daily rotation", `${deal.salePrice ?? "—"} Platinum · was ${deal.originalPrice ?? "—"} Platinum · ${deal.sold ?? 0}/${deal.total ?? "—"} sold`, liveExpiry(deal.expiry), null, { description: "Time-limited in-game Market discount." }));
  const trader = data.voidTrader;
  if (trader && liveExpiry(trader.expiry)) {
    const active = Date.parse(trader.activation || "") <= now;
    const inventory = remaining(trader.inventory).map(item => item.item).filter(Boolean);
    add("Void Trader", `${trader.character || "Void Trader"} ${active ? "in Relay" : "Visit"}`, active ? "IN RELAY" : "UPCOMING", trader.location, inventory.length ? inventory.slice(0, 5).join(", ") : active ? "No inventory items supplied" : `Visit begins ${new Date(trader.activation).toLocaleString()}`, liveExpiry(trader.expiry), null, { activation: active ? null : Date.parse(trader.activation), description: active ? `${inventory.length} item(s) in current inventory.` : "Next scheduled visit from the live feed." });
  }
  if (data.duviriCycle?.expiry && liveExpiry(data.duviriCycle.expiry)) {
    const choices = remaining(data.duviriCycle.choices).map(choice => `${choice.category}: ${remaining(choice.choices).join(", ")}`).join(" · ");
    add("Duviri", "Duviri Cycle", data.duviriCycle.state || "ACTIVE", "The Duviri Experience", choices || "Current mood", liveExpiry(data.duviriCycle.expiry), null, { mapType: "Duviri", boon: choices, description: "Current Duviri mood and Circuit choices." });
  }
  const vaultTrader = data.vaultTrader;
  if (vaultTrader && liveExpiry(vaultTrader.expiry)) {
    const inventory = remaining(vaultTrader.inventory).map(item => item.item).filter(Boolean);
    const active = Date.parse(vaultTrader.activation || "") <= now;
    add("Prime Resurgence", `${vaultTrader.character || "Varzia"} · Prime Resurgence`, active ? "OFFERINGS ACTIVE" : "ROTATION", vaultTrader.location || "Maroo's Bazaar", inventory.slice(0, 5).join(", ") || "Prime Resurgence offerings", liveExpiry(vaultTrader.expiry), null, { activation: active ? null : Date.parse(vaultTrader.activation), description: inventory.length ? `${inventory.length} current offering(s) in the rotation.` : "Time window and offerings supplied by the current world-state feed." });
  }
  if (data.sentientOutposts?.active && liveExpiry(data.sentientOutposts.expiry)) add("Sentient Outpost", "Murex · Sentient Anomaly", data.sentientOutposts.mission?.type || "ACTIVE", data.sentientOutposts.mission?.node || "Veil Proxima", data.sentientOutposts.mission?.faction || "Sentient Outpost", liveExpiry(data.sentientOutposts.expiry), null, { missionType: data.sentientOutposts.mission?.type, node: data.sentientOutposts.mission?.node, faction: data.sentientOutposts.mission?.faction });
  remaining(data.kuva).filter(mission => liveExpiry(mission.expiry)).forEach(mission => add("Kuva Fortress", "Kuva Fortress Mission", mission.type || mission.missionType, mission.node, mission.enemy || "Kuva mission", liveExpiry(mission.expiry), null, { missionType: mission.type || mission.missionType, node: mission.node, faction: mission.enemy }));
  if (data.simaris?.target) add("Synthesis", `Synthesis Target · ${data.simaris.target}`, data.simaris.isTargetActive ? "ACTIVE" : "NOT ACTIVE", "Cephalon Simaris", data.simaris.isTargetActive ? "Target available for synthesis" : "Target not currently active", null, null, { description: "Target and activity status from the current world-state feed." });
  remaining(data.descendia?.challenges).forEach((challenge, index) => {
    const mode = String(challenge.typeKey || challenge.type || "Challenge").replace(/^DT_?/i, "").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());
    const name = String(challenge.challenge || "Weekly challenge").replace(/^N C_\s*/i, "");
    const auras = remaining(challenge.auras).map(aura => String(aura.name || "").replace(/^Co H\s*/i, "").replace(/\s*Aura$/i, "")).filter(Boolean);
    add("Descendia", `Descendia · ${mode} · ${name}`, auras.length ? auras.join(" · ") : "WEEKLY CHALLENGE", "Tower Challenge", challenge.specs?.map(spec => spec.name?.replace(/^Co H\s*/i, "")).filter(Boolean).join(", ") || `Challenge ${index + 1}`, liveExpiry(data.descendia?.expiry), null, { missionType: mode, mapType: challenge.level?.replace(/\.level$/i, "") || "Descendia", hazards: auras.join(" · "), boon: auras.length ? "Active challenge modifiers" : "Weekly rotation" });
  });
  remaining(data.conclaveChallenges).filter(challenge => liveExpiry(challenge.expiry) && !challenge.rootChallenge).forEach(challenge => add("Conclave", `Conclave · ${challenge.title || "Challenge"}`, challenge.daily ? "DAILY" : "WEEKLY", challenge.mode || "Conclave", challenge.description || "Conclave standing challenge", liveExpiry(challenge.expiry), null, { missionType: challenge.mode, description: `${challenge.amount ?? ""} ${challenge.category || "challenge"}`.trim(), faction: `${challenge.standing ?? 0} Standing` }));
  const news = remaining(data.news).filter(item => {
    const date = Date.parse(item.date || "");
    const expiry = item.expiry ? Date.parse(item.expiry) : null;
    return Number.isFinite(date) && date > now - 14 * DAY && (!expiry || expiry > now) && Boolean(item.message);
  }).sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 12);
  news.forEach(item => add("News", item.message, item.update ? "UPDATE" : item.primeAccess ? "PRIME ACCESS" : item.stream ? "COMMUNITY" : "TRANSMISSION", "Official Warframe news", "Official Warframe announcement", liveExpiry(item.expiry), null, { description: item.date ? `Posted ${new Date(item.date).toLocaleDateString()}.` : "Current Warframe announcement.", sourceUrl: item.link }));
  if (data.faceoffBonus && liveExpiry(data.faceoffBonus.expiry)) add("Global Boosts", "Faceoff Bonus", "ACTIVE BONUS", "Faceoff", "Current Faceoff bonus window", liveExpiry(data.faceoffBonus.expiry), null, { description: data.faceoffBonus.next ? `Next window ${new Date(data.faceoffBonus.next).toLocaleString()}.` : "Current bonus window from the live feed." });
  if (data.clanWeeklyInitiative && liveExpiry(data.clanWeeklyInitiative.expiry)) {
    const initiative = data.clanWeeklyInitiative;
    const thresholds = remaining(initiative.rewwards).map(reward => reward.PointThreshold).filter(Number.isFinite);
    add("Clan Initiative", `Clan Weekly Initiative · Week ${initiative.week ?? "current"}`, "WEEKLY", initiative.bonusRegion || "Origin System", thresholds.length ? `Reward thresholds: ${thresholds.join(" · ")} points` : "Weekly clan initiative", liveExpiry(initiative.expiry), null, { mapType: initiative.bonusRegion, description: "Weekly initiative and bonus region from the live feed." });
  }
  [["Cetus", data.cetusCycle], ["Orb Vallis", data.vallisCycle], ["Cambion Drift", data.cambionCycle], ["Earth", data.earthCycle], ["Zariman", data.zarimanCycle]].forEach(([region, cycle]) => {
    if (cycle?.expiry) add("Open World", `${region} Cycle`, cycle.state || cycle.shortString || "Cycle", region, cycle.state || cycle.shortString || "Open-world cycle", liveExpiry(cycle.expiry), null, { mapType: region, description: "Current open-world environmental cycle" });
  });

  const priority = { Sorties: 0, "Archon Hunts": 1, Archimedea: 2, Arbitrations: 3, Descendia: 4, "Steel Path": 5, Nightwave: 6, "Clan Initiative": 7, Syndicate: 8, Conclave: 9, "Void Trader": 10, "Prime Resurgence": 11, "Daily Deals": 12, Duviri: 13, "Global Boosts": 14, Alerts: 15, Events: 16, Invasions: 17, Fissures: 18, "Open World": 19, News: 20 };
  return rows.sort((a, b) => (priority[a.category] ?? 99) - (priority[b.category] ?? 99) || (a.endsAt || Infinity) - (b.endsAt || Infinity));
}

function updateOverviewWorldState() {
  const list = document.querySelector(".world-panel .event-list");
  const note = document.querySelector(".world-panel .panel-footnote");
  if (!list || !note) return;

  const icons = {};
  const preferred = ["Sorties", "Archon Hunts", "Archimedea", "Descendia", "Arbitrations", "Steel Path", "Nightwave", "Clan Initiative", "Syndicate", "Conclave", "Void Trader", "Prime Resurgence", "Daily Deals", "Duviri", "Global Boosts", "Open World", "Alerts", "Events", "Invasions", "Fissures", "News"];
  const rows = preferred.map(category => SAMPLE.worldState.find(event => event.category === category)).filter(Boolean).slice(0, 6);
  list.innerHTML = rows.length ? rows.map(event => `<div class="event-row"><div class="event-symbol ${event.category.toLowerCase().replaceAll(" ", "-")}">${categoryIcon(event.category, "event-icon")}</div><div class="event-info"><strong>${escapeHtml(event.label)} <span class="tag">${escapeHtml(event.tag)}</span></strong><small>${escapeHtml(event.location)} · ${escapeHtml(event.reward)}</small></div><div class="event-timer">${event.endsAt ? `<strong data-ends="${event.endsAt}">${formatRemaining(event.endsAt - Date.now())}</strong><small>REMAINING</small>` : event.progress != null ? `<strong>${event.progress}%</strong><small>PROGRESS</small>` : `<strong>ACTIVE</strong><small>STATUS</small>`}</div></div>`).join("") : `<div class="state-box"><strong>${worldStateLive ? "No active world events" : "Connecting to live world state"}</strong><span>${worldStateLive ? "The current feed has no active events." : "Waiting for the Warframe Status API."}</span></div>`;
  note.innerHTML = `<span class="pulse-dot"></span> ${worldStateNote()}`;
  const count = document.querySelector(".metric-grid .metric-card:first-child .metric-value");
  if (count) count.textContent = String(SAMPLE.worldState.length).padStart(2, "0");
}

async function refreshWorldState() {
  if (worldStateRefreshing) return;
  worldStateRefreshing = true;
  try {
    const response = await fetch("/api/worldstate", { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!response.ok) throw new Error(`World-state request failed (${response.status})`);
    const data = await response.json();
    SAMPLE.worldState = liveWorldState(data);
    worldStateFetchedAt = Date.parse(data.timestamp) || Date.now();
    worldStateLive = true;
    worldStateStale = false;
    updateOverviewWorldState();
    if (currentView === "World State") refreshResults();
  } catch {
    worldStateStale = worldStateLive || SAMPLE.worldState.length > 0;
    worldStateLive = worldStateStale;
    updateOverviewWorldState();
    if (currentView === "World State") refreshResults();
  } finally {
    worldStateRefreshing = false;
  }
}

function refreshResults() {
  const module = modules[currentView];
  const target = content.querySelector("[data-results]");
  if (module && module.results && target) target.innerHTML = module.results(filters[currentView]);
  if (currentView === "World State") content.querySelector(".module-panel .panel-footnote")?.replaceChildren(Object.assign(document.createElement("span"), { className: "pulse-dot" }), document.createTextNode(` ${worldStateNote()}`));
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
  if (el.dataset.progressField && event.type === "change") {
    state.progress[el.dataset.progressField] = el.value;
    persist();
    if (currentView === "Progress Tracker") setView("Progress Tracker");
    showToast("Local progress saved on this device.");
    return;
  }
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
  } else if (action === "add-progress-goal") {
    const nameInput = content.querySelector("[data-goal-name]");
    const name = nameInput?.value.trim();
    if (!name) return showToast("Enter an item or milestone first.");
    state.progress.goals.push({ id: crypto.randomUUID(), name, category: content.querySelector("[data-goal-category]")?.value || "Other", mastered: false });
    persist();
    setView("Progress Tracker");
    showToast(`${name} added to your local progress log.`);
  } else if (action === "toggle-progress-goal") {
    const goal = state.progress.goals.find(item => item.id === id);
    if (goal) goal.mastered = !goal.mastered;
    persist();
    setView("Progress Tracker");
  } else if (action === "remove-progress-goal") {
    state.progress.goals = state.progress.goals.filter(item => item.id !== id);
    persist();
    setView("Progress Tracker");
    showToast("Goal removed from your local progress log.");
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
setInterval(refreshWorldState, 30 * 1000);
setInterval(updateTimers, 1000);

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
