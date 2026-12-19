-- Loot Factory Cloudflare D1 Schema (`loot_factory_db`)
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
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS devices (
  device_hash TEXT PRIMARY KEY,
  first_uid INTEGER NOT NULL,
  account_count INTEGER NOT NULL DEFAULT 1,
  linked_uids TEXT NOT NULL DEFAULT '[]',
  is_flagged INTEGER NOT NULL DEFAULT 0,
  is_banned INTEGER NOT NULL DEFAULT 0,
  signals_json TEXT,
  last_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS admins (
  user_id INTEGER PRIMARY KEY,
  added_by INTEGER,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS force_channels (
  channel_id TEXT PRIMARY KEY,
  title TEXT,
  invite_link TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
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
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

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

-- Helpful non-destructive indexes for broadcast cursor, clusters, and queues
CREATE INDEX IF NOT EXISTS idx_users_banned_id ON users (is_banned, user_id);
CREATE INDEX IF NOT EXISTS idx_users_device_hash ON users (device_hash);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status_id ON withdrawals (status, id);
CREATE INDEX IF NOT EXISTS idx_devices_cluster ON devices (account_count, last_seen_at);
CREATE INDEX IF NOT EXISTS idx_broadcast_jobs_status ON broadcast_jobs (status, id);

-- Safe seed defaults (INSERT OR IGNORE never overwrites live production config)
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('welcome_bonus', '5'),
  ('signup_bonus', '5'),
  ('refer_bonus', '5'),
  ('min_withdraw', '20'),
  ('daily_bonus', '1'),
  ('maintenance', '0'),
  ('verify_required', '1'),
  ('strict_device_mode', '1'),
  ('require_reverify_epoch', '0'),
  ('logs_enabled', '1'),
  ('logs_channel_id', '-5448192668'),
  ('strict_force_join', '1');

INSERT OR IGNORE INTO admins (user_id, added_by, role)
VALUES (8838351233, 8838351233, 'owner');
