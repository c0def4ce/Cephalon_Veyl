import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUTPUT = path.join(ROOT, "assets", "market", "relics.json");
const DROPS_URL = "https://drops.warframestat.us/data/relics.json";
const WFCD_URL = "https://raw.githubusercontent.com/WFCD/warframe-relic-data/HEAD/data/Relics.min.json";
const USER_AGENT = "CephalonVeyl-Companion/0.3 (+https://ordis-bot.c0def4ce.workers.dev/)";
const TIER_ORDER = ["Lith", "Meso", "Neo", "Axi", "Vanguard", "Requiem"];
const REFINEMENTS = ["Intact", "Exceptional", "Flawless", "Radiant"];

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(30_000)
  });
  if (!response.ok) throw new Error(`${url} responded with HTTP ${response.status}`);
  return response.json();
}

function titleCase(value) {
  const text = String(value ?? "").trim();
  return text ? text[0].toUpperCase() + text.slice(1).toLowerCase() : "";
}

function mergeRelics(dropPayload, wfcdPayload) {
  const dropRecords = Array.isArray(dropPayload?.relics) ? dropPayload.relics : [];
  const wfcdRelics = Array.isArray(wfcdPayload) ? wfcdPayload : (wfcdPayload?.relics ?? []);
  const metadata = new Map(wfcdRelics.map(relic => [String(relic?.name ?? ""), relic]));
  const grouped = new Map();

  for (const record of dropRecords) {
    const tier = titleCase(record?.tier);
    const shortName = String(record?.relicName ?? "").trim();
    if (!tier || !shortName) continue;
    const name = `${tier} ${shortName}`;
    let relic = grouped.get(name);
    if (!relic) {
      const meta = metadata.get(name);
      const vaulted = meta?.vaultInfo?.vaulted;
      const locations = new Map();
      for (const location of Array.isArray(meta?.locations) ? meta.locations : []) {
        const place = String(location?.location ?? "").trim();
        const chance = Number(location?.chance);
        if (!place || !Number.isFinite(chance)) continue;
        const previous = locations.get(place);
        if (!previous || chance > previous.chance) {
          locations.set(place, { location: place, chance, rarity: location?.rarity ?? null });
        }
      }
      relic = {
        name,
        tier,
        shortName,
        vaulted: typeof vaulted === "boolean" ? vaulted : null,
        market: meta?.warframeMarket?.urlName ?? null,
        rewards: {},
        locations: [...locations.values()]
          .sort((a, b) => b.chance - a.chance)
          .slice(0, 8)
      };
      grouped.set(name, relic);
    }
    const state = REFINEMENTS.find(refinement => refinement.toLowerCase() === String(record?.state ?? "").toLowerCase());
    if (!state || !Array.isArray(record?.rewards)) continue;
    relic.rewards[state] = record.rewards
      .map(reward => ({
        name: String(reward?.itemName ?? "").trim(),
        rarity: String(reward?.rarity ?? "Unknown"),
        chance: Number(reward?.chance)
      }))
      .filter(reward => reward.name && Number.isFinite(reward.chance));
  }

  return [...grouped.values()]
    .filter(relic => Object.keys(relic.rewards).length > 0)
    .sort((a, b) => {
      const tier = TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier);
      return tier || a.shortName.localeCompare(b.shortName);
    });
}

const [dropPayload, wfcdPayload] = await Promise.all([fetchJson(DROPS_URL), fetchJson(WFCD_URL)]);
const relics = mergeRelics(dropPayload, wfcdPayload);
if (relics.length < 500) throw new Error(`Relic merge produced only ${relics.length} relics; refusing to overwrite the catalogue.`);

const payload = {
  source: "https://drops.warframestat.us/data/relics.json + https://github.com/WFCD/warframe-relic-data",
  fetchedAt: new Date().toISOString(),
  count: relics.length,
  vaultedKnown: relics.filter(relic => relic.vaulted !== null).length,
  relics
};

await mkdir(path.dirname(OUTPUT), { recursive: true });
await writeFile(OUTPUT, `${JSON.stringify(payload)}\n`);
const output = await stat(OUTPUT);
console.log(`Wrote ${relics.length} relics (${payload.vaultedKnown} with vault status) to ${path.relative(ROOT, OUTPUT)} — ${(output.size / 1024).toFixed(0)} KB`);
