export const VEYL_COLOUR = 0xc03940; // Orokin red accent
export const ERROR_COLOUR = 0xd46a6a;
export const WARNING_COLOUR = 0xd8b77c;

const FOOTER = "CEPHALON VEYL // ORBITER RELAY · unofficial Warframe companion";

export function veylEmbed({ title, description, fields = [], colour = VEYL_COLOUR } = {}) {
  const embed = {
    color: colour,
    author: { name: "CEPHALON VEYL // ORBITER COMMAND" },
    footer: { text: FOOTER },
    timestamp: new Date().toISOString()
  };
  if (title) embed.title = title;
  if (description) embed.description = description;
  if (fields.length > 0) embed.fields = fields;
  return embed;
}

export function errorEmbed(description) {
  return veylEmbed({ title: "CEPHALON VEYL // SYSTEM FAULT", description, colour: ERROR_COLOUR });
}
