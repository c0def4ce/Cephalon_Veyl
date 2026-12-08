export const SETTING_KEYS = Object.freeze({
  LOG_CHANNEL: "log.channel"
});

export function getLogChannelId(guilds, guildId) {
  const value = guilds.getSetting(guildId, SETTING_KEYS.LOG_CHANNEL);
  return value?.channelId ?? null;
}

export function setLogChannelId(guilds, guildId, channelId) {
  guilds.setSetting(guildId, SETTING_KEYS.LOG_CHANNEL, channelId ? { channelId } : null);
}
