import path from "node:path";
import { importDefault, listModuleFiles } from "./module-files.js";

export async function loadEvents(directory) {
  const events = [];
  for (const file of await listModuleFiles(directory)) {
    const event = await importDefault(file);
    const label = path.relative(directory, file);
    if (typeof event?.name !== "string" || typeof event.execute !== "function") {
      throw new Error(`Invalid event module: ${label}`);
    }
    events.push(event);
  }
  return events;
}
