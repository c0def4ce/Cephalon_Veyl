import { EmbedBuilder } from "discord.js";

export const VEYL_COLOUR = 0x69d4dc;
export const ERROR_COLOUR = 0xd47d78;
export const WARNING_COLOUR = 0xd8b77c;

const FOOTER = "CEPHALON VEYL · Warframe companion · Data: warframe.market & overframe.gg (unofficial)";

export function veylEmbed({ title, description, fields = [], colour = VEYL_COLOUR, thumbnail, image } = {}) {
  const embed = new EmbedBuilder()
    .setColor(colour)
    .setAuthor({ name: "CEPHALON VEYL // OPERATIONAL RELAY" })
    .setFooter({ text: FOOTER })
    .setTimestamp();
  if (title) embed.setTitle(title);
  if (description) embed.setDescription(description);
  if (fields.length > 0) embed.addFields(fields);
  if (thumbnail) embed.setThumbnail(thumbnail);
  if (image) embed.setImage(image);
  return embed;
}

export function errorEmbed(description) {
  return veylEmbed({ title: "CEPHALON VEYL // FAULT", description, colour: ERROR_COLOUR });
}
