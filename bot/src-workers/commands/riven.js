import { ordisEmbed, errorEmbed } from "./embeds.js";
import { command, str, int, CONTEXT } from "../options.js";
import { subcommandOf, argsOf, focusedOf } from "../parse.js";
import { createMarket, MarketError } from "../market.js";
import { getRivenWatches, addRivenWatch, removeRivenWatch, RIVEN_WATCH_LIMIT } from "../storage.js";
import { findItems, resolveItem } from "../../src/modules/market/search.js";

const MAX_PLATINUM = 900_000;
const MAX_POSITIVE_STATS = 3;
const SOURCE_NOTE = "Reference data: riven.market and rivens.wf public listings · not affiliated with either site or Digital Extremes";
const ALERTS_NOTE = "Checks the live riven.market contract board against each saved entry right now. ORDIS does not send background messages for these entries yet.";
const PRIVATE = new Set(["track", "list", "untrack", "alerts"]);

function auctionStats(auction) {
  return (auction.attributes ?? [])
    .map(attribute => `${attribute.positive ? "+" : "-"}${String(attribute.name || attribute.slug || "").replace(/_/g, " ")} ${attribute.value}${attribute.grade ? ` (${attribute.grade})` : ""}`)
    .join(" · ");
}

function matchesWatch(auction, watch) {
  const sameWeapon = auction.weaponSlug === watch.weaponSlug
    || String(auction.name || "").toLowerCase() === String(watch.weaponName || "").toLowerCase();
  if (!sameWeapon) return false;
  if (watch.maxPrice && auction.price > watch.maxPrice) return false;
  const positives = new Set((auction.attributes ?? []).filter(attribute => attribute.positive).map(attribute => String(attribute.name || attribute.slug || "").toLowerCase()));
  return (watch.positive ?? []).every(stat => positives.has(String(stat.name || stat.slug || "").toLowerCase()));
}

function truncate(text, max = 1024) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function unavailable() {
  return { embeds: [errorEmbed("The market reference data is unavailable right now. Try again shortly.")] };
}

async function trackRiven(interaction, env, args, userId) {
  const market = createMarket(env);
  const weapons = await market.rivenWeapons();
  const attributes = await market.rivenAttributes();

  const weaponResult = resolveItem(weapons, args.weapon);
  if (!weaponResult.item) {
    const hint = weaponResult.ambiguous ? `Did you mean: ${weaponResult.ambiguous.map(w => w.name).join(", ")}?` : "No riven weapon matches that name.";
    return { embeds: [errorEmbed(hint)] };
  }
  const weapon = weaponResult.item;

  const positive = [];
  for (const key of ["stat_1", "stat_2", "stat_3"]) {
    const value = args[key];
    if (!value) continue;
    const result = resolveItem(attributes, value);
    if (!result.item) return { embeds: [errorEmbed(`"${truncate(value, 60)}" is not a known riven stat. Use /riven stats to search.`)] };
    const stat = result.item;
    if (stat.negativeOnly) return { embeds: [errorEmbed(`${stat.name} can only appear as a negative stat, so it cannot be tracked as positive.`)] };
    if (stat.exclusiveTo.length > 0 && weapon.rivenType && !stat.exclusiveTo.includes(weapon.rivenType)) {
      return { embeds: [errorEmbed(`${stat.name} does not apply to ${weapon.rivenType} rivens.`)] };
    }
    if (positive.some(s => s.slug === stat.slug)) return { embeds: [errorEmbed(`${stat.name} is listed more than once.`)] };
    positive.push({ slug: stat.slug, name: stat.name });
  }
  if (positive.length > MAX_POSITIVE_STATS) return { embeds: [errorEmbed(`Choose at most ${MAX_POSITIVE_STATS} positive stats.`)] };

  const id = await addRivenWatch(env.ORDIS_KV, userId, {
    weaponSlug: weapon.slug,
    weaponName: weapon.name,
    positive,
    maxPrice: args.max_price ?? null,
    note: args.note ?? null
  });
  if (id === null) return { embeds: [errorEmbed(`You can track up to ${RIVEN_WATCH_LIMIT} rivens. Remove one with /riven untrack.`)] };

  return {
    embeds: [ordisEmbed({
      title: "RIVEN // TRACKING SAVED",
      description: `Entry #${id} saved for **${weapon.name}**.`,
      fields: [
        { name: "POSITIVE STATS", value: positive.length ? positive.map(s => s.name).join(", ") : "Any", inline: false },
        { name: "MAX PRICE", value: args.max_price ? `${args.max_price}p` : "Not set", inline: true },
        { name: "ALERTS", value: ALERTS_NOTE, inline: false }
      ]
    })]
  };
}

