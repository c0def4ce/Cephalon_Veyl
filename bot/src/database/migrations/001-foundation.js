export default {
  id: 1,
  name: "foundation",
  up(db) {
    db.exec(`
      CREATE TABLE guilds (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        joined_at TEXT NOT NULL,
        left_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE guild_settings (
        guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (guild_id, key)
      );
    `);
  }
};
