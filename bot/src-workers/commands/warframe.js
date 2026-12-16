import { veylEmbed, WARNING_COLOUR } from "./embeds.js";
import {
  alertViews,
  arbitrationView,
  archonHuntView,
  discordTimestamp,
  eventViews,
  fetchWorldState,
  fissureViews,
  invasionViews,
  nightwaveView,
  sortieView,
  truncate
} from "../modules/warframe.js";
import { codaRotation } from "../coda.js";

const SOURCE_NOTE = "Source: warframestat.us community API · not an official Digital Extremes feed";
const NONE = "No active";

function present(title, description, fields = []) {
  return veylEmbed({
    title,
    description,
    fields: [...fields, { name: "SOURCE", value: SOURCE_NOTE, inline: false }]
  });
}

function list(items, render, empty) {
  return items.length > 0 ? truncate(items.map(render).join("\n\n"), 4000) : empty;
}

function huntFields(hunt) {
  return [{
    name: "MISSIONS",
    value: truncate(hunt.missions.map(m => `${m.missionType} · ${m.node}\n${m.modifier}${m.hazards.length ? `\nHazards: ${m.hazards.join(", ")}` : ""}`).join("\n\n")),
    inline: false
  }];
}

const renderers = {
  worldstate(data, now) {
    const fissures = fissureViews(data, now);
    const invasions = invasionViews(data);
    const sortie = sortieView(data, now);
    const hunt = archonHuntView(data, now);
    const nightwave = nightwaveView(data, now);
    const events = eventViews(data, now);
    const alerts = alertViews(data, now);
    const arbitration = arbitrationView(data, now);
    return present("WORLD STATE // OVERVIEW", "Current activity across the star chart.", [
      { name: "FISSURES", value: String(fissures.length), inline: true },
      { name: "INVASIONS", value: String(invasions.length), inline: true },
      { name: "ALERTS", value: String(alerts.length), inline: true },
      { name: "ARBITRATION", value: arbitration ? `${arbitration.missionType} - ${arbitration.node}${arbitration.expiry ? ` (ends ${discordTimestamp(arbitration.expiry, "R")})` : ""}` : "Not active / unavailable", inline: false },
      { name: "SORTIE", value: sortie ? `Boss: ${sortie.boss} - ends ${discordTimestamp(sortie.expiry, "R")}` : "Not active", inline: false },
      { name: "ARCHON HUNT", value: hunt ? `Boss: ${hunt.boss} - ends ${discordTimestamp(hunt.expiry, "R")}` : "Not active", inline: false },
      { name: "NIGHTWAVE", value: nightwave ? `Season ${nightwave.season}` : "Unavailable", inline: true },
      { name: "EVENTS", value: String(events.length), inline: true }
    ]);
  },

  alerts(data, now) {
    return present("WORLD STATE // ALERTS", list(alertViews(data, now),
      a => `**${a.missionType}** · ${a.node}\nReward: ${a.reward} · ends ${discordTimestamp(a.expiry, "R")}`,
      `${NONE} alerts.`));
  },

  arbitration(data, now) {
    const a = arbitrationView(data, now);
    if (!a) return present("WORLD STATE // ARBITRATION", "No Arbitration is active right now (or data unavailable).");
    return present("WORLD STATE // ARBITRATION", `**${a.missionType}** - ${a.node}\nEnemy: **${a.enemy}**${a.expiry ? `\nEnds ${discordTimestamp(a.expiry, "R")}` : ""}`);
  },

  invasions(data) {
    return present("WORLD STATE // INVASIONS", list(invasionViews(data),
      i => `**${i.node}** · ${i.attacker} vs ${i.defender}\n${i.completion}% complete · Reward: ${i.reward}`,
      `${NONE} invasions.`));
  },

  fissures(data, now) {
    return present("WORLD STATE // FISSURES", list(fissureViews(data, now),
      f => `**${f.tier}** · ${f.missionType} · ${f.node}${f.isStorm ? " · Storm" : ""}${f.isHard ? " · Steel Path" : ""}\nEnds ${discordTimestamp(f.expiry, "R")}`,
      `${NONE} fissures.`));
  },

  sorties(data, now) {
    const sortie = sortieView(data, now);
    if (!sortie) return present("WORLD STATE // SORTIE", "No sortie is active right now.");
    return present("WORLD STATE // SORTIE", `Boss: **${sortie.boss}** · ${sortie.faction} · ends ${discordTimestamp(sortie.expiry, "R")}`, huntFields(sortie));
  },

  archonhunt(data, now) {
    const hunt = archonHuntView(data, now);
    if (!hunt) return present("WORLD STATE // ARCHON HUNT", "No Archon Hunt is active right now.");
    return present("WORLD STATE // ARCHON HUNT", `Boss: **${hunt.boss}** · ${hunt.faction} · ends ${discordTimestamp(hunt.expiry, "R")}`, huntFields(hunt));
  },

  nightwave(data, now) {
    const nightwave = nightwaveView(data, now);
    if (!nightwave) return veylEmbed({ title: "WORLD STATE // NIGHTWAVE", description: "Nightwave data is unavailable right now.", colour: WARNING_COLOUR });
    return present(`WORLD STATE // NIGHTWAVE · SEASON ${nightwave.season}`, list(nightwave.challenges,
      c => `**${c.title}**${c.isElite ? " · Elite" : ""} · ${c.reputation} rep\n${c.description ?? ""}\nEnds ${discordTimestamp(c.expiry, "R")}`,
      `${NONE} challenges.`));
  },

  events(data, now) {
    return present("WORLD STATE // EVENTS", list(eventViews(data, now),
      e => `**${e.description}**${e.node ? ` · ${e.node}` : ""}\nEnds ${discordTimestamp(e.expiry, "R")}`,
      `${NONE} events.`));
  }
};

