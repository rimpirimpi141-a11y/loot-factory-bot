import {
  BotSettings,
  BroadcastJobRow,
  DeviceRow,
  Env,
  ForceChannelRow,
  GiftCodeRow,
  LOCKED_LOGS_GROUP_ID,
  LOCKED_OWNER_ID,
  UserRow,
  WithdrawalRow,
} from './types';

export function getOwnerId(env: Env): number {
  const parsed = Number(env.OWNER_ID || LOCKED_OWNER_ID);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : LOCKED_OWNER_ID;
}

export function getDefaultLogsGroupId(env: Env): string {
  return (env.LOGS_GROUP_ID || LOCKED_LOGS_GROUP_ID).trim();
}

/**
 * Inspects `settings` table layout without modifying DDL so it seamlessly supports
 * both key-value (`key`, `value`) and wide-column single-row schemas.
 */
async function detectSettingsMode(db: D1Database): Promise<'kv' | 'wide'> {
  try {
    const info = await db.prepare('PRAGMA table_info(settings)').all<{ name: string }>();
    const cols = new Set((info.results || []).map((c) => c.name.toLowerCase()));
    if (cols.has('key') && cols.has('value')) return 'kv';
    if (cols.has('signup_bonus') || cols.has('refer_bonus')) return 'wide';
  } catch {
    // Fallback to kv
  }
  return 'kv';
}

export async function getSettings(db: D1Database, env: Env): Promise<BotSettings> {
  const defaults: BotSettings = {
    signup_bonus: 5,
    refer_bonus: 5,
    min_withdraw: 20,
    daily_bonus: 1,
    logs_enabled: true,
    logs_channel_id: getDefaultLogsGroupId(env),
    strict_force_join: true,
  };

  try {
    const mode = await detectSettingsMode(db);
    if (mode === 'kv') {
      await db
        .prepare(
          `INSERT OR IGNORE INTO settings (key, value) VALUES
           ('signup_bonus', '5'),
           ('refer_bonus', '5'),
           ('min_withdraw', '20'),
           ('daily_bonus', '1'),
           ('logs_enabled', '1'),
           ('logs_channel_id', ?),
           ('strict_force_join', '1')`
        )
        .bind(defaults.logs_channel_id)
        .run();

      const rows = await db
        .prepare('SELECT key, value FROM settings')
        .all<{ key: string; value: string }>();

      const map = new Map<string, string>();
      for (const r of rows.results || []) {
        map.set(r.key, r.value);
      }

      return {
        signup_bonus: Number(map.get('signup_bonus') ?? defaults.signup_bonus) || 5,
        refer_bonus: Number(map.get('refer_bonus') ?? defaults.refer_bonus) || 5,
        min_withdraw: Number(map.get('min_withdraw') ?? defaults.min_withdraw) || 20,
        daily_bonus: Number(map.get('daily_bonus') ?? defaults.daily_bonus) || 1,
        logs_enabled: (map.get('logs_enabled') ?? '1') !== '0',
        logs_channel_id: (map.get('logs_channel_id') || defaults.logs_channel_id).trim(),
        strict_force_join: (map.get('strict_force_join') ?? '1') !== '0',
      };
    } else {
      const row = await db
        .prepare('SELECT * FROM settings LIMIT 1')
        .first<Record<string, unknown>>();
      if (!row) return defaults;
      return {
        signup_bonus: Number(row.signup_bonus ?? defaults.signup_bonus) || 5,
        refer_bonus: Number(row.refer_bonus ?? defaults.refer_bonus) || 5,
        min_withdraw: Number(row.min_withdraw ?? defaults.min_withdraw) || 20,
        daily_bonus: Number(row.daily_bonus ?? defaults.daily_bonus) || 1,
        logs_enabled: Number(row.logs_enabled ?? 1) !== 0,
        logs_channel_id: String(row.logs_channel_id || defaults.logs_channel_id).trim(),
        strict_force_join: Number(row.strict_force_join ?? 1) !== 0,
      };
    }
  } catch {
    return defaults;
  }
}

