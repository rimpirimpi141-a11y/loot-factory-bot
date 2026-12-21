-- Additive Christmas Seasonal Edition Migration for `loot_factory_db`
-- Binding: DB | Database ID: 523f7bbb-efb0-4de9-888b-9574d68bd468
-- Safe & non-destructive: NEVER drops existing tables or touches `devices` schema.
--
-- Usage:
--   npx wrangler d1 execute loot_factory_db --remote --file=worker/scripts/christmas-migration.sql
--
-- Note: The Worker's self-healing ensureSchema(env.DB) ALSO applies these columns,
-- table, index, and default settings automatically at runtime without failing if a column already exists.
-- If running manually via Wrangler and any ALTER TABLE reports "duplicate column name", skip that line safely.

ALTER TABLE users ADD COLUMN shakes_balance INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN total_shakes_used INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN last_daily_shake_at INTEGER DEFAULT 0;

CREATE TABLE IF NOT EXISTS shake_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  reward_amount REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'tree_shake',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_shake_logs_user_id ON shake_logs (user_id, id);

INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('min_shake_reward', '3', unixepoch()),
  ('max_shake_reward', '5', unixepoch()),
  ('daily_bonus_shakes', '1', unixepoch()),
  ('refer_shakes', '1', unixepoch()),
  ('tree_season_active', '1', unixepoch()),
  ('bot_brand_name', 'Santa''s Gift Tree', unixepoch());
