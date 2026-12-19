-- Force Re-Verification Reset Script for Loot Factory (loot_factory_db)
-- Usage:
--   npx wrangler d1 execute loot_factory_db --remote --file=worker/scripts/reset-reverify.sql
--
-- Effect:
-- 1. Updates settings.require_reverify_epoch to the current Unix timestamp.
-- 2. Resets device_verified = 0, device_hash = NULL, and device_verified_at = 0 for all NON-OWNER users.
-- 3. Keeps OWNER_ID (8838351233) verified and clears any accidental owner flags on devices.

INSERT INTO settings (key, value, updated_at)
VALUES ('require_reverify_epoch', CAST(unixepoch() AS TEXT), unixepoch())
ON CONFLICT(key) DO UPDATE SET
  value = CAST(unixepoch() AS TEXT),
  updated_at = unixepoch();

UPDATE users
SET device_verified = 0,
    device_hash = NULL,
    device_verified_at = 0,
    updated_at = unixepoch()
WHERE user_id != 8838351233;

UPDATE users
SET device_verified = 1,
    device_verified_at = unixepoch(),
    updated_at = unixepoch()
WHERE user_id = 8838351233;

UPDATE devices
SET is_flagged = 0,
    is_banned = 0,
    last_seen_at = unixepoch()
WHERE first_uid = 8838351233
   OR linked_uids LIKE '%8838351233%';
