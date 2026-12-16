-- 0002_clan_progress.sql
-- Manually recorded Warframe progress for officer-witnessed clan members.
-- No Digital Extremes API, password, or credential is stored here.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS clan_progress_entries (
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  entry_kind TEXT NOT NULL,                   -- goal|stat
  entry_key TEXT NOT NULL,                    -- normalized goal name or metric key
  label TEXT NOT NULL,                        -- display label
  category TEXT,                              -- goal category; NULL for stats
  value TEXT,                                 -- stat value; NULL for goals
  mastered INTEGER NOT NULL DEFAULT 0,        -- goals only
  recorded_by_discord_user_id TEXT,           -- officer who entered the record
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (guild_id, discord_user_id, entry_kind, entry_key),
  FOREIGN KEY (guild_id, discord_user_id)
    REFERENCES clan_members (guild_id, discord_user_id)
    ON DELETE CASCADE,
  CHECK (entry_kind IN ('goal', 'stat')),
  CHECK (mastered IN (0, 1)),
  CHECK (entry_kind = 'goal' OR mastered = 0),
  CHECK (length(label) BETWEEN 1 AND 80)
);

CREATE INDEX IF NOT EXISTS idx_clan_progress_guild_user_kind
  ON clan_progress_entries (guild_id, discord_user_id, entry_kind, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_clan_progress_guild_entry
  ON clan_progress_entries (guild_id, entry_kind, entry_key);