const rivenCommand = {
  definition: command("riven", "Riven weapon reference and tracking.", {
    contexts: CONTEXT.ALL,
    options: [
      { type: 1, name: "weapons", description: "Search riven-compatible weapons.", options: [str("query", "Part of a weapon name.", { required: true })] },
      { type: 1, name: "stats", description: "Search riven stat attributes.", options: [str("query", "Part of a stat name.", { required: true })] },
      {
        type: 1, name: "track", description: "Save a riven you want to track (only you can see it).",
        options: [
          str("weapon", "Weapon name or slug.", { required: true, autocomplete: true }),
          str("stat_1", "Positive stat.", { autocomplete: true }),
          str("stat_2", "Positive stat.", { autocomplete: true }),
          str("stat_3", "Positive stat.", { autocomplete: true }),
          int("max_price", "Highest platinum you would pay.", { min: 1, max: MAX_PLATINUM }),
          str("note", "Personal note (max 100 characters).", { maxLength: 100 })
        ]
      },
      { type: 1, name: "list", description: "List your tracked rivens (only you can see it).", options: [] },
      { type: 1, name: "untrack", description: "Remove a tracked riven by its ID.", options: [int("id", "ID shown by /riven list.", { required: true, min: 1 })] },
      { type: 1, name: "alerts", description: "Check live riven auctions against your tracked entries.", options: [] }
    ]
  }),
  module: "riven",
  ephemeral: interaction => PRIVATE.has(subcommandOf(interaction)),
  async autocomplete(interaction, env) {
    const focus = focusedOf(interaction);
    if (!focus) return [];
    const market = createMarket(env);
    const source = focus.name === "weapon" ? await market.rivenWeapons() : await market.rivenAttributes();
    return findItems(source, focus.value, 25).map(item => ({ name: truncate(item.name, 100), value: item.slug }));
  },
  async execute(interaction, env) {
    const sub = subcommandOf(interaction);
    const args = argsOf(interaction);
    const userId = interaction.member?.user?.id ?? interaction.user?.id;
    const market = createMarket(env);

    try {
      if (sub === "weapons") {
        const matches = findItems(await market.rivenWeapons(), args.query, 10);
        return {
          embeds: [ordisEmbed({
            title: "RIVEN // WEAPONS",
            description: matches.length === 0
              ? "No riven weapons match that name."
              : matches.map(w => `**${w.name}** · ${w.rivenType ?? "type unknown"} · disposition ${w.disposition ?? "—"} · mastery ${w.reqMasteryRank ?? "—"}`).join("\n"),
            fields: [{ name: "SOURCE", value: SOURCE_NOTE, inline: false }]
          })]
        };
      }

      if (sub === "stats") {
        const matches = findItems(await market.rivenAttributes(), args.query, 10);
        return {
          embeds: [ordisEmbed({
            title: "RIVEN // STATS",
            description: matches.length === 0
              ? "No riven stats match that name."
              : matches.map(a => `**${a.name}** · \`${a.slug}\` · ${a.unit ?? "flat"}${a.negativeOnly ? " · negative only" : ""}`).join("\n"),
            fields: [{ name: "SOURCE", value: SOURCE_NOTE, inline: false }]
          })]
        };
      }

      if (sub === "track") return await trackRiven(interaction, env, args, userId);

      if (sub === "list") {
        const rows = await getRivenWatches(env.ORDIS_KV, userId);
        const lines = rows.map(r => {
          const stats = r.positive.length ? r.positive.map(s => s.name).join(", ") : "Any";
          return `**#${r.id}** ${r.weaponName} · ${stats}${r.maxPrice ? ` · max ${r.maxPrice}p` : ""}${r.note ? ` · ${r.note}` : ""}`;
        });
        return {
          embeds: [ordisEmbed({
            title: "RIVEN // TRACKED",
            description: rows.length === 0
              ? "You are not tracking any rivens. Use /riven track to add one."
              : truncate(`${rows.length}/${RIVEN_WATCH_LIMIT} entries\n\n${lines.join("\n")}`, 4000)
          })]
        };
      }

      if (sub === "untrack") {
        const removed = await removeRivenWatch(env.ORDIS_KV, userId, args.id);
        return {
          embeds: [removed
            ? ordisEmbed({ title: "RIVEN // UNTRACKED", description: `Entry #${args.id} was removed.` })
            : errorEmbed(`No tracked entry #${args.id} belongs to you.`)]
        };
      }

      const watches = await getRivenWatches(env.ORDIS_KV, userId);
      const count = watches.length;
      if (watches.length === 0) {
        return { embeds: [ordisEmbed({ title: "RIVEN // LIVE CHECK", description: "You are not tracking any rivens. Use /riven track to add one." })] };
      }

      const matchesByEntry = [];
      let checked = 0;
      let failed = 0;
      for (const watch of watches) {
        checked += 1;
        let auctions;
        try {
          auctions = await market.rivenAuctions(watch.weaponSlug);
        } catch {
          failed += 1;
          continue;
        }
        const matches = auctions.filter(auction => matchesWatch(auction, watch)).sort((a, b) => a.price - b.price).slice(0, 3);
        if (matches.length === 0) continue;
        matchesByEntry.push({
          name: `#${watch.id} ${truncate(watch.weaponName, 80)}`,
          value: truncate(matches.map(auction =>
            `**${auction.price}p** · ${auction.seller?.name ?? "Unknown"} (${auction.seller?.status ?? "unknown"})\n${auctionStats(auction)}${auction.note ? `\n${truncate(auction.note, 120)}` : ""}`
          ).join("\n\n"), 1024),
          inline: false
        });
      }

      return {
        embeds: [ordisEmbed({
          title: "RIVEN // LIVE CHECK",
          description: matchesByEntry.length > 0
            ? `Found live listings for ${matchesByEntry.length} of your ${count} tracked entries. Sorted by lowest price.`
            : `No live listings matched your ${count} tracked ${count === 1 ? "entry" : "entries"} right now.`,
          fields: [
            ...matchesByEntry,
            { name: "CHECKED", value: `${checked}/${count} entries${failed ? ` · ${failed} unavailable` : ""}`, inline: true },
            { name: "SOURCE", value: "Live riven.market contract board at the moment you ran this command.", inline: false }
          ]
        })]
      };
    } catch (error) {
      if (error instanceof MarketError) return unavailable();
      throw error;
    }
  }
};

export const rivenCommands = [rivenCommand];
