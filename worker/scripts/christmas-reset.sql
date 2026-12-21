-- OPTIONAL Fresh-Start Christmas Season Reset Script for `loot_factory_db`
-- Binding: DB | Database ID: 523f7bbb-efb0-4de9-888b-9574d68bd468
--
-- Effect:
--   1. Zeroes out old balances, earnings, withdrawals, referral credits, and shakes for ALL users.
--   2. Clears old withdrawals, gift_claims, and shake_logs rows.
--   3. Resets non-owner device verifications (forces fresh Device Shield scan).
--   4. Keeps OWNER_ID (8838351233) permanently verified, unbanned, and unflagged in `devices`.
--   5. Matches EXACT live `devices` columns:
--      device_hash, first_user_id, account_count, is_flagged, last_seen, meta_json, last_seen_at, signals_json
--
-- Usage:
--   npx wrangler d1 execute loot_factory_db --remote --file=worker/scripts/christmas-reset.sql

DELETE FROM withdrawals;
DELETE FROM gift_claims;
DELETE FROM shake_logs;

UPDATE users
SET balance = 0,
    total_earned = 0,
    total_withdrawn = 0,
    referral_count = 0,
    signup_credited = 0,
    refer_credited = 0,
    last_bonus_at = 0,
    shakes_balance = 0,
    total_shakes_used = 0,
    last_daily_shake_at = 0,
    pending_action = NULL,
    updated_at = unixepoch();

-- Reset non-owner device verifications
UPDATE users
SET device_verified = 0,
    device_hash = NULL,
    device_verified_at = 0,
    updated_at = unixepoch()
WHERE user_id != 8838351233;

-- Keep OWNER_ID (8838351233) permanently verified and unbanned
UPDATE users
SET device_verified = 1,
    device_verified_at = unixepoch(),
    is_banned = 0,
    updated_at = unixepoch()
WHERE user_id = 8838351233;

-- Remove non-owner device records so everyone starts the Christmas season clean,
-- while preserving & unflagging any owner device record.
DELETE FROM devices
WHERE COALESCE(first_user_id, 0) != 8838351233
  AND COALESCE(meta_json, '') NOT LIKE '%8838351233%';

UPDATE devices
SET is_flagged = 0,
    meta_json = json_set(COALESCE(NULLIF(meta_json, ''), '{}'), '$.is_banned', json('false')),
    last_seen = datetime('now'),
    last_seen_at = unixepoch()
WHERE first_user_id = 8838351233
   OR meta_json LIKE '%8838351233%';

-- Bump re-verify epoch so any stale cached checks re-run for non-owners
INSERT INTO settings (key, value, updated_at)
VALUES ('require_reverify_epoch', CAST(unixepoch() AS TEXT), unixepoch())
ON CONFLICT(key) DO UPDATE SET
  value = CAST(unixepoch() AS TEXT),
  updated_at = unixepoch();
