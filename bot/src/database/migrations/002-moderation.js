export default {
  id: 2,
  name: "moderation",
  up(db) {
    db.exec(`
      CREATE TABLE moderation_cases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
        case_number INTEGER NOT NULL,
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        moderator_id TEXT NOT NULL,
        reason TEXT,
        details TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (guild_id, case_number)
      );

      CREATE INDEX moderation_cases_target ON moderation_cases (guild_id, target_id);

      CREATE TABLE warnings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        moderator_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL,
        cleared_at TEXT
      );

      CREATE INDEX warnings_active ON warnings (guild_id, user_id) WHERE cleared_at IS NULL;
    `);
  }
};