export async function updateSetting(
  db: D1Database,
  key: keyof BotSettings,
  value: string | number | boolean
): Promise<void> {
  const normalized =
    typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
  const mode = await detectSettingsMode(db);
  if (mode === 'kv') {
    await db
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, unixepoch())
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()`
      )
      .bind(key, normalized)
      .run();
  } else {
    const allowedColumns: ReadonlySet<string> = new Set([
      'signup_bonus',
      'refer_bonus',
      'min_withdraw',
      'daily_bonus',
      'logs_enabled',
      'logs_channel_id',
      'strict_force_join',
    ]);
    if (!allowedColumns.has(key)) return;
    await db
      .prepare(`UPDATE settings SET ${key} = ?`)
      .bind(typeof value === 'boolean' ? (value ? 1 : 0) : value)
      .run();
  }
}

export async function isAdmin(db: D1Database, env: Env, userId: number): Promise<boolean> {
  if (userId === getOwnerId(env)) return true;
  const row = await db
    .prepare('SELECT user_id FROM admins WHERE user_id = ?')
    .bind(userId)
    .first<{ user_id: number }>();
  return Boolean(row);
}

export async function ensureUser(
  db: D1Database,
  params: {
    userId: number;
    username?: string | null;
    firstName?: string | null;
    referredBy?: number | null;
  }
): Promise<{ user: UserRow; isNew: boolean }> {
  const existing = await db
    .prepare('SELECT * FROM users WHERE user_id = ?')
    .bind(params.userId)
    .first<UserRow>();

  if (existing) {
    await db
      .prepare(
        `UPDATE users
         SET username = COALESCE(?, username),
             first_name = COALESCE(?, first_name),
             updated_at = unixepoch()
         WHERE user_id = ?`
      )
      .bind(params.username ?? null, params.firstName ?? null, params.userId)
      .run();
    const refreshed = await db
      .prepare('SELECT * FROM users WHERE user_id = ?')
      .bind(params.userId)
      .first<UserRow>();
    return { user: refreshed || existing, isNew: false };
  }

  let validReferrer: number | null = null;
  if (params.referredBy && params.referredBy !== params.userId) {
    const refExists = await db
      .prepare('SELECT user_id FROM users WHERE user_id = ? AND is_banned = 0')
      .bind(params.referredBy)
      .first<{ user_id: number }>();
    if (refExists) validReferrer = refExists.user_id;
  }

  await db
    .prepare(
      `INSERT OR IGNORE INTO users (
         user_id, username, first_name, referred_by,
         balance, total_earned, total_withdrawn, referral_count,
         channel_verified, device_verified, signup_credited, refer_credited,
         is_banned, created_at, updated_at
       ) VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, unixepoch(), unixepoch())`
    )
    .bind(
      params.userId,
      params.username ?? null,
      params.firstName ?? null,
      validReferrer
    )
    .run();

  const created = await db
    .prepare('SELECT * FROM users WHERE user_id = ?')
    .bind(params.userId)
    .first<UserRow>();

  if (!created) {
    throw new Error('Failed to upsert user record in D1');
  }
  return { user: created, isNew: true };
}

export async function getUser(db: D1Database, userId: number): Promise<UserRow | null> {
  return db.prepare('SELECT * FROM users WHERE user_id = ?').bind(userId).first<UserRow>();
}

export async function setPendingAction(
  db: D1Database,
  userId: number,
  action: string | null
): Promise<void> {
  await db
    .prepare('UPDATE users SET pending_action = ?, updated_at = unixepoch() WHERE user_id = ?')
    .bind(action, userId)
    .run();
}

export async function getActiveForceChannels(
  db: D1Database,
  env: Env
): Promise<ForceChannelRow[]> {
  const rows = await db
    .prepare('SELECT * FROM force_channels WHERE is_active = 1 ORDER BY created_at ASC')
    .all<ForceChannelRow>();
  const channels = rows.results || [];
  if (channels.length > 0) return channels;

  const fallback = (env.FORCE_CHANNELS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return fallback.map((ch) => ({
    channel_id: ch,
    title: ch.startsWith('@') ? ch : 'Official Channel',
    invite_link: ch.startsWith('@') ? `https://t.me/${ch.slice(1)}` : null,
    is_active: 1,
  }));
}

