-- 0003_clan_profile_sync.sql
-- Public Warframe profile sync handle/snapshot for verified linked members.
-- Stores only user-provided public account IDs and read-only public profile snapshots.
-- No passwords, tokens, or DE credentials.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS clan_profile_sync (
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  warframe_account_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  profile_name TEXT,
  mastery_rank INTEGER,
  snapshot_json TEXT NOT NULL DEFAULT '{}',
  last_synced_at TEXT,
  last_sync_status TEXT NOT NULL DEFAULT 'never', -- never|ok|error
  last_sync_error TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (guild_id, discord_user_id),
  FOREIGN KEY (guild_id, discord_user_id)
    REFERENCES clan_members (guild_id, discord_user_id)
    ON DELETE CASCADE,
  CHECK (platform IN ('pc', 'psn', 'xbox', 'switch', 'mobile')),
  CHECK (last_sync_status IN ('never', 'ok', 'error')),
  CHECK (length(warframe_account_id) BETWEEN 1 AND 128)
);

CREATE INDEX IF NOT EXISTS idx_clan_profile_sync_guild_updated
  ON clan_profile_sync (guild_id, updated_at DESC);
