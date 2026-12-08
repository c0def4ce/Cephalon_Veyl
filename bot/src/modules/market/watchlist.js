export const WATCHLIST_LIMIT = 25;

export function createWatchlistRepository(db) {
  const countItems = db.prepare("SELECT COUNT(*) AS total FROM watchlist_items WHERE user_id = ?");
  const exists = db.prepare("SELECT 1 FROM watchlist_items WHERE user_id = ? AND item_slug = ?");
  const insertItem = db.prepare(`
    INSERT INTO watchlist_items (user_id, item_slug, item_name, target_platinum, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const updateItem = db.prepare("UPDATE watchlist_items SET item_name = ?, target_platinum = ? WHERE user_id = ? AND item_slug = ?");
  const deleteItem = db.prepare("DELETE FROM watchlist_items WHERE user_id = ? AND item_slug = ?");
  const listItems = db.prepare(`
    SELECT item_slug, item_name, target_platinum, created_at FROM watchlist_items
    WHERE user_id = ?
    ORDER BY item_name COLLATE NOCASE
  `);

  return {
    add({ userId, slug, name, targetPlatinum = null }, now = new Date().toISOString()) {
      if (exists.get(userId, slug)) {
        updateItem.run(name, targetPlatinum, userId, slug);
        return "updated";
      }
      if (countItems.get(userId).total >= WATCHLIST_LIMIT) return "limit";
      insertItem.run(userId, slug, name, targetPlatinum, now);
      return "added";
    },

    remove(userId, slug) {
      return deleteItem.run(userId, slug).changes > 0;
    },

    list(userId) {
      return listItems.all(userId);
    }
  };
}
