export function createGuildRepository(db) {
  const upsertGuild = db.prepare(`
    INSERT INTO guilds (id, name, joined_at, left_at, updated_at)
    VALUES (?, ?, ?, NULL, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      left_at = NULL,
      updated_at = excluded.updated_at
  `);
  const markLeft = db.prepare("UPDATE guilds SET left_at = ?, updated_at = ? WHERE id = ?");
  const findGuild = db.prepare("SELECT id, name, joined_at, left_at FROM guilds WHERE id = ?");
  const findSetting = db.prepare("SELECT value FROM guild_settings WHERE guild_id = ? AND key = ?");
  const saveSetting = db.prepare(`
    INSERT INTO guild_settings (guild_id, key, value, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(guild_id, key) DO UPDATE SET
      value = excluded.value,
      updated_at = excluded.updated_at
  `);

  return {
    upsertGuild({ id, name }, now = new Date().toISOString()) {
      upsertGuild.run(id, name, now, now);
    },

    markGuildLeft(id, now = new Date().toISOString()) {
      markLeft.run(now, now, id);
    },

    findGuild(id) {
      return findGuild.get(id) ?? null;
    },

    getSetting(guildId, key) {
      const row = findSetting.get(guildId, key);
      return row ? JSON.parse(row.value) : null;
    },

    setSetting(guildId, key, value, now = new Date().toISOString()) {
      saveSetting.run(guildId, key, JSON.stringify(value), now);
    }
  };
}