export const warframeCommand = {
  definition: {
    name: "warframe",
    description: "Warframe world-state information.",
    type: 1,
    options: [
      ["worldstate", "Overview of current world state."],
      ["alerts", "Active alerts."],
      ["arbitration", "Current Arbitration mission."],
      ["invasions", "Active invasions."],
      ["fissures", "Active void fissures."],
      ["sorties", "Today's sortie."],
      ["archonhunt", "Current Archon Hunt."],
      ["nightwave", "Current Nightwave season and challenges."],
      ["events", "Active world events."]
    ].map(([name, description]) => ({ type: 1, name, description }))
  },
  module: "warframe",

  async execute(interaction) {
    const subcommand = interaction.data?.options?.[0]?.name;
    const render = renderers[subcommand];
    if (!render) return { content: "Unknown subcommand.", flags: 64 };

    let data;
    try {
      data = await fetchWorldState();
    } catch {
      return { embeds: [veylEmbed({ title: "CEPHALON VEYL // FAULT", description: "The world-state source is unavailable right now. Try again shortly.", colour: WARNING_COLOUR })] };
    }
    return { embeds: [render(data, Date.now())] };
  }
};

export const codaCommand = {
  definition: {
    name: "coda",
    description: "Eleanor's active Coda weapons in Höllvania.",
    type: 1,
    options: []
  },
  module: "warframe",

  async execute() {
    const rotation = codaRotation();
    return {
      embeds: [veylEmbed({
        title: `ELEANOR // CODA ROTATION ${rotation.batch}`,
        description: `Eleanor is selling **Batch ${rotation.batch}** at the Höllvania Central Mall. The batch changes to **Batch ${rotation.nextBatch}** ${discordTimestamp(rotation.nextRotation, "R")}.`,
        fields: [
          { name: "ACTIVE WEAPONS", value: rotation.weapons.map(name => `• ${name}`).join("\n"), inline: false },
          { name: "HOW TO BUY", value: "Vanquish a Technocyte Coda for Live Heartcells, then trade 10 at Eleanor. Each weapon rolls its own Valence bonus and one of each can be bought per rotation.", inline: false },
          { name: "SOURCE", value: "Rotation computed from the Update 42 store reset (2026-03-25, 4-day cycle at 00:00 UTC).", inline: false }
        ]
      })]
    };
  }
};
