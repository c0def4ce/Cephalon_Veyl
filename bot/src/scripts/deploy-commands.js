import { REST, Routes } from "discord.js";
import { loadConfig } from "../config/index.js";
import { loadCommands } from "../core/command-loader.js";
import { COMMANDS_DIR } from "../core/paths.js";

const config = loadConfig();
const commands = await loadCommands(COMMANDS_DIR);
const body = [...commands.values()].map(command => command.data.toJSON());

const route = config.guildId
  ? Routes.applicationGuildCommands(config.clientId, config.guildId)
  : Routes.applicationCommands(config.clientId);

const rest = new REST().setToken(config.token);
const registered = await rest.put(route, { body });
const scope = config.guildId ? `guild ${config.guildId}` : "globally";
console.log(`Registered ${registered.length} command(s) ${scope}: ${registered.map(command => command.name).join(", ")}`);
