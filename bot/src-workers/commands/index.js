import { veylEmbed } from "./embeds.js";
import { command } from "../options.js";
import { utilityCommands } from "./utility.js";
import { warframeCommand, codaCommand } from "./warframe.js";
import { whereCommand } from "./drops.js";
import { marketCommands } from "./market.js";
import { rivenCommands } from "./riven.js";
import { adminCommands } from "./admin.js";
import { moderationCommands } from "./moderation.js";
import { roleCommands } from "./roles.js";
import { linkCommands } from "./link.js";
import { clanCommands } from "./clan.js";
import { accountCommands } from "./profile.js";

const helpCommand = {
  definition: command("help", "List CEPHALON VEYL commands."),
  module: "utility",
  async execute() {
    const groups = new Map();
    for (const { definition, module } of allCommands) {
      if (!groups.has(module)) groups.set(module, []);
      groups.get(module).push(`\`/${definition.name}\` — ${definition.description}`);
    }
    return {
      embeds: [veylEmbed({
        title: "CEPHALON VEYL // COMMAND INDEX",
        description: "Available commands, grouped by module.",
        fields: [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([moduleName, lines]) => ({
          name: moduleName.toUpperCase(),
          value: lines.join("\n").slice(0, 1024),
          inline: false
        }))
      })]
    };
  }
};

const allCommands = [
  ...utilityCommands,
  helpCommand,
  warframeCommand,
  codaCommand,
  whereCommand,
  ...marketCommands,
  ...rivenCommands,
  ...adminCommands,
  ...moderationCommands,
  ...roleCommands,
  ...linkCommands,
  ...clanCommands,
  ...accountCommands
];

const commands = new Map(allCommands.map(entry => [entry.definition.name, entry]));

export function commandDefinitions() {
  return allCommands.map(entry => entry.definition);
}

export function findCommand(name) {
  return commands.get(name) ?? null;
}
