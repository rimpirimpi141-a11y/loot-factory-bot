-- Santa's Snow Vault Cloudflare D1 Schema (`loot_factory_db`)
-- Database ID: 523f7bbb-efb0-4de9-888b-9574d68bd468
-- Binding: DB
-- Safe & non-destructive: uses CREATE TABLE IF NOT EXISTS and INSERT OR IGNORE.
-- Never run DROP TABLE against production data.

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS users (
  user_id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  referred_by INTEGER,
  balance REAL NOT NULL DEFAULT 0,
  total_earned REAL NOT NULL DEFAULT 0,
  total_withdrawn REAL NOT NULL DEFAULT 0,
  referral_count INTEGER NOT NULL DEFAULT 0,
  upi_id TEXT,
  channel_verified INTEGER NOT NULL DEFAULT 0,
  device_verified INTEGER NOT NULL DEFAULT 0,
  device_verified_at INTEGER NOT NULL DEFAULT 0,
  signup_credited INTEGER NOT NULL DEFAULT 0,
  refer_credited INTEGER NOT NULL DEFAULT 0,
  device_hash TEXT,
  is_banned INTEGER NOT NULL DEFAULT 0,
  pending_action TEXT,
  last_bonus_at INTEGER NOT NULL DEFAULT 0,
  shakes_balance INTEGER NOT NULL DEFAULT 0,
  total_shakes_used INTEGER NOT NULL DEFAULT 0,
  last_daily_shake_at INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL DEFAULT (unixepoch()),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS devices (
  device_hash TEXT PRIMARY KEY,
  first_user_id INTEGER,
  account_count INTEGER NOT NULL DEFAULT 1,
  is_flagged INTEGER NOT NULL DEFAULT 0,
  last_seen TEXT,
  meta_json TEXT NOT NULL DEFAULT '{}',
  last_seen_at INTEGER,
  signals_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS admins (
  user_id INTEGER PRIMARY KEY,
  added_by INTEGER,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS force_channels (
  channel_id TEXT PRIMARY KEY,
  chat_id TEXT,
  username TEXT,
  title TEXT,
  invite_link TEXT,
  status TEXT DEFAULT 'unknown', -- ok | missing_bot_admin | needs_chat_id | error | unknown
  last_error TEXT,
  checked_at INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS channel_join_records (
  channel_key TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  status TEXT NOT NULL, -- joined | approved | pending | left | kicked
  source TEXT NOT NULL, -- chat_member | chat_join_request | getChatMember
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (channel_key, user_id)
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  upi_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | paid | rejected
  processed_by INTEGER,
  note TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS gift_codes (
  code TEXT PRIMARY KEY,
  amount REAL NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL DEFAULT 0, -- 0 = never expires
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS gift_code_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  claimed_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(code, user_id)
);

-- Legacy compatibility table kept safely if referenced by older data
CREATE TABLE IF NOT EXISTS gift_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  claimed_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(code, user_id)
);

CREATE TABLE IF NOT EXISTS broadcast_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL,
  message_html TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running', -- running | paused | cancelled | completed
  last_user_id INTEGER NOT NULL DEFAULT 0,
  total_users INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  blocked_count INTEGER NOT NULL DEFAULT 0,
  deactivated_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS shake_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  reward_amount REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'tree_shake',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS referral_penalties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referred_user_id INTEGER NOT NULL UNIQUE,
  referrer_user_id INTEGER NOT NULL,
  penalty_amount REAL NOT NULL DEFAULT 1,
  joined_at INTEGER NOT NULL,
  left_at INTEGER NOT NULL DEFAULT (unixepoch()),
  channel_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Helpful non-destructive indexes for broadcast cursor, clusters, shakes, leaderboard, penalties, and queues
CREATE INDEX IF NOT EXISTS idx_users_banned_id ON users (is_banned, user_id);
CREATE INDEX IF NOT EXISTS idx_users_device_hash ON users (device_hash);
CREATE INDEX IF NOT EXISTS idx_users_referrals ON users (referral_count DESC, updated_at ASC);
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users (referred_by, is_banned);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status_id ON withdrawals (status, id);
CREATE INDEX IF NOT EXISTS idx_devices_cluster ON devices (account_count, last_seen_at);
CREATE INDEX IF NOT EXISTS idx_broadcast_jobs_status ON broadcast_jobs (status, id);
CREATE INDEX IF NOT EXISTS idx_shake_logs_user_id ON shake_logs (user_id, id);
CREATE INDEX IF NOT EXISTS idx_gift_code_claims_user ON gift_code_claims (code, user_id);
CREATE INDEX IF NOT EXISTS idx_referral_penalties_referrer ON referral_penalties (referrer_user_id, id);
CREATE INDEX IF NOT EXISTS idx_channel_join_records_user ON channel_join_records (user_id, status);

-- Safe seed defaults (INSERT OR IGNORE never overwrites live production config)
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('welcome_bonus', '0'),
  ('signup_bonus', '0'),
  ('refer_bonus', '0'),
  ('min_withdraw', '20'),
  ('daily_bonus', '1'),
  ('min_shake_reward', '3'),
  ('max_shake_reward', '5'),
  ('daily_bonus_shakes', '1'),
  ('refer_shakes', '1'),
  ('tree_season_active', '1'),
  ('bot_brand_name', 'Santa''s Snow Vault'),
  ('season_epoch', '1'),
  ('leaderboard_end_at', '0'),
  ('lb_prize_1', '100'),
  ('lb_prize_2', '70'),
  ('lb_prize_3', '50'),
  ('lb_prize_4_10', '20'),
  ('lb_last_paid_epoch', '0'),
  ('penalty_amount', '1'),
  ('penalty_window_hours', '30'),
  ('daily_gift_channel_url', 'https://t.me/smartmoneyboost2'),
  ('maintenance', '0'),
  ('verify_required', '1'),
  ('strict_device_mode', '1'),
  ('require_reverify_epoch', '0'),
  ('logs_enabled', '1'),
  ('logs_channel_id', '-5448192668'),
  ('strict_force_join', '1');

INSERT OR IGNORE INTO admins (user_id, added_by, role)
VALUES (8838351233, 8838351233, 'owner');
