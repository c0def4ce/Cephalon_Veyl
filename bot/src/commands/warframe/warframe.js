import { InteractionContextType, SlashCommandBuilder } from "discord.js";
import { ordisEmbed, errorEmbed, WARNING_COLOUR } from "../../core/embeds.js";
import { discordTimestamp, truncate } from "../../core/format.js";
import { WorldStateUnavailableError } from "../../modules/warframe/client.js";
import {
  alertViews,
  archonHuntView,
  eventViews,
  fissureViews,
  invasionViews,
  nightwaveView,
  overframeAlertViews,
  overframeSortieView,
  overframeArchonHuntView,
  sortieView
} from "../../modules/warframe/views.js";

const SOURCE_NOTE = "Source: warframestat.us community API & overframe.gg · not an official Digital Extremes feed";

function freshness(snapshot) {
  const when = discordTimestamp(new Date(snapshot.fetchedAt), "R");
  return snapshot.stale
    ? `⚠ Live source unavailable. Showing data fetched ${when}.`
    : `Fetched ${when}.`;
}

function lines(items, render, emptyText) {
  return items.length > 0 ? truncate(items.map(render).join("\n\n"), 4000) : emptyText;
}

function present(snapshot, title, description, fields = []) {
  return ordisEmbed({
    title,
    description: `${freshness(snapshot)}\n${description ?? ""}`.trim(),
    fields: [...fields, { name: "SOURCE", value: SOURCE_NOTE, inline: false }],
    colour: snapshot.stale ? WARNING_COLOUR : undefined
  });
}

function renderAlerts(data, snapshot, now) {
  const alerts = alertViews(data, now);
  return present(snapshot, "WORLD STATE // ALERTS", lines(alerts,
    a => `**${a.missionType}** · ${a.node}\nReward: ${a.reward} · ends ${discordTimestamp(new Date(a.expiry), "R")}`,
    "No active alerts."));
}

function renderInvasions(data, snapshot, now) {
  const invasions = invasionViews(data, now);
  return present(snapshot, "WORLD STATE // INVASIONS", lines(invasions,
    i => `**${i.node}** · ${i.attacker} vs ${i.defender}\n${i.completion}% complete · Reward: ${i.reward}`,
    "No active invasions."));
}

function renderFissures(data, snapshot, now) {
  const fissures = fissureViews(data, now);
  return present(snapshot, "WORLD STATE // FISSURES", lines(fissures,
    f => `**${f.tier}** · ${f.missionType} · ${f.node}${f.isStorm ? " · Storm" : ""}${f.isHard ? " · Steel Path" : ""}\nEnds ${discordTimestamp(new Date(f.expiry), "R")}`,
    "No active fissures."));
}

function renderSorties(data, snapshot, now) {
  const sortie = sortieView(data, now);
  if (!sortie) return present(snapshot, "WORLD STATE // SORTIE", "No sortie is active right now.");
  return present(snapshot, "WORLD STATE // SORTIE", `Boss: **${sortie.boss}** · ${sortie.faction} · ends ${discordTimestamp(new Date(sortie.expiry), "R")}`, [
    { name: "MISSIONS", value: truncate(sortie.missions.map(m => `${m.missionType} · ${m.node}\n${m.modifier}`).join("\n\n")), inline: false }
  ]);
}

function renderArchonHunt(data, snapshot, now) {
  const hunt = archonHuntView(data, now);
  if (!hunt) return present(snapshot, "WORLD STATE // ARCHON HUNT", "No Archon Hunt is active right now.");
  return present(snapshot, "WORLD STATE // ARCHON HUNT", `Boss: **${hunt.boss}** · ${hunt.faction} · ends ${discordTimestamp(new Date(hunt.expiry), "R")}`, [
    { name: "MISSIONS", value: truncate(hunt.missions.map(m => `${m.missionType} · ${m.node}\n${m.modifier}${m.hazards?.length ? `\nHazards: ${m.hazards.join(", ")}` : ""}`).join("\n\n")), inline: false }
  ]);
}

function renderEvents(data, snapshot, now) {
  const events = eventViews(data, now);
  return present(snapshot, "WORLD STATE // EVENTS", lines(events,
    e => `**${e.description}**${e.node ? ` · ${e.node}` : ""}\nEnds ${discordTimestamp(new Date(e.expiry), "R")}`,
    "No active events."));
}

/** Overframe-enhanced: Alerts with overframe data */
function renderOverframeAlerts(data, snapshot, now) {
  const alerts = overframeAlertViews(data, now);
  return present(snapshot, "WORLD STATE // ALERTS · OVERFRAME", lines(alerts,
    a => `**${a.missionType}** · ${a.node}\nReward: ${a.reward} · ends ${discordTimestamp(new Date(a.expiry), "R")}`,
    "No active alerts."));
}

