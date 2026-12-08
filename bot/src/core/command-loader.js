import path from "node:path";
import { importDefault, listModuleFiles } from "./module-files.js";

export async function loadCommands(directory) {
  const commands = new Map();
  for (const file of await listModuleFiles(directory)) {
    const command = await importDefault(file);
    const label = path.relative(directory, file);
    if (typeof command?.data?.name !== "string" || typeof command.data.toJSON !== "function" || typeof command.execute !== "function") {
      throw new Error(`Invalid command module: ${label}`);
    }
    if (commands.has(command.data.name)) {
      throw new Error(`Duplicate command name "${command.data.name}" in ${label}`);
    }
    commands.set(command.data.name, { ...command, module: path.basename(path.dirname(file)) });
  }
  return commands;
}
