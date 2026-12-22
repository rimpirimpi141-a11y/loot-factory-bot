-- Santa's Snow Vault — TRUE FRESH-START RESET SQL (Cloudflare D1 Console)
-- Database: loot_factory_db (523f7bbb-efb0-4de9-888b-9574d68bd468)
--
-- What this does:
--   1. Ensures gift_codes (with expires_at), gift_code_claims, and shake_logs exist.
--   2. Wipes all old balances, total_earned, total_withdrawn, referral_count,
--      shakes, pending actions, and non-owner verification flags so NO old
--      ₹60 / old users / cached balances can leak into the Christmas season.
--   3. Clears gift_codes, gift_code_claims, gift_claims, shake_logs,
--      withdrawals, and broadcast_jobs.
--   4. Clears non-owner device rows (using LIVE `devices` columns ONLY:
--      first_user_id, meta_json — NO first_uid / linked_uids / is_banned columns).
--   5. Keeps OWNER_ID (8838351233) permanently exempt, verified, and unflagged.
--   6. Bumps `season_epoch` so clients flush stale UI state immediately,
--      sets brand to "Santa's Snow Vault", and sets a fresh +72h Leaderboard timer.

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

-- 1. Clear all historical transactional/campaign tables
DELETE FROM shake_logs;
DELETE FROM withdrawals;
DELETE FROM gift_code_claims;
DELETE FROM gift_claims;
DELETE FROM gift_codes;
DELETE FROM broadcast_jobs;

-- 2. Reset non-owner users completely for a true fresh Christmas season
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
    updated_at = unixepoch()
WHERE user_id != 8838351233;

-- 3. Reset owner's season economy while keeping OWNER_ID verified & exempt
UPDATE users
SET balance = 0,
    total_earned = 0,
    total_withdrawn = 0,
    referral_count = 0,
    shakes_balance = 2,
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

-- 5. Bump season_epoch, require re-verification for non-owners, brand & fresh +72h leaderboard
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
  ('lb_prize_1', '30', unixepoch()),
  ('lb_prize_2', '20', unixepoch()),
  ('lb_prize_3', '10', unixepoch()),
  ('lb_last_paid_epoch', '0', unixepoch()),
  ('daily_gift_channel_url', 'https://t.me/smartmoneyboost2', unixepoch())
ON CONFLICT(key) DO UPDATE SET
  value = excluded.value,
  updated_at = unixepoch();
