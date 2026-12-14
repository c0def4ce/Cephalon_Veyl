-- 0001_clan_management.sql
-- Cephalon Veyl clan management schema (Cloudflare D1 / SQLite).
-- All records are scoped by Discord guild_id so multiple servers remain independent.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS clan_ranks (
  guild_id TEXT NOT NULL,
  rank_key TEXT NOT NULL,                     -- stable slug, e.g. leader/officer/member
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,        -- higher = more senior
  discord_role_id TEXT,                       -- mapped Discord role (nullable until configured)
  is_default INTEGER NOT NULL DEFAULT 0,      -- default rank for newly verified members
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (guild_id, rank_key),
  CHECK (is_default IN (0, 1)),
  CHECK (position >= 0)
);

CREATE INDEX IF NOT EXISTS idx_clan_ranks_guild_position
  ON clan_ranks (guild_id, position DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_clan_ranks_one_default
  ON clan_ranks (guild_id)
  WHERE is_default = 1;

CREATE TABLE IF NOT EXISTS clan_permissions (
  guild_id TEXT NOT NULL,
  rank_key TEXT NOT NULL,
  permission_key TEXT NOT NULL,               -- e.g. clan.verify, clan.manage_members
  allowed INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (guild_id, rank_key, permission_key),
  FOREIGN KEY (guild_id, rank_key)
    REFERENCES clan_ranks (guild_id, rank_key)
    ON DELETE CASCADE,
  CHECK (allowed IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_clan_permissions_lookup
  ON clan_permissions (guild_id, permission_key, allowed);

CREATE TABLE IF NOT EXISTS clan_members (
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  rank_key TEXT,                              -- nullable for unranked/suspended states
  status TEXT NOT NULL DEFAULT 'pending',     -- pending|verified|suspended|removed
  discord_role_id_snapshot TEXT,              -- last role Cephalon Veyl applied
  joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  verified_at TEXT,
  suspended_at TEXT,
  removed_at TEXT,
  notes TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (guild_id, discord_user_id),
  FOREIGN KEY (guild_id, rank_key)
    REFERENCES clan_ranks (guild_id, rank_key)
    ON DELETE SET NULL,
  CHECK (status IN ('pending', 'verified', 'suspended', 'removed'))
);

CREATE INDEX IF NOT EXISTS idx_clan_members_guild_status
  ON clan_members (guild_id, status);

CREATE INDEX IF NOT EXISTS idx_clan_members_guild_rank
  ON clan_members (guild_id, rank_key);

CREATE TABLE IF NOT EXISTS warframe_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  warframe_ign TEXT NOT NULL,                 -- display/canonical as confirmed
  warframe_ign_normalized TEXT NOT NULL,      -- casefolded for uniqueness checks
  platform TEXT NOT NULL,                     -- pc|psn|xbox|switch|mobile
  status TEXT NOT NULL DEFAULT 'pending',     -- pending|linked|unlinked|rejected
  verified_by_discord_user_id TEXT,
  verified_at TEXT,
  verification_method TEXT,                   -- in_game_clan_chat_challenge
  unlinked_at TEXT,
  unlinked_by_discord_user_id TEXT,
  unlink_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (guild_id, discord_user_id)
    REFERENCES clan_members (guild_id, discord_user_id)
    ON DELETE CASCADE,
  CHECK (status IN ('pending', 'linked', 'unlinked', 'rejected')),
  CHECK (platform IN ('pc', 'psn', 'xbox', 'switch', 'mobile'))
);

-- A Discord user may have only one active linked Warframe account per guild.
CREATE UNIQUE INDEX IF NOT EXISTS idx_warframe_accounts_one_active_discord
  ON warframe_accounts (guild_id, discord_user_id)
  WHERE status = 'linked';

-- A Warframe IGN may be linked to only one Discord user per guild.
CREATE UNIQUE INDEX IF NOT EXISTS idx_warframe_accounts_one_active_ign
  ON warframe_accounts (guild_id, warframe_ign_normalized)
  WHERE status = 'linked';

CREATE INDEX IF NOT EXISTS idx_warframe_accounts_guild_user
  ON warframe_accounts (guild_id, discord_user_id, status);

CREATE INDEX IF NOT EXISTS idx_warframe_accounts_guild_ign
  ON warframe_accounts (guild_id, warframe_ign_normalized);

CREATE TABLE IF NOT EXISTS link_challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  warframe_ign TEXT NOT NULL,
  warframe_ign_normalized TEXT NOT NULL,
  platform TEXT NOT NULL,
  challenge_code_hash TEXT NOT NULL,          -- SHA-256 hex; never store plaintext code
  status TEXT NOT NULL DEFAULT 'pending',     -- pending|approved|rejected|expired|cancelled
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at TEXT,
  resolved_by_discord_user_id TEXT,
  observed_ign TEXT,
  observed_ign_normalized TEXT,
  observed_platform TEXT,
  rejection_reason TEXT,
  FOREIGN KEY (guild_id, discord_user_id)
    REFERENCES clan_members (guild_id, discord_user_id)
    ON DELETE CASCADE,
  CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'cancelled')),
  CHECK (platform IN ('pc', 'psn', 'xbox', 'switch', 'mobile')),
  CHECK (observed_platform IS NULL OR observed_platform IN ('pc', 'psn', 'xbox', 'switch', 'mobile'))
);

-- At most one pending challenge per Discord user per guild.
CREATE UNIQUE INDEX IF NOT EXISTS idx_link_challenges_one_pending
  ON link_challenges (guild_id, discord_user_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_link_challenges_guild_status_expiry
  ON link_challenges (guild_id, status, expires_at);

CREATE INDEX IF NOT EXISTS idx_link_challenges_lookup
  ON link_challenges (guild_id, discord_user_id, status);

CREATE TABLE IF NOT EXISTS clan_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  actor_discord_user_id TEXT,                 -- NULL for system actions
  target_discord_user_id TEXT,
  action TEXT NOT NULL,                       -- stable action key
  details_json TEXT NOT NULL DEFAULT '{}',    -- JSON payload; no secrets
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_clan_audit_guild_created
  ON clan_audit_log (guild_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_clan_audit_guild_target
  ON clan_audit_log (guild_id, target_discord_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_clan_audit_guild_actor
  ON clan_audit_log (guild_id, actor_discord_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS clan_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL,
  warframe_ign TEXT,
  warframe_ign_normalized TEXT,
  platform TEXT,
  status TEXT NOT NULL DEFAULT 'open',        -- open|approved|rejected|withdrawn
  answers_json TEXT NOT NULL DEFAULT '{}',
  review_note TEXT,
  reviewed_by_discord_user_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  resolved_at TEXT,
  CHECK (status IN ('open', 'approved', 'rejected', 'withdrawn')),
  CHECK (platform IS NULL OR platform IN ('pc', 'psn', 'xbox', 'switch', 'mobile'))
);

-- One open application per Discord user per guild.
CREATE UNIQUE INDEX IF NOT EXISTS idx_clan_applications_one_open
  ON clan_applications (guild_id, discord_user_id)
  WHERE status = 'open';

CREATE INDEX IF NOT EXISTS idx_clan_applications_guild_status
  ON clan_applications (guild_id, status, created_at DESC);