/**
 * Idempotent Verification Reward Engine:
 * Credits `signup_bonus` to the user and `refer_bonus` to the referrer ONLY AFTER
 * BOTH `channel_verified === 1` AND `device_verified === 1`.
 * Uses atomic conditional UPDATE with `signup_credited = 0` / `refer_credited = 0`
 * so concurrent webhook/mini-app callbacks can NEVER double-credit.
 */
export async function tryCreditVerificationRewards(
  db: D1Database,
  env: Env,
  userId: number
): Promise<{
  signupCreditedNow: boolean;
  signupAmount: number;
  referCreditedNow: boolean;
  referAmount: number;
  referrerId: number | null;
}> {
  const settings = await getSettings(db, env);
  const user = await getUser(db, userId);

  if (!user || user.is_banned === 1) {
    return {
      signupCreditedNow: false,
      signupAmount: 0,
      referCreditedNow: false,
      referAmount: 0,
      referrerId: null,
    };
  }

  if (user.channel_verified !== 1 || user.device_verified !== 1) {
    return {
      signupCreditedNow: false,
      signupAmount: 0,
      referCreditedNow: false,
      referAmount: 0,
      referrerId: user.referred_by,
    };
  }

  let signupCreditedNow = false;
  if (settings.signup_bonus > 0) {
    const res = await db
      .prepare(
        `UPDATE users
         SET balance = balance + ?,
             total_earned = total_earned + ?,
             signup_credited = 1,
             updated_at = unixepoch()
         WHERE user_id = ?
           AND is_banned = 0
           AND channel_verified = 1
           AND device_verified = 1
           AND signup_credited = 0`
      )
      .bind(settings.signup_bonus, settings.signup_bonus, userId)
      .run();
    signupCreditedNow = (res.meta?.changes ?? 0) === 1;
  } else {
    await db
      .prepare(
        `UPDATE users SET signup_credited = 1, updated_at = unixepoch()
         WHERE user_id = ? AND channel_verified = 1 AND device_verified = 1 AND signup_credited = 0`
      )
      .bind(userId)
      .run();
  }

  let referCreditedNow = false;
  if (user.referred_by && user.referred_by !== userId && settings.refer_bonus > 0) {
    const lockRefer = await db
      .prepare(
        `UPDATE users
         SET refer_credited = 1, updated_at = unixepoch()
         WHERE user_id = ?
           AND is_banned = 0
           AND channel_verified = 1
           AND device_verified = 1
           AND refer_credited = 0
           AND referred_by IS NOT NULL`
      )
      .bind(userId)
      .run();

    if ((lockRefer.meta?.changes ?? 0) === 1) {
      const creditRef = await db
        .prepare(
          `UPDATE users
           SET balance = balance + ?,
               total_earned = total_earned + ?,
               referral_count = referral_count + 1,
               updated_at = unixepoch()
           WHERE user_id = ? AND is_banned = 0`
        )
        .bind(settings.refer_bonus, settings.refer_bonus, user.referred_by)
        .run();
      referCreditedNow = (creditRef.meta?.changes ?? 0) === 1;
    }
  }

  return {
    signupCreditedNow,
    signupAmount: signupCreditedNow ? settings.signup_bonus : 0,
    referCreditedNow,
    referAmount: referCreditedNow ? settings.refer_bonus : 0,
    referrerId: user.referred_by,
  };
}

/**
 * Upserts device fingerprint hash, tracks multi-account clusters (`account_count > 1`),
 * and marks `device_verified = 1` if the device is not banned.
 */
