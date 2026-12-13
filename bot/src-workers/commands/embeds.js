export const VEYL_COLOUR = 0x69d4dc;
export const ERROR_COLOUR = 0xd47d78;
export const WARNING_COLOUR = 0xd8b77c;

const FOOTER = "CEPHALON VEYL · Warframe companion · Data: warframe.market & overframe.gg (unofficial)";

export function veylEmbed({ title, description, fields = [], colour = VEYL_COLOUR } = {}) {
  const embed = {
    color: colour,
    author: { name: "CEPHALON VEYL // OPERATIONAL RELAY" },
    footer: { text: FOOTER },
    timestamp: new Date().toISOString()
  };
  if (title) embed.title = title;
  if (description) embed.description = description;
  if (fields.length > 0) embed.fields = fields;
  return embed;
}

export function errorEmbed(description) {
  return veylEmbed({ title: "CEPHALON VEYL // FAULT", description, colour: ERROR_COLOUR });
}
