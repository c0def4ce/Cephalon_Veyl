import { ordisEmbed, WARNING_COLOUR } from "./embeds.js";
import { command, str } from "../options.js";
import { normalizeDropQuery, searchDrops } from "../modules/drops.js";

const SOURCE_NOTE = "Source: WFCD warframe-drop-data via warframestat.us · community drop tables";

function chance(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `${number}%` : "—";
}

function clipLines(lines, max = 1024) {
  let value = "";
  for (const line of lines) {
    const next = value ? `${value}\n${line}` : line;
    if (next.length > max) {
      const fallback = value || line.slice(0, max - 1);
      return `${fallback.slice(0, max - 1)}…`;
    }
    value = next;
  }
  return value;
}

export const whereCommand = {
  definition: command("where", "Find where an item, mod, resource or relic reward drops.", {
    options: [str("item", "Item, mod, resource, or relic reward name.", { required: true, maxLength: 80 })]
  }),
  module: "warframe",

  async execute(interaction) {
    const requested = interaction.data?.options?.[0]?.value;
    const query = normalizeDropQuery(requested);
    if (!query) {
      return {
        embeds: [ordisEmbed({
          title: "DROP LOOKUP // INVALID QUERY",
          description: "Enter a drop name between 2 and 80 characters long.",
          colour: WARNING_COLOUR
        })]
      };
    }

    let result;
    try {
      result = await searchDrops(query, { perItem: 6, maxItems: 5 });
    } catch {
      return {
        embeds: [ordisEmbed({
          title: "DROP LOOKUP // SOURCE UNAVAILABLE",
          description: "The mission drop source is unavailable right now. Try again shortly.",
          colour: WARNING_COLOUR
        })]
      };
    }

    if (!result.items.length) {
      return {
        embeds: [ordisEmbed({
          title: "DROP LOOKUP // NO MISSION DROP",
          description: `No mission drop source was found for **${query}**. It may come from a vendor, event, login reward, or another non-mission source.`,
          fields: [{ name: "SOURCE", value: SOURCE_NOTE, inline: false }]
        })]
      };
    }

    const fields = result.items.map(group => ({
      name: group.item.slice(0, 256),
      value: clipLines(group.sources.map(source => `**${source.place}** · ${source.rarity} · ${chance(source.chance)}`)),
      inline: false
    }));
    fields.push({ name: "SOURCE", value: SOURCE_NOTE, inline: false });

    return {
      embeds: [ordisEmbed({
        title: `DROP LOOKUP // ${query.toUpperCase()}`,
        description: "Highest mission drop chances. Relic refinement variants of the same location are combined.",
        fields
      })]
    };
  }
};