export async function upsertDeviceAndVerifyUser(
  db: D1Database,
  params: {
    userId: number;
    deviceHash: string;
    signalsJson: string;
  }
): Promise<{
  ok: boolean;
  reason?: string;
  accountCount: number;
  isCluster: boolean;
  isBannedDevice: boolean;
}> {
  const user = await getUser(db, params.userId);
  if (!user) {
    return {
      ok: false,
      reason: 'User account not initialized. Send /start in the bot first.',
      accountCount: 0,
      isCluster: false,
      isBannedDevice: false,
    };
  }
  if (user.is_banned === 1) {
    return {
      ok: false,
      reason: 'Account is suspended.',
      accountCount: 0,
      isCluster: false,
      isBannedDevice: false,
    };
  }

  const existingDevice = await db
    .prepare('SELECT * FROM devices WHERE device_hash = ?')
    .bind(params.deviceHash)
    .first<DeviceRow>();

  if (existingDevice && existingDevice.is_banned === 1) {
    return {
      ok: false,
      reason: 'This device has been flagged and blocked for multi-account abuse.',
      accountCount: existingDevice.account_count,
      isCluster: existingDevice.account_count > 1,
      isBannedDevice: true,
    };
  }

  let linkedUids: number[] = [];
  if (existingDevice) {
    try {
      const parsed = JSON.parse(existingDevice.linked_uids);
      if (Array.isArray(parsed)) {
        linkedUids = parsed.map(Number).filter((n) => Number.isFinite(n));
      }
    } catch {
      linkedUids = [existingDevice.first_uid];
    }
    if (!linkedUids.includes(params.userId)) {
      linkedUids.push(params.userId);
    }
    const accountCount = linkedUids.length;
    const isFlagged = accountCount > 1 ? 1 : existingDevice.is_flagged;

    await db
      .prepare(
        `UPDATE devices
         SET account_count = ?,
             linked_uids = ?,
             is_flagged = ?,
             signals_json = ?,
             last_seen_at = unixepoch()
         WHERE device_hash = ?`
      )
      .bind(
        accountCount,
        JSON.stringify(linkedUids),
        isFlagged,
        params.signalsJson,
        params.deviceHash
      )
      .run();
  } else {
    linkedUids = [params.userId];
    await db
      .prepare(
        `INSERT OR IGNORE INTO devices (
           device_hash, first_uid, account_count, linked_uids,
           is_flagged, is_banned, signals_json, last_seen_at, created_at
         ) VALUES (?, ?, 1, ?, 0, 0, ?, unixepoch(), unixepoch())`
      )
      .bind(
        params.deviceHash,
        params.userId,
        JSON.stringify(linkedUids),
        params.signalsJson
      )
      .run();
  }

  await db
    .prepare(
      `UPDATE users
       SET device_verified = 1,
           device_hash = ?,
           updated_at = unixepoch()
       WHERE user_id = ?`
    )
    .bind(params.deviceHash, params.userId)
    .run();

  const accountCount = linkedUids.length;
  return {
    ok: true,
    accountCount,
    isCluster: accountCount > 1,
    isBannedDevice: false,
  };
}

export async function createWithdrawalRequest(
  db: D1Database,
  userId: number,
  amount: number,
  upiId: string
): Promise<{ ok: boolean; withdrawalId?: number; error?: string }> {
  const deduct = await db
    .prepare(
      `UPDATE users
       SET balance = balance - ?,
           updated_at = unixepoch()
       WHERE user_id = ? AND is_banned = 0 AND balance >= ?`
    )
    .bind(amount, userId, amount)
    .run();

  if ((deduct.meta?.changes ?? 0) !== 1) {
    return { ok: false, error: 'Insufficient balance or account unavailable.' };
  }

  const inserted = await db
    .prepare(
      `INSERT INTO withdrawals (user_id, amount, upi_id, status, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', unixepoch(), unixepoch())`
    )
    .bind(userId, amount, upiId)
    .run();

  return {
    ok: true,
    withdrawalId: Number(inserted.meta?.last_row_id ?? 0),
  };
}

