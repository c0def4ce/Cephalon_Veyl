-- 0006_profile_sync_automation.sql
-- Browser-companion sync tokens, snapshot history, and sync job queue.

PRAGMA foreign_keys = ON;

ALTER TABLE clan_profile_sync ADD COLUMN last_snapshot_id INTEGER;
ALTER TABLE clan_profile_sync ADD COLUMN next_sync_at TEXT;
ALTER TABLE clan_profile_sync ADD COLUMN last_attempt_at TEXT;
ALTER TABLE clan_profile_sync ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clan_profile_sync ADD COLUMN sync_source TEXT;

CREATE TABLE IF NOT EXISTS clan_sync_tokens (
  token TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  platform TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT,
  last_seen_at TEXT,
  FOREIGN KEY (guild_id, discord_user_id)
    REFERENCES clan_members (guild_id, discord_user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_clan_sync_tokens_user
  ON clan_sync_tokens (guild_id, discord_user_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS clan_profile_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  warframe_account_id TEXT,
  platform TEXT NOT NULL,
  profile_name TEXT,
  mastery_rank INTEGER,
  snapshot_json TEXT NOT NULL,
  summary_json TEXT NOT NULL DEFAULT '{}',
  source TEXT,
  captured_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (guild_id, discord_user_id)
    REFERENCES clan_members (guild_id, discord_user_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_clan_profile_snapshots_user
  ON clan_profile_snapshots (guild_id, discord_user_id, captured_at DESC);

CREATE TABLE IF NOT EXISTS clan_sync_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  job_type TEXT NOT NULL DEFAULT 'refresh',
  status TEXT NOT NULL DEFAULT 'pending', -- pending|running|done|failed|blocked
  source TEXT,
  error TEXT,
  requested_by_discord_user_id TEXT,
  run_after TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  completed_at TEXT,
  FOREIGN KEY (guild_id, discord_user_id)
    REFERENCES clan_members (guild_id, discord_user_id)
    ON DELETE CASCADE,
  CHECK (status IN ('pending','running','done','failed','blocked'))
);

CREATE INDEX IF NOT EXISTS idx_clan_sync_jobs_due
  ON clan_sync_jobs (status, run_after ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_clan_sync_jobs_user
  ON clan_sync_jobs (guild_id, discord_user_id, created_at DESC);
