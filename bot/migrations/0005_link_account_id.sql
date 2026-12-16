-- 0005_link_account_id.sql
-- Optional public Warframe account ID for verified links/challenges.

PRAGMA foreign_keys = ON;

ALTER TABLE link_challenges ADD COLUMN warframe_account_id TEXT;
ALTER TABLE warframe_accounts ADD COLUMN warframe_account_id TEXT;

CREATE INDEX IF NOT EXISTS idx_warframe_accounts_account_id
  ON warframe_accounts (guild_id, warframe_account_id);