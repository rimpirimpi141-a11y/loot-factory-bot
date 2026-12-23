-- Santa's Snow Vault — HARD RESET SQL (Wipes ALL Old Loot Factory Data to 0)
-- Database: loot_factory_db (523f7bbb-efb0-4de9-888b-9574d68bd468)
--
-- IMPORTANT BACKUP STEP FIRST (run locally before executing this reset):
--   npx wrangler d1 export loot_factory_db --remote --output=backup-before-reset.sql
--
-- What this reset does:
--   1. Ensures gift_codes (with expires_at), gift_code_claims, shake_logs,
--      and referral_penalties (idempotent 30h leave-penalty ledger) exist.
--   2. Wipes ALL historical tables: shake_logs, withdrawals, gift_code_claims,
--      gift_claims, gift_codes, broadcast_jobs, and referral_penalties.
--   3. Resets ALL old balances, referral counts, shakes, joined_at, and
--      verification flags on non-owner users so ZERO stale Loot Factory data leaks.
--   4. Clears non-owner device rows (using LIVE `devices` columns ONLY:
--      first_user_id, meta_json — NO first_uid / linked_uids / is_banned columns).
--   5. Keeps OWNER_ID (8838351233) permanently exempt, verified, and unflagged.
--   6. Bumps `season_epoch` (flushes client caches), enforces re-verification,
--      sets exact Top 10 Leaderboard slabs (1st ₹100, 2nd ₹70, 3rd ₹50, 4th-10th ₹20),
--      enables 30h channel leave penalty (₹1), and starts a fresh +72h timer.

CREATE TABLE IF NOT EXISTS gift_codes (
  code TEXT PRIMARY KEY,
  amount REAL NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL DEFAULT 0,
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

CREATE TABLE IF NOT EXISTS gift_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  claimed_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(code, user_id)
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

-- 1. Wipe all old transactional, penalty, gift code, and campaign tables
DELETE FROM referral_penalties;
DELETE FROM shake_logs;
DELETE FROM withdrawals;
DELETE FROM gift_code_claims;
DELETE FROM gift_claims;
DELETE FROM gift_codes;
DELETE FROM broadcast_jobs;

-- 2. Hard-reset all non-owner users completely to 0 (no stale balances/referrals)
UPDATE users
SET balance = 0,
    total_earned = 0,
    total_withdrawn = 0,
    referral_count = 0,
    referred_by = NULL,
    signup_credited = 0,
    refer_credited = 0,
    shakes_balance = 0,
    total_shakes_used = 0,
    last_daily_shake_at = 0,
    last_bonus_at = 0,
    pending_action = NULL,
    channel_verified = 0,
    device_verified = 0,
    device_verified_at = 0,
    device_hash = NULL,
    is_banned = 0,
    joined_at = unixepoch(),
    updated_at = unixepoch()
WHERE user_id != 8838351233;

-- 3. Reset owner's season economy to 0 while keeping OWNER_ID verified & exempt
UPDATE users
SET balance = 0,
    total_earned = 0,
    total_withdrawn = 0,
    referral_count = 0,
    shakes_balance = 0,
    total_shakes_used = 0,
    last_daily_shake_at = 0,
    last_bonus_at = 0,
    pending_action = NULL,
    device_verified = 1,
    device_verified_at = unixepoch(),
    is_banned = 0,
    updated_at = unixepoch()
WHERE user_id = 8838351233;

-- 4. Clear non-owner devices while preserving OWNER_ID exemption (live schema columns only)
DELETE FROM devices
WHERE COALESCE(first_user_id, 0) != 8838351233
  AND COALESCE(meta_json, '') NOT LIKE '%8838351233%';

UPDATE devices
SET is_flagged = 0,
    meta_json = json_set(COALESCE(NULLIF(meta_json, ''), '{}'), '$.is_banned', json('false'), '$.owner_exempt', json('true')),
    last_seen_at = unixepoch()
WHERE first_user_id = 8838351233
   OR COALESCE(meta_json, '') LIKE '%8838351233%';

-- 5. Bump season_epoch, enforce re-verification, set exact Top 10 slabs & 30h leave penalty
INSERT INTO settings (key, value, updated_at) VALUES
  ('bot_brand_name', 'Santa''s Snow Vault', unixepoch()),
  ('season_epoch', CAST(unixepoch() AS TEXT), unixepoch()),
  ('require_reverify_epoch', CAST(unixepoch() AS TEXT), unixepoch()),
  ('tree_season_active', '1', unixepoch()),
  ('maintenance', '0', unixepoch()),
  ('min_shake_reward', '3', unixepoch()),
  ('max_shake_reward', '5', unixepoch()),
  ('daily_bonus_shakes', '1', unixepoch()),
  ('refer_shakes', '1', unixepoch()),
  ('welcome_bonus', '0', unixepoch()),
  ('signup_bonus', '0', unixepoch()),
  ('refer_bonus', '0', unixepoch()),
  ('min_withdraw', '20', unixepoch()),
  ('leaderboard_end_at', CAST(unixepoch() + 259200 AS TEXT), unixepoch()),
  ('lb_prize_1', '100', unixepoch()),
  ('lb_prize_2', '70', unixepoch()),
  ('lb_prize_3', '50', unixepoch()),
  ('lb_prize_4_10', '20', unixepoch()),
  ('lb_last_paid_epoch', '0', unixepoch()),
  ('penalty_amount', '1', unixepoch()),
  ('penalty_window_hours', '30', unixepoch()),
  ('daily_gift_channel_url', 'https://t.me/smartmoneyboost2', unixepoch())
ON CONFLICT(key) DO UPDATE SET
  value = excluded.value,
  updated_at = unixepoch();