export async function approveWithdrawal(
  db: D1Database,
  withdrawalId: number,
  adminId: number
): Promise<{ ok: boolean; row?: WithdrawalRow }> {
  const row = await db
    .prepare('SELECT * FROM withdrawals WHERE id = ?')
    .bind(withdrawalId)
    .first<WithdrawalRow>();

  if (!row || row.status !== 'pending') return { ok: false };

  const res = await db
    .prepare(
      `UPDATE withdrawals
       SET status = 'paid', processed_by = ?, updated_at = unixepoch()
       WHERE id = ? AND status = 'pending'`
    )
    .bind(adminId, withdrawalId)
    .run();

  if ((res.meta?.changes ?? 0) !== 1) return { ok: false };

  await db
    .prepare(
      `UPDATE users
       SET total_withdrawn = total_withdrawn + ?, updated_at = unixepoch()
       WHERE user_id = ?`
    )
    .bind(row.amount, row.user_id)
    .run();

  return { ok: true, row: { ...row, status: 'paid', processed_by: adminId } };
}

export async function rejectWithdrawalAndRefund(
  db: D1Database,
  withdrawalId: number,
  adminId: number
): Promise<{ ok: boolean; row?: WithdrawalRow }> {
  const row = await db
    .prepare('SELECT * FROM withdrawals WHERE id = ?')
    .bind(withdrawalId)
    .first<WithdrawalRow>();

  if (!row || row.status !== 'pending') return { ok: false };

  const res = await db
    .prepare(
      `UPDATE withdrawals
       SET status = 'rejected', processed_by = ?, updated_at = unixepoch()
       WHERE id = ? AND status = 'pending'`
    )
    .bind(adminId, withdrawalId)
    .run();

  if ((res.meta?.changes ?? 0) !== 1) return { ok: false };

  await db
    .prepare(
      `UPDATE users
       SET balance = balance + ?, updated_at = unixepoch()
       WHERE user_id = ?`
    )
    .bind(row.amount, row.user_id)
    .run();

  return { ok: true, row: { ...row, status: 'rejected', processed_by: adminId } };
}

export async function redeemGiftCode(
  db: D1Database,
  userId: number,
  rawCode: string
): Promise<{ ok: boolean; amount?: number; error?: string }> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return { ok: false, error: 'Invalid gift code format.' };

  const gift = await db
    .prepare('SELECT * FROM gift_codes WHERE code = ? AND is_active = 1')
    .bind(code)
    .first<GiftCodeRow>();

  if (!gift) return { ok: false, error: 'Gift code invalid or disabled.' };
  if (gift.used_count >= gift.max_uses) {
    return { ok: false, error: 'Gift code usage limit reached.' };
  }

  const already = await db
    .prepare('SELECT id FROM gift_claims WHERE code = ? AND user_id = ?')
    .bind(code, userId)
    .first<{ id: number }>();

  if (already) return { ok: false, error: 'You already claimed this gift code.' };

  const bumpUse = await db
    .prepare(
      `UPDATE gift_codes
       SET used_count = used_count + 1
       WHERE code = ? AND is_active = 1 AND used_count < max_uses`
    )
    .bind(code)
    .run();

  if ((bumpUse.meta?.changes ?? 0) !== 1) {
    return { ok: false, error: 'Gift code just ran out of claims.' };
  }

  await db
    .prepare(
      `INSERT OR IGNORE INTO gift_claims (code, user_id, amount, claimed_at)
       VALUES (?, ?, ?, unixepoch())`
    )
    .bind(code, userId, gift.amount)
    .run();

  await db
    .prepare(
      `UPDATE users
       SET balance = balance + ?, total_earned = total_earned + ?, updated_at = unixepoch()
       WHERE user_id = ?`
    )
    .bind(gift.amount, gift.amount, userId)
    .run();

  return { ok: true, amount: gift.amount };
}

export async function getActiveBroadcastJob(
  db: D1Database
): Promise<BroadcastJobRow | null> {
  return db
    .prepare(
      `SELECT * FROM broadcast_jobs
       WHERE status IN ('running', 'paused')
       ORDER BY id DESC LIMIT 1`
    )
    .first<BroadcastJobRow>();
}

export async function getLatestBroadcastJob(
  db: D1Database
): Promise<BroadcastJobRow | null> {
  return db
    .prepare('SELECT * FROM broadcast_jobs ORDER BY id DESC LIMIT 1')
    .first<BroadcastJobRow>();
}
