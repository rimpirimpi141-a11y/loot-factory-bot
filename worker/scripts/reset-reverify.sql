-- Force Re-Verification Reset Script for Santa's Snow Vault (loot_factory_db)
-- Database ID: 523f7bbb-efb0-4de9-888b-9574d68bd468
--
-- Purpose:
--   Resets device verification status for ALL non-owner users so they must
--   complete strict Device Shield verification again, while keeping OWNER_ID
--   (8838351233) permanently verified, unflagged, and exempt.
--
-- Run safely with:
--   npx wrangler d1 execute loot_factory_db --remote --file=worker/scripts/reset-reverify.sql

-- 1. Bump require_reverify_epoch to the current Unix timestamp
INSERT INTO settings (key, value, updated_at)
VALUES ('require_reverify_epoch', CAST(unixepoch() AS TEXT), unixepoch())
ON CONFLICT(key) DO UPDATE SET
  value = excluded.value,
  updated_at = unixepoch();

-- 2. Reset non-owner users (balances, referrals, withdrawals untouched)
UPDATE users
SET device_verified = 0,
    device_verified_at = 0,
    updated_at = unixepoch()
WHERE user_id != 8838351233;

-- 3. Ensure OWNER_ID (8838351233) remains verified and unbanned
UPDATE users
SET device_verified = 1,
    device_verified_at = unixepoch(),
    updated_at = unixepoch()
WHERE user_id = 8838351233;

UPDATE devices
SET is_flagged = 0,
    meta_json = json_set(COALESCE(NULLIF(meta_json, ''), '{}'), '$.is_banned', json('false')),
    last_seen_at = unixepoch()
WHERE first_user_id = 8838351233
   OR COALESCE(meta_json, '') LIKE '%8838351233%';
