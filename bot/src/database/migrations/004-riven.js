export default {
  id: 4,
  name: "riven",
  up(db) {
    db.exec(`
      CREATE TABLE riven_watches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        weapon_slug TEXT NOT NULL,
        weapon_name TEXT NOT NULL,
        positive_stats TEXT NOT NULL,
        max_price INTEGER,
        note TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX riven_watches_user ON riven_watches (user_id);
    `);
  }
};
