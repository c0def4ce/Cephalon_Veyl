export const RIVEN_WATCH_LIMIT = 10;

export function createRivenRepository(db) {
  const countWatches = db.prepare("SELECT COUNT(*) AS total FROM riven_watches WHERE user_id = ?");
  const insertWatch = db.prepare(`
    INSERT INTO riven_watches (user_id, weapon_slug, weapon_name, positive_stats, max_price, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const listWatches = db.prepare(`
    SELECT id, weapon_slug, weapon_name, positive_stats, max_price, note, created_at
    FROM riven_watches WHERE user_id = ? ORDER BY id
  `);
  const deleteWatch = db.prepare("DELETE FROM riven_watches WHERE user_id = ? AND id = ?");

  return {
    add({ userId, weaponSlug, weaponName, positive, maxPrice = null, note = null }, now = new Date().toISOString()) {
      if (countWatches.get(userId).total >= RIVEN_WATCH_LIMIT) return null;
      const result = insertWatch.run(userId, weaponSlug, weaponName, JSON.stringify(positive), maxPrice, note, now);
      return Number(result.lastInsertRowid);
    },

    list(userId) {
      return listWatches.all(userId).map(row => ({ ...row, positive: JSON.parse(row.positive_stats) }));
    },

    remove(userId, id) {
      return deleteWatch.run(userId, id).changes > 0;
    }
  };
}
