const REQUIRED = ["DISCORD_TOKEN", "DISCORD_CLIENT_ID"];
const LOG_LEVELS = ["debug", "info", "warn", "error"];
const SNOWFLAKE = /^\d{17,20}$/;

export function loadConfig(env = process.env) {
  const missing = REQUIRED.filter(name => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }

  const clientId = env.DISCORD_CLIENT_ID.trim();
  if (!SNOWFLAKE.test(clientId)) {
    throw new Error("DISCORD_CLIENT_ID must be a numeric Discord ID");
  }

  const guildId = env.DISCORD_GUILD_ID?.trim() || null;
  if (guildId && !SNOWFLAKE.test(guildId)) {
    throw new Error("DISCORD_GUILD_ID must be a numeric Discord ID when set");
  }

  const logLevel = (env.LOG_LEVEL ?? "info").trim().toLowerCase();
  if (!LOG_LEVELS.includes(logLevel)) {
    throw new Error(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(", ")}`);
  }

  return Object.freeze({
    token: env.DISCORD_TOKEN.trim(),
    clientId,
    guildId,
    databasePath: env.DATABASE_PATH?.trim() || "data/ordis.sqlite",
    logLevel
  });
}
