export default {
  id: 3,
  name: "market",
  up(db) {
    db.exec(`
      CREATE TABLE watchlist_items (
        user_id TEXT NOT NULL,
        item_slug TEXT NOT NULL,
        item_name TEXT NOT NULL,
        target_platinum INTEGER,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, item_slug)
      );
    `);
  }
};