/** Overframe-enhanced: Sortie */
function renderOverframeSortie(data, snapshot, now) {
  const sortie = overframeSortieView(snapshot.data, now);
  if (!sortie) return present(snapshot, "WORLD STATE // SORTIE · OVERFRAME", "No sortie is active right now.");
  return present(snapshot, "WORLD STATE // SORTIE · OVERFRAME", `Boss: **${sortie.boss}** · ${sortie.faction} · ends ${discordTimestamp(new Date(sortie.expiry), "R")}`, [
    { name: "MISSIONS", value: truncate(sortie.missions.map(m => `${m.missionType} · ${m.node}\n${m.modifier}`).join("\n\n")), inline: false }
  ]);
}

/** Overframe-enhanced: Archon Hunt */
function renderOverframeArchonHunt(data, snapshot, now) {
  const hunt = overframeArchonHuntView(snapshot.data, now);
  if (!hunt) return present(snapshot, "WORLD STATE // ARCHON HUNT · OVERFRAME", "No Archon Hunt is active right now.");
  return present(snapshot, "WORLD STATE // ARCHON HUNT · OVERFRAME", `Boss: **${hunt.boss}** · ${hunt.faction} · ends ${discordTimestamp(new Date(hunt.expiry), "R")}`, [
    { name: "MISSIONS", value: truncate(hunt.missions.map(m => `${m.missionType} · ${m.node}\n${m.modifier}${m.hazards?.length ? `\nHazards: ${m.hazards.join(", ")}` : ""}`).join("\n\n")), inline: false }
  ]);
}

export default {
  data: new SlashCommandBuilder()
    .setName("warframe")
    .setDescription("Warframe world-state information.")
    .setContexts([InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel])
    .addSubcommand(sub => sub.setName("worldstate").setDescription("Overview of current world state."))
    .addSubcommand(sub => sub.setName("alerts").setDescription("Active alerts."))
    .addSubcommand(sub => sub.setName("invasions").setDescription("Active invasions."))
    .addSubcommand(sub => sub.setName("fissures").setDescription("Active void fissures."))
    .addSubcommand(sub => sub.setName("sorties").setDescription("Today's sortie."))
    .addSubcommand(sub => sub.setName("archonhunt").setDescription("Current Archon Hunt."))
    .addSubcommand(sub => sub.setName("nightwave").setDescription("Current Nightwave season and challenges."))
    .addSubcommand(sub => sub.setName("events").setDescription("Active world events.")),

  async execute(interaction, context) {
    await interaction.deferReply();
    const subcommand = interaction.options.getSubcommand();
    const render = {
      worldstate: renderWorldState,
      alerts: renderAlerts,
      invasions: renderInvasions,
      fissures: renderFissures,
      sorties: renderSorties,
      archonhunt: renderArchonHunt,
      nightwave: renderNightwave,
      events: renderEvents,
      "overframe-alerts": renderOverframeAlerts,
      "overframe-sortie": renderOverframeSortie,
      "overframe-archonhunt": renderOverframeArchonHunt
    }[subcommand];

    if (!render) return interaction.editReply({ embeds: [errorEmbed("Unknown subcommand.")] });

    let snapshot;
    try {
      snapshot = await context.services.worldState.get();
    } catch (error) {
      if (error instanceof WorldStateUnavailableError) {
        return interaction.editReply({ embeds: [errorEmbed("The world-state source is unavailable right now, and no earlier data is cached. Try again shortly.")] });
      }
      throw error;
    }

    const now = Date.now();
    return interaction.editReply({ embeds: [render(snapshot.data, snapshot, now)] });
  }
};

/** Warframe world-state overview renderer */
function renderWorldState(snapshot, now) {
  const data = snapshot.data;
  const fissures = fissureViews(data, now);
  const invasions = invasionViews(data);
  const sortie = sortieView(data, now);
  const hunt = archonHuntView(data, now);
  const nightwave = nightwaveView(data, now);
  const events = eventViews(data, now);
  const alerts = alertViews(data, now);

  return present(snapshot, "WORLD STATE // OVERVIEW", "Current activity across the star chart.", [
    { name: "FISSURES", value: String(fissures.length), inline: true },
    { name: "INVASIONS", value: String(invasions.length), inline: true },
    { name: "ALERTS", value: String(alerts.length), inline: true },
    { name: "SORTIE", value: sortie ? `Boss: ${sortie.boss} · ends ${discordTimestamp(new Date(sortie.expiry), "R")}` : "Not active", inline: false },
    { name: "ARCHON HUNT", value: hunt ? `Boss: ${hunt.boss} · ends ${discordTimestamp(new Date(hunt.expiry), "R")}` : "Not active", inline: false },
    { name: "NIGHTWAVE", value: nightwave ? `Season ${nightwave.season}` : "Unavailable", inline: true },
    { name: "EVENTS", value: String(events.length), inline: true }
  ]);
}
