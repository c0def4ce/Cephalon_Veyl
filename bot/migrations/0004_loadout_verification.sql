-- 0004_loadout_verification.sql
-- Loadout-name account verification codes (no passwords, no raw user-data JSON stored).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS clan_loadout_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  warframe_account_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending|verified|expired|cancelled
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  verified_at TEXT,
  verified_profile_name TEXT,
  verified_loadout_name TEXT,
  FOREIGN KEY (guild_id, discord_user_id)
    REFERENCES clan_members (guild_id, discord_user_id)
    ON DELETE CASCADE,
  CHECK (status IN ('pending', 'verified', 'expired', 'cancelled')),
  CHECK (platform IN ('pc', 'psn', 'xbox', 'switch', 'mobile'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_clan_loadout_one_pending
  ON clan_loadout_verifications (guild_id, discord_user_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_clan_loadout_lookup
  ON clan_loadout_verifications (guild_id, discord_user_id, status, expires_at);
