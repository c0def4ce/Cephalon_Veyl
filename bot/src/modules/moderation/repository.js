export function createModerationRepository(db) {
  const nextCaseNumber = db.prepare("SELECT COALESCE(MAX(case_number), 0) + 1 AS next FROM moderation_cases WHERE guild_id = ?");
  const insertCase = db.prepare(`
    INSERT INTO moderation_cases (guild_id, case_number, action, target_id, moderator_id, reason, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertWarning = db.prepare(`
    INSERT INTO warnings (guild_id, user_id, moderator_id, reason, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const activeWarnings = db.prepare(`
    SELECT id, moderator_id, reason, created_at FROM warnings
    WHERE guild_id = ? AND user_id = ? AND cleared_at IS NULL
    ORDER BY id DESC
    LIMIT ?
  `);
  const countActiveWarnings = db.prepare("SELECT COUNT(*) AS total FROM warnings WHERE guild_id = ? AND user_id = ? AND cleared_at IS NULL");
  const clearWarnings = db.prepare("UPDATE warnings SET cleared_at = ? WHERE guild_id = ? AND user_id = ? AND cleared_at IS NULL");
  const recentCases = db.prepare(`
    SELECT case_number, action, moderator_id, reason, created_at FROM moderation_cases
    WHERE guild_id = ? AND target_id = ?
    ORDER BY case_number DESC
    LIMIT ?
  `);

  return {
    addCase({ guildId, action, targetId, moderatorId, reason = null, details = null }, now = new Date().toISOString()) {
      const caseNumber = nextCaseNumber.get(guildId).next;
      insertCase.run(guildId, caseNumber, action, targetId, moderatorId, reason, details ? JSON.stringify(details) : null, now);
      return caseNumber;
    },

    addWarning({ guildId, userId, moderatorId, reason }, now = new Date().toISOString()) {
      insertWarning.run(guildId, userId, moderatorId, reason, now);
    },

    listActiveWarnings(guildId, userId, limit = 10) {
      return activeWarnings.all(guildId, userId, limit);
    },

    countActiveWarnings(guildId, userId) {
      return countActiveWarnings.get(guildId, userId).total;
    },

    clearActiveWarnings(guildId, userId, now = new Date().toISOString()) {
      return clearWarnings.run(now, guildId, userId).changes;
    },

    listCasesForTarget(guildId, targetId, limit = 10) {
      return recentCases.all(guildId, targetId, limit);
    }
  };
}
