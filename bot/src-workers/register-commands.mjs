import { commandDefinitions } from "./commands/index.js";

const token = process.env.DISCORD_TOKEN?.trim();
const clientId = process.env.DISCORD_CLIENT_ID?.trim();
const guildId = process.env.DISCORD_GUILD_ID?.trim();

if (!token || !clientId) {
  process.stderr.write("DISCORD_TOKEN and DISCORD_CLIENT_ID are required (run with --env-file=.env).\n");
  process.exit(1);
}

const route = guildId
  ? `https://discord.com/api/v10/applications/${clientId}/guilds/${guildId}/commands`
  : `https://discord.com/api/v10/applications/${clientId}/commands`;

const response = await fetch(route, {
  method: "PUT",
  headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(commandDefinitions())
});

if (!response.ok) {
  process.stderr.write(`Registration failed: ${response.status} ${await response.text()}\n`);
  process.exit(1);
}

const registered = await response.json();
const scope = guildId ? `guild ${guildId}` : "globally";
process.stdout.write(`Registered ${registered.length} command(s) ${scope}: ${registered.map(c => c.name).join(", ")}\n`);
