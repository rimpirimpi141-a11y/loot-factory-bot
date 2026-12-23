import {
  BotSettings,
  BroadcastJobRow,
  DeviceMeta,
  DeviceRow,
  Env,
  ForceChannelRow,
  GiftCodeRow,
  LOCKED_LOGS_GROUP_ID,
  LOCKED_OWNER_ID,
  LeaderboardEntry,
  ReferralPenaltyRow,
  ShakeLogRow,
  UserRow,
  WithdrawalRow,
} from './types';

export interface SchemaHealthReport {
  ok: boolean;
  ranAt: number;
  cached: boolean;
  addedColumns: string[];
  backfilled: string[];
  settingsMode: 'kv' | 'wide';
  userColumns: string[];
  giftCodeColumns: string[];
}

/**
 * Strictly normalizes any Telegram user ID to a safe positive integer.
 * Prevents string/float mismatches between Mini App JSON writes and D1 integer PK reads.
 */
export function normalizeUserId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const cleaned = typeof value === 'string' ? value.trim() : value;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  const intVal = Math.trunc(num);
  if (!Number.isSafeInteger(intVal) || intVal <= 0) return null;
  return intVal;
}

export function getOwnerId(env: Env): number {
  return normalizeUserId(env.OWNER_ID) ?? LOCKED_OWNER_ID;
}

export function getDefaultLogsGroupId(env: Env): string {
  return (env.LOGS_GROUP_ID || LOCKED_LOGS_GROUP_ID).trim();
}

// Isolate-level memoization so ensureSchema runs once per Worker isolate lifetime
let schemaReadyPromise: Promise<SchemaHealthReport> | null = null;
let lastSchemaReport: SchemaHealthReport | null = null;

// Short-lived isolate caches to slash D1 read spikes under burst traffic
const SETTINGS_CACHE_TTL_MS = 15_000;
const CHANNELS_CACHE_TTL_MS = 30_000;
let settingsCache: { value: BotSettings; expiresAt: number } | null = null;
let activeChannelsCache: { value: ForceChannelRow[]; expiresAt: number } | null = null;

export function invalidateSettingsCache(): void {
  settingsCache = null;
}

export function invalidateChannelsCache(): void {
  activeChannelsCache = null;
}

/**
 * Resets the isolate-level memoized schema guard so the next ensureSchema(db)
 * re-inspects D1 PRAGMAs and re-applies any missing columns or default seeds.
 */
export function resetSchemaCache(): void {
  schemaReadyPromise = null;
  lastSchemaReport = null;
  settingsCache = null;
  activeChannelsCache = null;
}

async function getTableColumns(
  db: D1Database,
  table: 'users' | 'gift_codes' | 'settings' | 'force_channels'
): Promise<Set<string>> {
  try {
    const info = await db
      .prepare(`PRAGMA table_info(${table})`)
      .all<{ name: string }>();
    return new Set((info.results || []).map((c) => String(c.name).toLowerCase()));
  } catch {
    return new Set<string>();
  }
}

async function safeAddColumn(
  db: D1Database,
  table: 'users' | 'gift_codes' | 'settings' | 'force_channels',
  existingCols: Set<string>,
  columnName: string,
  sqlTypeAndDefault: string,
  addedColumns: string[]
): Promise<boolean> {
  if (existingCols.has(columnName.toLowerCase())) return false;
  try {
    // SQLite/D1 ALTER TABLE only permits constant defaults (never unixepoch())
    await db
      .prepare(`ALTER TABLE ${table} ADD COLUMN ${columnName} ${sqlTypeAndDefault}`)
      .run();
    existingCols.add(columnName.toLowerCase());
    addedColumns.push(`${table}.${columnName}`);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/duplicate column/i.test(msg)) {
      existingCols.add(columnName.toLowerCase());
      return false;
    }
    throw err;
  }
}

async function runSchemaBootstrap(
  db: D1Database,
  logsGroupId: string,
  ownerId: number
): Promise<SchemaHealthReport> {
  const addedColumns: string[] = [];
  const backfilled: string[] = [];

  // 1. Ensure all 9 live tables exist non-destructively (safe on empty or live D1)
  const ddlStatements = [
    `CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS users (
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
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      last_seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS devices (
      device_hash TEXT PRIMARY KEY,
      first_user_id INTEGER,
      account_count INTEGER NOT NULL DEFAULT 1,
      is_flagged INTEGER NOT NULL DEFAULT 0,
      last_seen TEXT,
      meta_json TEXT NOT NULL DEFAULT '{}',
      last_seen_at INTEGER,
      signals_json TEXT NOT NULL DEFAULT '{}'
    )`,
    `CREATE TABLE IF NOT EXISTS admins (
      user_id INTEGER PRIMARY KEY,
      added_by INTEGER,
      role TEXT NOT NULL DEFAULT 'admin',
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS force_channels (
      channel_id TEXT PRIMARY KEY,
      chat_id TEXT,
      username TEXT,
      title TEXT,
      invite_link TEXT,
      status TEXT DEFAULT 'unknown',
      last_error TEXT,
      checked_at INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS channel_join_records (
      channel_key TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      source TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      PRIMARY KEY (channel_key, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS withdrawals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      upi_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      processed_by INTEGER,
      note TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS gift_codes (
      code TEXT PRIMARY KEY,
      amount REAL NOT NULL,
      max_uses INTEGER NOT NULL DEFAULT 1,
      used_count INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS gift_code_claims (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      claimed_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(code, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS gift_claims (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      claimed_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(code, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS broadcast_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER NOT NULL,
      message_html TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',
      last_user_id INTEGER NOT NULL DEFAULT 0,
      total_users INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      blocked_count INTEGER NOT NULL DEFAULT 0,
      deactivated_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      next_retry_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS shake_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      reward_amount REAL NOT NULL,
      source TEXT NOT NULL DEFAULT 'tree_shake',
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS referral_penalties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      referred_user_id INTEGER NOT NULL UNIQUE,
      referrer_user_id INTEGER NOT NULL,
      penalty_amount REAL NOT NULL DEFAULT 1,
      joined_at INTEGER NOT NULL,
      left_at INTEGER NOT NULL DEFAULT (unixepoch()),
      channel_id TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
  ];

  for (const sql of ddlStatements) {
    await db.prepare(sql).run();
  }

  // 2. Inspect `users` columns via PRAGMA table_info(users) & heal missing columns
  const userCols = await getTableColumns(db, 'users');
  const userColumnSpecs: Array<[string, string]> = [
    ['username', 'TEXT'],
    ['first_name', 'TEXT'],
    ['referred_by', 'INTEGER'],
    ['balance', 'REAL DEFAULT 0'],
    ['total_earned', 'REAL DEFAULT 0'],
    ['total_withdrawn', 'REAL DEFAULT 0'],
    ['referral_count', 'INTEGER DEFAULT 0'],
    ['upi_id', 'TEXT'],
    ['channel_verified', 'INTEGER DEFAULT 0'],
    ['device_verified', 'INTEGER DEFAULT 0'],
    ['device_verified_at', 'INTEGER DEFAULT 0'],
    ['signup_credited', 'INTEGER DEFAULT 0'],
    ['refer_credited', 'INTEGER DEFAULT 0'],
    ['device_hash', 'TEXT'],
    ['is_banned', 'INTEGER DEFAULT 0'],
    ['pending_action', 'TEXT'],
    ['last_bonus_at', 'INTEGER DEFAULT 0'],
    ['shakes_balance', 'INTEGER DEFAULT 0'],
    ['total_shakes_used', 'INTEGER DEFAULT 0'],
    ['last_daily_shake_at', 'INTEGER DEFAULT 0'],
    ['joined_at', 'INTEGER DEFAULT 0'],
    ['created_at', 'INTEGER'],
    ['last_seen_at', 'INTEGER'],
    ['updated_at', 'INTEGER'],
  ];

  for (const [col, spec] of userColumnSpecs) {
    await safeAddColumn(db, 'users', userCols, col, spec, addedColumns);
  }

  // Backfill `users.created_at` from legacy `joined_at` via COALESCE
  if (userCols.has('joined_at')) {
    const res = await db
      .prepare(
        `UPDATE users
         SET created_at = COALESCE(NULLIF(created_at, 0), NULLIF(joined_at, 0), unixepoch())
         WHERE created_at IS NULL OR created_at = 0`
      )
      .run();
    if ((res.meta?.changes ?? 0) > 0) backfilled.push('users.created_at<-joined_at');
  } else {
    await db
      .prepare(
        `UPDATE users
         SET created_at = COALESCE(NULLIF(created_at, 0), unixepoch())
         WHERE created_at IS NULL OR created_at = 0`
      )
      .run();
  }

  // Ensure joined_at is always populated from created_at / unixepoch for 30h penalty tracking
  await db
    .prepare(
      `UPDATE users
       SET joined_at = COALESCE(NULLIF(joined_at, 0), NULLIF(created_at, 0), unixepoch())
       WHERE joined_at IS NULL OR joined_at = 0`
    )
    .run();

  // Backfill `users.last_seen_at` from legacy `last_seen` via COALESCE
  if (userCols.has('last_seen')) {
    const res = await db
      .prepare(
        `UPDATE users
         SET last_seen_at = COALESCE(NULLIF(last_seen_at, 0), NULLIF(last_seen, 0), NULLIF(created_at, 0), unixepoch())
         WHERE last_seen_at IS NULL OR last_seen_at = 0`
      )
      .run();
    if ((res.meta?.changes ?? 0) > 0) backfilled.push('users.last_seen_at<-last_seen');
  } else {
    await db
      .prepare(
        `UPDATE users
         SET last_seen_at = COALESCE(NULLIF(last_seen_at, 0), NULLIF(created_at, 0), unixepoch())
         WHERE last_seen_at IS NULL OR last_seen_at = 0`
      )
      .run();
  }

  await db
    .prepare(
      `UPDATE users
       SET updated_at = COALESCE(NULLIF(updated_at, 0), NULLIF(last_seen_at, 0), unixepoch())
       WHERE updated_at IS NULL OR updated_at = 0`
    )
    .run();

  // Backfill device_verified_at for already-verified rows so epoch checks are accurate
  await db
    .prepare(
      `UPDATE users
       SET device_verified_at = COALESCE(NULLIF(device_verified_at, 0), NULLIF(updated_at, 0), NULLIF(last_seen_at, 0), unixepoch())
       WHERE COALESCE(device_verified, 0) = 1
         AND (device_verified_at IS NULL OR device_verified_at = 0)`
    )
    .run();

  // 3. Inspect `gift_codes` columns via PRAGMA table_info(gift_codes) & heal missing columns
  const giftCols = await getTableColumns(db, 'gift_codes');
  const giftColumnSpecs: Array<[string, string]> = [
    ['max_uses', 'INTEGER DEFAULT 1'],
    ['used_count', 'INTEGER DEFAULT 0'],
    ['expires_at', 'INTEGER DEFAULT 0'],
    ['is_active', 'INTEGER DEFAULT 1'],
    ['created_by', 'INTEGER'],
    ['created_at', 'INTEGER'],
  ];

  for (const [col, spec] of giftColumnSpecs) {
    await safeAddColumn(db, 'gift_codes', giftCols, col, spec, addedColumns);
  }

  // Backfill `gift_codes.max_uses` from legacy `max_claims` via COALESCE
  if (giftCols.has('max_claims')) {
    const res = await db
      .prepare(
        `UPDATE gift_codes
         SET max_uses = COALESCE(NULLIF(max_uses, 0), NULLIF(max_claims, 0), 1)
         WHERE max_uses IS NULL OR max_uses <= 0`
      )
      .run();
    if ((res.meta?.changes ?? 0) > 0) backfilled.push('gift_codes.max_uses<-max_claims');
  } else {
    await db
      .prepare(
        `UPDATE gift_codes
         SET max_uses = COALESCE(NULLIF(max_uses, 0), 1)
         WHERE max_uses IS NULL OR max_uses <= 0`
      )
      .run();
  }

  // Backfill `gift_codes.used_count` from legacy `claimed_count` via COALESCE
  if (giftCols.has('claimed_count')) {
    const res = await db
      .prepare(
        `UPDATE gift_codes
         SET used_count = COALESCE(used_count, claimed_count, 0)
         WHERE used_count IS NULL`
      )
      .run();
    if ((res.meta?.changes ?? 0) > 0) backfilled.push('gift_codes.used_count<-claimed_count');
  } else {
    await db
      .prepare(
        `UPDATE gift_codes
         SET used_count = COALESCE(used_count, 0)
         WHERE used_count IS NULL`
      )
      .run();
  }

  await db
    .prepare(
      `UPDATE gift_codes
       SET created_at = COALESCE(NULLIF(created_at, 0), unixepoch())
       WHERE created_at IS NULL OR created_at = 0`
    )
    .run();

  // 4. Inspect `settings` table layout and seed default rows via INSERT OR IGNORE
  const settingsCols = await getTableColumns(db, 'settings');
  const settingsMode: 'kv' | 'wide' =
    settingsCols.has('key') && settingsCols.has('value')
      ? 'kv'
      : settingsCols.has('signup_bonus') ||
          settingsCols.has('welcome_bonus') ||
          settingsCols.has('refer_bonus')
        ? 'wide'
        : 'kv';

  if (settingsMode === 'kv') {
    await safeAddColumn(db, 'settings', settingsCols, 'updated_at', 'INTEGER', addedColumns);

    await db
      .prepare(
        `INSERT OR IGNORE INTO settings (key, value) VALUES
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
         ('logs_channel_id', ?),
         ('strict_force_join', '1')`
      )
      .bind(logsGroupId)
      .run();
  }

  // 5. Ensure primary owner exists in admins table without overwriting anything
  await db
    .prepare(
      `INSERT OR IGNORE INTO admins (user_id, added_by, role) VALUES (?, ?, 'owner')`
    )
    .bind(ownerId, ownerId)
    .run();

  // 5b. Inspect `force_channels` columns via PRAGMA table_info & heal missing normalization columns
  const fcCols = await getTableColumns(db, 'force_channels');
  const fcColumnSpecs: Array<[string, string]> = [
    ['chat_id', 'TEXT'],
    ['username', 'TEXT'],
    ['status', "TEXT DEFAULT 'unknown'"],
    ['last_error', 'TEXT'],
    ['checked_at', 'INTEGER DEFAULT 0'],
  ];
  for (const [col, spec] of fcColumnSpecs) {
    await safeAddColumn(db, 'force_channels', fcCols, col, spec, addedColumns);
  }
  await db
    .prepare(
      `UPDATE force_channels
       SET chat_id = channel_id
       WHERE (chat_id IS NULL OR chat_id = '')
         AND channel_id GLOB '-*'`
    )
    .run();
  await db
    .prepare(
      `UPDATE force_channels
       SET username = SUBSTR(channel_id, 2)
       WHERE (username IS NULL OR username = '')
         AND channel_id LIKE '@%'`
    )
    .run();

  // 6. Helpful non-destructive indexes (safe if already present)
  const indexStatements = [
    'CREATE INDEX IF NOT EXISTS idx_users_banned_id ON users (is_banned, user_id)',
    'CREATE INDEX IF NOT EXISTS idx_users_device_hash ON users (device_hash)',
    'CREATE INDEX IF NOT EXISTS idx_users_referrals ON users (referral_count DESC, updated_at ASC)',
    'CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users (referred_by, is_banned)',
    'CREATE INDEX IF NOT EXISTS idx_withdrawals_status_id ON withdrawals (status, id)',
    'CREATE INDEX IF NOT EXISTS idx_devices_cluster ON devices (account_count, last_seen_at)',
    'CREATE INDEX IF NOT EXISTS idx_broadcast_jobs_status ON broadcast_jobs (status, id)',
    'CREATE INDEX IF NOT EXISTS idx_shake_logs_user_id ON shake_logs (user_id, id)',
    'CREATE INDEX IF NOT EXISTS idx_gift_code_claims_user ON gift_code_claims (code, user_id)',
    'CREATE INDEX IF NOT EXISTS idx_referral_penalties_referrer ON referral_penalties (referrer_user_id, id)',
    'CREATE INDEX IF NOT EXISTS idx_channel_join_records_user ON channel_join_records (user_id, status)',
  ];
  for (const idx of indexStatements) {
    try {
      await db.prepare(idx).run();
    } catch {
      // Ignore index creation conflicts on exotic legacy schemas
    }
  }

  return {
    ok: true,
    ranAt: Math.floor(Date.now() / 1000),
    cached: false,
    addedColumns,
    backfilled,
    settingsMode,
    userColumns: Array.from(userCols).sort(),
    giftCodeColumns: Array.from(giftCols).sort(),
  };
}

/**
 * Memoized self-healing D1 schema guard.
 * Runs once per Worker isolate lifetime unless `force: true` is passed by an admin recheck.
 * Never caches rejected promises so transient D1 hiccups can recover on the next request.
 */
export async function ensureSchema(
  db: D1Database,
  options?: { force?: boolean; logsGroupId?: string; ownerId?: number }
): Promise<SchemaHealthReport> {
  if (options?.force) {
    resetSchemaCache();
  }

  if (schemaReadyPromise) {
    const report = await schemaReadyPromise;
    return { ...report, cached: true };
  }

  const logsGroupId = (options?.logsGroupId || LOCKED_LOGS_GROUP_ID).trim();
  const ownerId = options?.ownerId || LOCKED_OWNER_ID;

  schemaReadyPromise = runSchemaBootstrap(db, logsGroupId, ownerId)
    .then((report) => {
      lastSchemaReport = report;
      return report;
    })
    .catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });

  return schemaReadyPromise;
}

/**
 * Normalizes a raw `users` row (including legacy column aliases like `joined_at`/`last_seen`)
 * so downstream code never encounters undefined timestamps or NaN balances.
 */
function normalizeUserRow(raw: Record<string, unknown>): UserRow {
  const nowSec = Math.floor(Date.now() / 1000);
  const createdAt =
    Number(raw.created_at ?? raw.joined_at ?? nowSec) || nowSec;
  const lastSeenAt =
    Number(raw.last_seen_at ?? raw.last_seen ?? createdAt) || createdAt;
  const updatedAt =
    Number(raw.updated_at ?? lastSeenAt) || lastSeenAt;

  return {
    user_id: Number(raw.user_id ?? raw.id ?? 0),
    username: raw.username != null ? String(raw.username) : null,
    first_name: raw.first_name != null ? String(raw.first_name) : null,
    referred_by: raw.referred_by != null ? Number(raw.referred_by) : null,
    balance: Number(raw.balance ?? 0) || 0,
    total_earned: Number(raw.total_earned ?? 0) || 0,
    total_withdrawn: Number(raw.total_withdrawn ?? 0) || 0,
    referral_count: Number(raw.referral_count ?? 0) || 0,
    upi_id: raw.upi_id != null ? String(raw.upi_id) : null,
    channel_verified: Number(raw.channel_verified ?? 0) ? 1 : 0,
    device_verified: Number(raw.device_verified ?? 0) ? 1 : 0,
    device_verified_at: Number(raw.device_verified_at ?? 0) || 0,
    signup_credited: Number(raw.signup_credited ?? 0) ? 1 : 0,
    refer_credited: Number(raw.refer_credited ?? 0) ? 1 : 0,
    device_hash: raw.device_hash != null ? String(raw.device_hash) : null,
    is_banned: Number(raw.is_banned ?? 0) ? 1 : 0,
    pending_action: raw.pending_action != null ? String(raw.pending_action) : null,
    last_bonus_at: Number(raw.last_bonus_at ?? 0) || 0,
    shakes_balance: Math.max(0, Math.trunc(Number(raw.shakes_balance ?? 0) || 0)),
    total_shakes_used: Math.max(0, Math.trunc(Number(raw.total_shakes_used ?? 0) || 0)),
    last_daily_shake_at: Number(raw.last_daily_shake_at ?? 0) || 0,
    joined_at: Number(raw.joined_at ?? createdAt) || createdAt,
    created_at: createdAt,
    last_seen_at: lastSeenAt,
    updated_at: updatedAt,
  };
}

/**
 * Normalizes a raw `gift_codes` row (including legacy aliases `max_claims`/`claimed_count`).
 */
function normalizeGiftCodeRow(raw: Record<string, unknown>): GiftCodeRow {
  const nowSec = Math.floor(Date.now() / 1000);
  const maxUses = Math.max(1, Number(raw.max_uses ?? raw.max_claims ?? 1) || 1);
  const usedCount = Math.max(0, Number(raw.used_count ?? raw.claimed_count ?? 0) || 0);

  return {
    code: String(raw.code ?? '').toUpperCase(),
    amount: Number(raw.amount ?? 0) || 0,
    max_uses: maxUses,
    used_count: usedCount,
    expires_at: Math.max(0, Math.trunc(Number(raw.expires_at ?? 0) || 0)),
    is_active: Number(raw.is_active ?? 1) ? 1 : 0,
    created_by: raw.created_by != null ? Number(raw.created_by) : null,
    created_at: Number(raw.created_at ?? nowSec) || nowSec,
  };
}

async function detectSettingsMode(db: D1Database): Promise<'kv' | 'wide'> {
  if (lastSchemaReport) return lastSchemaReport.settingsMode;
  const cols = await getTableColumns(db, 'settings');
  if (cols.has('key') && cols.has('value')) return 'kv';
  if (cols.has('signup_bonus') || cols.has('welcome_bonus') || cols.has('refer_bonus')) {
    return 'wide';
  }
  return 'kv';
}

export async function getSettings(db: D1Database, env: Env): Promise<BotSettings> {
  const nowMs = Date.now();
  if (settingsCache && nowMs < settingsCache.expiresAt) {
    return settingsCache.value;
  }

  const defaults: BotSettings = {
    welcome_bonus: 0,
    signup_bonus: 0,
    refer_bonus: 0,
    min_withdraw: 20,
    daily_bonus: 1,
    min_shake_reward: 3,
    max_shake_reward: 5,
    daily_bonus_shakes: 1,
    refer_shakes: 1,
    tree_season_active: true,
    bot_brand_name: "Santa's Snow Vault",
    season_epoch: 1,
    leaderboard_end_at: 0,
    lb_prize_1: 100,
    lb_prize_2: 70,
    lb_prize_3: 50,
    lb_prize_4_10: 20,
    lb_last_paid_epoch: 0,
    penalty_amount: 1,
    penalty_window_hours: 30,
    daily_gift_channel_url: 'https://t.me/smartmoneyboost2',
    maintenance: false,
    verify_required: true,
    strict_device_mode: true,
    require_reverify_epoch: 0,
    logs_enabled: true,
    logs_channel_id: getDefaultLogsGroupId(env),
    strict_force_join: true,
  };

  try {
    await ensureSchema(db, {
      logsGroupId: defaults.logs_channel_id,
      ownerId: getOwnerId(env),
    });

    const mode = await detectSettingsMode(db);
    if (mode === 'kv') {
      const rows = await db
        .prepare('SELECT key, value FROM settings')
        .all<{ key: string; value: string }>();

      const map = new Map<string, string>();
      for (const r of rows.results || []) {
        map.set(r.key, r.value);
      }

      const rawBonus =
        map.get('signup_bonus') ?? map.get('welcome_bonus') ?? String(defaults.welcome_bonus);
      const parsedBonus = Number(rawBonus);
      const bonusVal = Number.isFinite(parsedBonus) && parsedBonus >= 0 ? parsedBonus : 0;
      const reverifyEpoch = Math.max(0, Math.trunc(Number(map.get('require_reverify_epoch') ?? 0) || 0));

      const rawMinShake = Number(map.get('min_shake_reward') ?? defaults.min_shake_reward);
      const minShake = Number.isFinite(rawMinShake) && rawMinShake >= 0.5 ? rawMinShake : 3;
      const rawMaxShake = Number(map.get('max_shake_reward') ?? defaults.max_shake_reward);
      const maxShake = Math.max(minShake, Number.isFinite(rawMaxShake) ? rawMaxShake : 5);
      const rawDailyShakes = Math.trunc(Number(map.get('daily_bonus_shakes') ?? defaults.daily_bonus_shakes));
      const dailyShakes = Math.min(3, Math.max(1, Number.isFinite(rawDailyShakes) ? rawDailyShakes : 1));
      const rawReferShakes = Math.trunc(Number(map.get('refer_shakes') ?? defaults.refer_shakes));
      const referShakes = Math.max(0, Number.isFinite(rawReferShakes) ? rawReferShakes : 1);
      const brandName = (map.get('bot_brand_name') || defaults.bot_brand_name).trim() || defaults.bot_brand_name;
      const seasonEpoch = Math.max(1, Math.trunc(Number(map.get('season_epoch') ?? 1) || 1));
      const lbEndAt = Math.max(0, Math.trunc(Number(map.get('leaderboard_end_at') ?? 0) || 0));
      const lbPrize1 = Math.max(0, Number(map.get('lb_prize_1') ?? defaults.lb_prize_1) || 0);
      const lbPrize2 = Math.max(0, Number(map.get('lb_prize_2') ?? defaults.lb_prize_2) || 0);
      const lbPrize3 = Math.max(0, Number(map.get('lb_prize_3') ?? defaults.lb_prize_3) || 0);
      const lbPrize4To10 = Math.max(0, Number(map.get('lb_prize_4_10') ?? defaults.lb_prize_4_10) || 0);
      const lbLastPaid = Math.max(0, Math.trunc(Number(map.get('lb_last_paid_epoch') ?? 0) || 0));
      const penaltyAmt = Math.max(0, Number(map.get('penalty_amount') ?? defaults.penalty_amount) || 1);
      const penaltyWinHours = Math.max(1, Number(map.get('penalty_window_hours') ?? defaults.penalty_window_hours) || 30);
      const dailyGiftChannel = (map.get('daily_gift_channel_url') || defaults.daily_gift_channel_url).trim();

      const resolvedKv: BotSettings = {
        welcome_bonus: bonusVal,
        signup_bonus: bonusVal,
        refer_bonus: Number(map.get('refer_bonus') ?? defaults.refer_bonus) || 0,
        min_withdraw: Math.max(1, Number(map.get('min_withdraw') ?? defaults.min_withdraw) || 20),
        daily_bonus: Number(map.get('daily_bonus') ?? defaults.daily_bonus) || 1,
        min_shake_reward: minShake,
        max_shake_reward: maxShake,
        daily_bonus_shakes: dailyShakes,
        refer_shakes: referShakes,
        tree_season_active: (map.get('tree_season_active') ?? '1') !== '0',
        bot_brand_name: brandName,
        season_epoch: seasonEpoch,
        leaderboard_end_at: lbEndAt,
        lb_prize_1: lbPrize1,
        lb_prize_2: lbPrize2,
        lb_prize_3: lbPrize3,
        lb_prize_4_10: lbPrize4To10,
        lb_last_paid_epoch: lbLastPaid,
        penalty_amount: penaltyAmt,
        penalty_window_hours: penaltyWinHours,
        daily_gift_channel_url: dailyGiftChannel.startsWith('https://') ? dailyGiftChannel : defaults.daily_gift_channel_url,
        maintenance: (map.get('maintenance') ?? '0') === '1',
        verify_required: (map.get('verify_required') ?? '1') !== '0',
        strict_device_mode: (map.get('strict_device_mode') ?? '1') !== '0',
        require_reverify_epoch: reverifyEpoch,
        logs_enabled: (map.get('logs_enabled') ?? '1') !== '0',
        logs_channel_id: (map.get('logs_channel_id') || defaults.logs_channel_id).trim(),
        strict_force_join: (map.get('strict_force_join') ?? '1') !== '0',
      };
      settingsCache = { value: resolvedKv, expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS };
      return resolvedKv;
    }

    const row = await db
      .prepare('SELECT * FROM settings LIMIT 1')
      .first<Record<string, unknown>>();
    if (!row) return defaults;
    const rawBonus = Number(row.signup_bonus ?? row.welcome_bonus ?? defaults.welcome_bonus);
    const bonusVal = Number.isFinite(rawBonus) && rawBonus >= 0 ? rawBonus : 0;
    const reverifyEpoch = Math.max(0, Math.trunc(Number(row.require_reverify_epoch ?? 0) || 0));

    const minShake = Math.max(0.5, Number(row.min_shake_reward ?? defaults.min_shake_reward) || 3);
    const maxShake = Math.max(minShake, Number(row.max_shake_reward ?? defaults.max_shake_reward) || 5);
    const dailyShakes = Math.min(3, Math.max(1, Math.trunc(Number(row.daily_bonus_shakes ?? 1) || 1)));
    const referShakes = Math.max(0, Math.trunc(Number(row.refer_shakes ?? 1) || 1));

    return {
      welcome_bonus: bonusVal,
      signup_bonus: bonusVal,
      refer_bonus: Number(row.refer_bonus ?? defaults.refer_bonus) || 0,
      min_withdraw: Math.max(1, Number(row.min_withdraw ?? defaults.min_withdraw) || 20),
      daily_bonus: Number(row.daily_bonus ?? defaults.daily_bonus) || 1,
      min_shake_reward: minShake,
      max_shake_reward: maxShake,
      daily_bonus_shakes: dailyShakes,
      refer_shakes: referShakes,
      tree_season_active: Number(row.tree_season_active ?? 1) !== 0,
      bot_brand_name: String(row.bot_brand_name || defaults.bot_brand_name).trim(),
      season_epoch: Math.max(1, Math.trunc(Number(row.season_epoch ?? 1) || 1)),
      leaderboard_end_at: Math.max(0, Math.trunc(Number(row.leaderboard_end_at ?? 0) || 0)),
      lb_prize_1: Math.max(0, Number(row.lb_prize_1 ?? defaults.lb_prize_1) || 0),
      lb_prize_2: Math.max(0, Number(row.lb_prize_2 ?? defaults.lb_prize_2) || 0),
      lb_prize_3: Math.max(0, Number(row.lb_prize_3 ?? defaults.lb_prize_3) || 0),
      lb_prize_4_10: Math.max(0, Number(row.lb_prize_4_10 ?? defaults.lb_prize_4_10) || 0),
      lb_last_paid_epoch: Math.max(0, Math.trunc(Number(row.lb_last_paid_epoch ?? 0) || 0)),
      penalty_amount: Math.max(0, Number(row.penalty_amount ?? defaults.penalty_amount) || 1),
      penalty_window_hours: Math.max(1, Number(row.penalty_window_hours ?? defaults.penalty_window_hours) || 30),
      daily_gift_channel_url: String(row.daily_gift_channel_url || defaults.daily_gift_channel_url).trim(),
      maintenance: Number(row.maintenance ?? 0) === 1,
      verify_required: Number(row.verify_required ?? 1) !== 0,
      strict_device_mode: Number(row.strict_device_mode ?? 1) !== 0,
      require_reverify_epoch: reverifyEpoch,
      logs_enabled: Number(row.logs_enabled ?? 1) !== 0,
      logs_channel_id: String(row.logs_channel_id || defaults.logs_channel_id).trim(),
      strict_force_join: Number(row.strict_force_join ?? 1) !== 0,
    };
  } catch {
    return defaults;
  }
}

export async function getRawSetting(
  db: D1Database,
  key: string
): Promise<string | null> {
  try {
    await ensureSchema(db);
    const mode = await detectSettingsMode(db);
    if (mode !== 'kv') return null;
    const row = await db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export async function setRawSetting(
  db: D1Database,
  key: string,
  value: string
): Promise<void> {
  try {
    await ensureSchema(db);
    const mode = await detectSettingsMode(db);
    if (mode !== 'kv') return;
    await db
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, unixepoch())
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()`
      )
      .bind(key, value)
      .run();
  } catch {
    // Non-fatal metadata persistence
  }
}

export async function updateSetting(
  db: D1Database,
  key: keyof BotSettings,
  value: string | number | boolean
): Promise<void> {
  await ensureSchema(db);
  const normalized =
    typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
  const mode = await detectSettingsMode(db);

  if (mode === 'kv') {
    const keysToUpdate: string[] =
      key === 'signup_bonus' || key === 'welcome_bonus'
        ? ['signup_bonus', 'welcome_bonus']
        : [key];

    for (const targetKey of keysToUpdate) {
      await db
        .prepare(
          `INSERT INTO settings (key, value, updated_at)
           VALUES (?, ?, unixepoch())
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()`
        )
        .bind(targetKey, normalized)
        .run();
    }
    invalidateSettingsCache();
    return;
  }

  const allowedColumns: ReadonlySet<string> = new Set([
    'welcome_bonus',
    'signup_bonus',
    'refer_bonus',
    'min_withdraw',
    'daily_bonus',
    'min_shake_reward',
    'max_shake_reward',
    'daily_bonus_shakes',
    'refer_shakes',
    'tree_season_active',
    'bot_brand_name',
    'season_epoch',
    'leaderboard_end_at',
    'lb_prize_1',
    'lb_prize_2',
    'lb_prize_3',
    'lb_prize_4_10',
    'lb_last_paid_epoch',
    'penalty_amount',
    'penalty_window_hours',
    'daily_gift_channel_url',
    'maintenance',
    'verify_required',
    'strict_device_mode',
    'require_reverify_epoch',
    'logs_enabled',
    'logs_channel_id',
    'strict_force_join',
  ]);
  if (!allowedColumns.has(key)) return;
  const cols = await getTableColumns(db, 'settings');
  if (!cols.has(key)) return;
  await db
    .prepare(`UPDATE settings SET ${key} = ?`)
    .bind(typeof value === 'boolean' ? (value ? 1 : 0) : value)
    .run();
  invalidateSettingsCache();
}

export async function isAdmin(db: D1Database, env: Env, userId: number): Promise<boolean> {
  if (userId === getOwnerId(env)) return true;
  await ensureSchema(db, {
    logsGroupId: getDefaultLogsGroupId(env),
    ownerId: getOwnerId(env),
  });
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
  await ensureSchema(db);

  const existingRaw = await db
    .prepare('SELECT * FROM users WHERE user_id = ?')
    .bind(params.userId)
    .first<Record<string, unknown>>();

  if (existingRaw) {
    const nowSec = Math.floor(Date.now() / 1000);
    await db
      .prepare(
        `UPDATE users
         SET username = COALESCE(?, username),
             first_name = COALESCE(?, first_name),
             created_at = COALESCE(NULLIF(created_at, 0), unixepoch()),
             last_seen_at = unixepoch(),
             updated_at = unixepoch()
         WHERE user_id = ?`
      )
      .bind(params.username ?? null, params.firstName ?? null, params.userId)
      .run();

    const normalized = normalizeUserRow(existingRaw);
    return {
      user: {
        ...normalized,
        username: params.username ?? normalized.username,
        first_name: params.firstName ?? normalized.first_name,
        created_at: normalized.created_at || nowSec,
        last_seen_at: nowSec,
        updated_at: nowSec,
      },
      isNew: false,
    };
  }

  let validReferrer: number | null = null;
  if (params.referredBy && params.referredBy !== params.userId) {
    const refExists = await db
      .prepare('SELECT user_id FROM users WHERE user_id = ? AND COALESCE(is_banned, 0) = 0')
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
         is_banned, joined_at, created_at, last_seen_at, updated_at
       ) VALUES (?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, unixepoch(), unixepoch(), unixepoch(), unixepoch())`
    )
    .bind(
      params.userId,
      params.username ?? null,
      params.firstName ?? null,
      validReferrer
    )
    .run();

  const createdRaw = await db
    .prepare('SELECT * FROM users WHERE user_id = ?')
    .bind(params.userId)
    .first<Record<string, unknown>>();

  if (!createdRaw) {
    throw new Error('Failed to upsert user record in D1');
  }
  return { user: normalizeUserRow(createdRaw), isNew: true };
}

export async function getUser(db: D1Database, rawUserId: number): Promise<UserRow | null> {
  const userId = normalizeUserId(rawUserId);
  if (!userId) return null;
  await ensureSchema(db);
  const raw = await db
    .prepare('SELECT * FROM users WHERE user_id = ?')
    .bind(userId)
    .first<Record<string, unknown>>();
  return raw ? normalizeUserRow(raw) : null;
}

/**
 * Checks whether a user's Device Shield verification is currently valid
 * against `settings.require_reverify_epoch`.
 * OWNER_ID is always exempt and never forced to re-verify.
 */
export function isUserDeviceVerificationValid(
  user: UserRow,
  settings: BotSettings,
  ownerId: number
): boolean {
  const uid = normalizeUserId(user.user_id);
  if (uid && uid === ownerId) return true;
  if (user.device_verified !== 1) return false;
  if (settings.require_reverify_epoch <= 0) return true;
  const verifiedAt = Number(user.device_verified_at || 0);
  return verifiedAt >= settings.require_reverify_epoch;
}

/**
 * Triggers a fresh Device Shield re-verification requirement for all NON-OWNER users
 * while keeping OWNER_ID verified and unflagged.
 */
export async function forceReverifyAllNonOwners(
  db: D1Database,
  ownerId: number
): Promise<{ epoch: number; resetUsers: number }> {
  await ensureSchema(db);
  const epoch = Math.floor(Date.now() / 1000);
  const mode = await detectSettingsMode(db);

  const stmts: D1PreparedStatement[] = [];
  if (mode === 'kv') {
    stmts.push(
      db
        .prepare(
          `INSERT INTO settings (key, value, updated_at)
           VALUES ('require_reverify_epoch', ?, unixepoch())
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()`
        )
        .bind(String(epoch))
    );
  }
  const resetStmt = db
    .prepare(
      `UPDATE users
       SET device_verified = 0,
           device_verified_at = 0,
           updated_at = unixepoch()
       WHERE user_id != ?`
    )
    .bind(ownerId);
  stmts.push(resetStmt);

  const ownerKeepStmt = db
    .prepare(
      `UPDATE users
       SET device_verified = 1,
           device_verified_at = unixepoch(),
           updated_at = unixepoch()
       WHERE user_id = ?`
    )
    .bind(ownerId);
  stmts.push(ownerKeepStmt);

  const results = await db.batch(stmts);
  const resetIdx = mode === 'kv' ? 1 : 0;
  const resetUsers = Number(results[resetIdx]?.meta?.changes ?? 0);
  return { epoch, resetUsers };
}

/**
 * Safely parses `devices.meta_json` (which stores `linked_uids`, `is_banned`, etc.).
 */
export function parseDeviceMeta(
  raw: string | null | undefined,
  fallbackFirstUserId?: number | null
): DeviceMeta {
  let linked: number[] = [];
  let isBanned = false;
  let emulatorReasons: string[] | undefined;
  let ownerExempt: boolean | undefined;

  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.linked_uids)) {
          linked = Array.from(
            new Set(
              parsed.linked_uids
                .map((v) => normalizeUserId(v))
                .filter((v): v is number => v !== null)
            )
          );
        }
        isBanned = parsed.is_banned === true || parsed.is_banned === 1;
        if (Array.isArray(parsed.emulator_reasons)) {
          emulatorReasons = parsed.emulator_reasons.map(String);
        }
        if (typeof parsed.owner_exempt === 'boolean') {
          ownerExempt = parsed.owner_exempt;
        }
      }
    } catch {
      // Fall back to empty defaults
    }
  }

  const fb = normalizeUserId(fallbackFirstUserId);
  if (fb && !linked.includes(fb)) {
    linked.unshift(fb);
  }

  return {
    linked_uids: linked,
    is_banned: isBanned,
    ...(emulatorReasons ? { emulator_reasons: emulatorReasons } : {}),
    ...(ownerExempt !== undefined ? { owner_exempt: ownerExempt } : {}),
  };
}

/**
 * Guarantees OWNER_ID remains device_verified = 1 and unflagged on owner's device rows.
 */
export async function ensureOwnerUnflagged(
  db: D1Database,
  ownerId: number
): Promise<void> {
  try {
    const nowIso = new Date().toISOString();
    await db.batch([
      db
        .prepare(
          `UPDATE users
           SET device_verified = 1,
               device_verified_at = COALESCE(NULLIF(device_verified_at, 0), unixepoch()),
               updated_at = unixepoch()
           WHERE user_id = ? AND COALESCE(device_verified, 0) != 1`
        )
        .bind(ownerId),
      db
        .prepare(
          `UPDATE devices
           SET is_flagged = 0,
               meta_json = json_set(COALESCE(NULLIF(meta_json, ''), '{}'), '$.is_banned', json('false')),
               last_seen = ?,
               last_seen_at = unixepoch()
           WHERE first_user_id = ? OR meta_json LIKE ?`
        )
        .bind(nowIso, ownerId, `%${ownerId}%`),
    ]);
  } catch {
    // Non-fatal defensive guard
  }
}

export async function listUsersSafe(
  db: D1Database,
  limit: number,
  offset: number
): Promise<UserRow[]> {
  await ensureSchema(db);
  const rows = await db
    .prepare(
      `SELECT * FROM users
       ORDER BY COALESCE(NULLIF(created_at, 0), NULLIF(last_seen_at, 0), user_id) DESC
       LIMIT ? OFFSET ?`
    )
    .bind(limit, offset)
    .all<Record<string, unknown>>();
  return (rows.results || []).map(normalizeUserRow);
}

export async function setPendingAction(
  db: D1Database,
  userId: number,
  action: string | null
): Promise<void> {
  await ensureSchema(db);
  await db
    .prepare(
      `UPDATE users
       SET pending_action = ?, last_seen_at = unixepoch(), updated_at = unixepoch()
       WHERE user_id = ?`
    )
    .bind(action, userId)
    .run();
}

export async function getAllForceChannels(
  db: D1Database,
  env: Env
): Promise<ForceChannelRow[]> {
  await ensureSchema(db, {
    logsGroupId: getDefaultLogsGroupId(env),
    ownerId: getOwnerId(env),
  });
  const rows = await db
    .prepare(
      `SELECT * FROM force_channels
       ORDER BY COALESCE(created_at, 0) ASC`
    )
    .all<ForceChannelRow>();
  return rows.results || [];
}

export async function getActiveForceChannels(
  db: D1Database,
  env: Env
): Promise<ForceChannelRow[]> {
  await ensureSchema(db, {
    logsGroupId: getDefaultLogsGroupId(env),
    ownerId: getOwnerId(env),
  });

  const nowMs = Date.now();
  if (activeChannelsCache && nowMs < activeChannelsCache.expiresAt) {
    return activeChannelsCache.value;
  }

  const rows = await db
    .prepare(
      `SELECT * FROM force_channels
       WHERE COALESCE(is_active, 1) = 1
       ORDER BY COALESCE(created_at, 0) ASC`
    )
    .all<ForceChannelRow>();
  const channels = rows.results || [];
  if (channels.length > 0) {
    activeChannelsCache = { value: channels, expiresAt: Date.now() + CHANNELS_CACHE_TTL_MS };
    return channels;
  }

  const fallback = (env.FORCE_CHANNELS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return fallback.map((ch) => {
    const isNumeric = /^-\d+$/.test(ch);
    const isUser = /^@[A-Za-z0-9_]{4,}$/.test(ch);
    const pubMatch = ch.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z0-9_]{4,})(?:[/?#].*)?$/i);
    const privMatch = ch.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:\+|joinchat\/)([A-Za-z0-9_-]+)/i);
    if (pubMatch && pubMatch[1].toLowerCase() !== 'joinchat') {
      const uname = pubMatch[1];
      return {
        channel_id: `@${uname}`,
        chat_id: null,
        username: uname,
        title: `@${uname}`,
        invite_link: `https://t.me/${uname}`,
        status: 'unknown',
        is_active: 1,
      };
    }
    if (privMatch) {
      const normInvite = ch.startsWith('http') ? ch : `https://${ch}`;
      return {
        channel_id: normInvite,
        chat_id: null,
        username: null,
        title: 'Private Channel',
        invite_link: normInvite,
        status: 'needs_chat_id',
        is_active: 1,
      };
    }
    return {
      channel_id: ch,
      chat_id: isNumeric ? ch : null,
      username: isUser ? ch.slice(1) : null,
      title: isUser ? ch : 'Official Channel',
      invite_link: isUser ? `https://t.me/${ch.slice(1)}` : null,
      status: 'unknown',
      is_active: 1,
    };
  });
}

export async function upsertForceChannelNormalized(
  db: D1Database,
  input: {
    channel_id: string;
    chat_id?: string | null;
    username?: string | null;
    title?: string | null;
    invite_link?: string | null;
    status?: string;
    last_error?: string | null;
    checked_at?: number;
    replace_channel_id?: string | null;
  }
): Promise<void> {
  const checkedAt = input.checked_at ?? Math.floor(Date.now() / 1000);
  if (input.replace_channel_id && input.replace_channel_id !== input.channel_id) {
    await db
      .prepare('DELETE FROM force_channels WHERE channel_id = ?')
      .bind(input.replace_channel_id)
      .run();
  }
  await db
    .prepare(
      `INSERT INTO force_channels (
         channel_id, chat_id, username, title, invite_link, status, last_error, checked_at, is_active, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, unixepoch())
       ON CONFLICT(channel_id) DO UPDATE SET
         chat_id = COALESCE(NULLIF(excluded.chat_id, ''), force_channels.chat_id),
         username = COALESCE(NULLIF(excluded.username, ''), force_channels.username),
         title = COALESCE(NULLIF(excluded.title, ''), force_channels.title),
         invite_link = COALESCE(NULLIF(excluded.invite_link, ''), force_channels.invite_link),
         status = excluded.status,
         last_error = excluded.last_error,
         checked_at = excluded.checked_at,
         is_active = 1`
    )
    .bind(
      input.channel_id,
      input.chat_id ?? null,
      input.username ?? null,
      input.title ?? input.channel_id,
      input.invite_link ?? null,
      input.status ?? 'unknown',
      input.last_error ?? null,
      checkedAt
    )
    .run();
  invalidateChannelsCache();
}

export async function updateForceChannelHealth(
  db: D1Database,
  channelId: string,
  patch: {
    chat_id?: string | null;
    username?: string | null;
    title?: string | null;
    invite_link?: string | null;
    status: string;
    last_error?: string | null;
  }
): Promise<void> {
  const nowSec = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE force_channels
       SET chat_id = COALESCE(NULLIF(?, ''), chat_id),
           username = COALESCE(NULLIF(?, ''), username),
           title = COALESCE(NULLIF(?, ''), title),
           invite_link = COALESCE(NULLIF(?, ''), invite_link),
           status = ?,
           last_error = ?,
           checked_at = ?
       WHERE channel_id = ?`
    )
    .bind(
      patch.chat_id ?? null,
      patch.username ?? null,
      patch.title ?? null,
      patch.invite_link ?? null,
      patch.status,
      patch.last_error ?? null,
      nowSec,
      channelId
    )
    .run();
  invalidateChannelsCache();
}

export async function deleteForceChannelByRef(
  db: D1Database,
  ref: string
): Promise<number> {
  const cleaned = ref.trim();
  const withoutAt = cleaned.startsWith('@') ? cleaned.slice(1) : cleaned;
  const res = await db
    .prepare(
      `DELETE FROM force_channels
       WHERE LOWER(channel_id) = LOWER(?)
          OR LOWER(COALESCE(chat_id, '')) = LOWER(?)
          OR LOWER(COALESCE(username, '')) = LOWER(?)
          OR LOWER(COALESCE(invite_link, '')) = LOWER(?)`
    )
    .bind(cleaned, cleaned, withoutAt, cleaned)
    .run();
  invalidateChannelsCache();
  return Number(res.meta?.changes ?? 0);
}

export async function recordChannelJoinEvent(
  db: D1Database,
  channelKeys: Array<string | null | undefined>,
  userId: number,
  status: 'joined' | 'approved' | 'pending' | 'left' | 'kicked',
  source: 'chat_member' | 'chat_join_request' | 'getChatMember'
): Promise<void> {
  const uid = normalizeUserId(userId);
  if (!uid) return;
  const uniqKeys = Array.from(
    new Set(
      channelKeys
        .map((k) => String(k || '').trim().toLowerCase())
        .filter(Boolean)
    )
  );
  for (const key of uniqKeys) {
    await db
      .prepare(
        `INSERT INTO channel_join_records (channel_key, user_id, status, source, updated_at)
         VALUES (?, ?, ?, ?, unixepoch())
         ON CONFLICT(channel_key, user_id) DO UPDATE SET
           status = excluded.status,
           source = excluded.source,
           updated_at = unixepoch()
         WHERE channel_join_records.status != excluded.status
            OR channel_join_records.updated_at < unixepoch() - 45`
      )
      .bind(key, uid, status, source)
      .run();
  }
}

export async function hasRecordedChannelJoin(
  db: D1Database,
  channelKeys: Array<string | null | undefined>,
  userId: number,
  maxAgeSeconds?: number
): Promise<{ matched: boolean; status?: string; source?: string; updatedAt?: number }> {
  const uid = normalizeUserId(userId);
  if (!uid) return { matched: false };
  const uniqKeys = Array.from(
    new Set(
      channelKeys
        .map((k) => String(k || '').trim().toLowerCase())
        .filter(Boolean)
    )
  );
  if (uniqKeys.length === 0) return { matched: false };

  const placeholders = uniqKeys.map(() => '?').join(', ');
  const ageClause =
    maxAgeSeconds && maxAgeSeconds > 0
      ? ` AND updated_at >= unixepoch() - ${Math.trunc(maxAgeSeconds)}`
      : '';
  const row = await db
    .prepare(
      `SELECT status, source, updated_at
       FROM channel_join_records
       WHERE user_id = ?
         AND channel_key IN (${placeholders})${ageClause}
       ORDER BY updated_at DESC
       LIMIT 1`
    )
    .bind(uid, ...uniqKeys)
    .first<{ status: string; source: string; updated_at: number }>();

  if (!row) return { matched: false };
  const ok = row.status === 'joined' || row.status === 'approved';
  return {
    matched: ok,
    status: row.status,
    source: row.source,
    updatedAt: Number(row.updated_at || 0),
  };
}

/**
 * Idempotent Verification Reward Engine (Christmas Seasonal Edition):
 * - Credits optional `signup_bonus` (if > 0) to the newly verified user.
 * - Awards `refer_shakes` (+1 Tree Shake by default, NOT instant cash!) to the
 *   referrer's `shakes_balance` so they open the Mini App & shake the tree to win cash.
 * - Runs atomically ONLY after BOTH `channel_verified === 1` AND `device_verified === 1`.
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
  referShakesCreditedNow: boolean;
  referShakesAmount: number;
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
      referShakesCreditedNow: false,
      referShakesAmount: 0,
      referrerId: null,
    };
  }

  if (user.channel_verified !== 1 || user.device_verified !== 1) {
    return {
      signupCreditedNow: false,
      signupAmount: 0,
      referCreditedNow: false,
      referAmount: 0,
      referShakesCreditedNow: false,
      referShakesAmount: 0,
      referrerId: user.referred_by,
    };
  }

  let signupCreditedNow = false;
  if (settings.signup_bonus > 0) {
    const res = await db
      .prepare(
        `UPDATE users
         SET balance = COALESCE(balance, 0) + ?,
             total_earned = COALESCE(total_earned, 0) + ?,
             signup_credited = 1,
             updated_at = unixepoch()
         WHERE user_id = ?
           AND COALESCE(is_banned, 0) = 0
           AND COALESCE(channel_verified, 0) = 1
           AND COALESCE(device_verified, 0) = 1
           AND COALESCE(signup_credited, 0) = 0`
      )
      .bind(settings.signup_bonus, settings.signup_bonus, userId)
      .run();
    signupCreditedNow = (res.meta?.changes ?? 0) === 1;
  } else {
    await db
      .prepare(
        `UPDATE users SET signup_credited = 1, updated_at = unixepoch()
         WHERE user_id = ?
           AND COALESCE(channel_verified, 0) = 1
           AND COALESCE(device_verified, 0) = 1
           AND COALESCE(signup_credited, 0) = 0`
      )
      .bind(userId)
      .run();
  }

  let referShakesCreditedNow = false;
  const referShakesQty = Math.max(0, Math.trunc(settings.refer_shakes));
  if (user.referred_by && user.referred_by !== userId && referShakesQty > 0 && user.refer_credited !== 1) {
    // Verify referrer exists & is unbanned BEFORE locking refer_credited = 1
    const refRow = await db
      .prepare('SELECT user_id FROM users WHERE user_id = ? AND COALESCE(is_banned, 0) = 0')
      .bind(user.referred_by)
      .first<{ user_id: number }>();

    if (refRow?.user_id) {
      const lockRefer = await db
        .prepare(
          `UPDATE users
           SET refer_credited = 1, updated_at = unixepoch()
           WHERE user_id = ?
             AND COALESCE(is_banned, 0) = 0
             AND COALESCE(channel_verified, 0) = 1
             AND COALESCE(device_verified, 0) = 1
             AND COALESCE(refer_credited, 0) = 0
             AND referred_by = ?`
        )
        .bind(userId, refRow.user_id)
        .run();

      if ((lockRefer.meta?.changes ?? 0) === 1) {
        const creditRef = await db
          .prepare(
            `UPDATE users
             SET shakes_balance = COALESCE(shakes_balance, 0) + ?,
                 referral_count = MAX(
                   COALESCE(referral_count, 0) + 1,
                   (SELECT COUNT(*) FROM users r
                    WHERE r.referred_by = users.user_id
                      AND r.user_id != users.user_id
                      AND COALESCE(r.is_banned, 0) = 0)
                 ),
                 updated_at = unixepoch()
             WHERE user_id = ? AND COALESCE(is_banned, 0) = 0`
          )
          .bind(referShakesQty, refRow.user_id)
          .run();
        referShakesCreditedNow = (creditRef.meta?.changes ?? 0) === 1;
      }
    }
  }

  return {
    signupCreditedNow,
    signupAmount: signupCreditedNow ? settings.signup_bonus : 0,
    referCreditedNow: referShakesCreditedNow,
    referAmount: 0,
    referShakesCreditedNow,
    referShakesAmount: referShakesCreditedNow ? referShakesQty : 0,
    referrerId: user.referred_by,
  };
}

function detectEmulatorSignals(signals?: Record<string, unknown>): string[] {
  if (!signals || typeof signals !== 'object') return [];
  const reasons: string[] = [];
  const ua = String(signals.userAgent || '').toLowerCase();
  const nestedWebgl = signals.webgl as Record<string, unknown> | undefined;
  const webglRenderer = String(
    signals.webglRenderer || nestedWebgl?.renderer || ''
  ).toLowerCase();
  const webglVendor = String(
    signals.webglVendor || nestedWebgl?.vendor || ''
  ).toLowerCase();

  if (signals.webdriver === true) reasons.push('webdriver_detected');
  if (/headlesschrome|phantomjs|puppeteer|selenium|playwright/.test(ua)) {
    reasons.push('headless_ua');
  }
  if (/bluestacks|noxplayer|ldplayer|memu|genymotion|andy|android sdk built for x86/.test(ua)) {
    reasons.push('emulator_ua');
  }
  if (/swiftshader|llvmpipe|mesa offscreen|virtualbox|vmware|android emulator/.test(`${webglRenderer} ${webglVendor}`)) {
    reasons.push('virtual_gpu');
  }
  const cores = Number(signals.hardwareConcurrency || 0);
  if (cores > 0 && cores === 1 && Number(signals.deviceMemory || 0) <= 1 && !/iphone|ipad/.test(ua)) {
    reasons.push('low_spec_emulator_profile');
  }
  return reasons;
}

/**
 * Atomic D1 Device Shield Sync:
 * - Normalizes `user_id` to a safe positive integer.
 * - Auto-initializes missing user rows so launching the Mini App before /start never fails.
 * - Exempts OWNER_ID (8838351233) from ALL clone/multi-account/emulator self-flagging & blocking.
 * - Executes `devices` upsert AND `users` update in a single atomic `db.batch(...)`.
 * - Returns exact D1 `changes` counts and `verified` flag for immediate Mini App confirmation.
 */
export async function upsertDeviceAndVerifyUser(
  db: D1Database,
  params: {
    userId: number;
    ownerId?: number;
    deviceHash: string;
    signalsJson: string;
    signals?: Record<string, unknown>;
    strictMode?: boolean;
  }
): Promise<{
  ok: boolean;
  verified: boolean;
  status: 'verified' | 'flagged_clone' | 'banned_device';
  reason?: string;
  emulatorReasons: string[];
  tokenMatchedClone: boolean;
  ownerExempt: boolean;
  accountCount: number;
  isCluster: boolean;
  isBannedDevice: boolean;
  deviceVerifiedSet: boolean;
  deviceChanges: number;
  userChanges: number;
  changes: number;
}> {
  await ensureSchema(db);
  const userId = normalizeUserId(params.userId);
  const ownerId = normalizeUserId(params.ownerId) ?? LOCKED_OWNER_ID;
  if (!userId) {
    return {
      ok: false,
      verified: false,
      status: 'banned_device',
      reason: 'invalid_user_id',
      emulatorReasons: [],
      tokenMatchedClone: false,
      ownerExempt: false,
      accountCount: 0,
      isCluster: false,
      isBannedDevice: false,
      deviceVerifiedSet: false,
      deviceChanges: 0,
      userChanges: 0,
      changes: 0,
    };
  }

  const isOwner = userId === ownerId;
  const strictMode = params.strictMode !== false;

  // Ensure user row exists atomically so Mini App opened before /start always succeeds
  let user = await getUser(db, userId);
  if (!user) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO users (
           user_id, balance, total_earned, total_withdrawn, referral_count,
           channel_verified, device_verified, device_verified_at,
           signup_credited, refer_credited, is_banned,
           created_at, last_seen_at, updated_at
         ) VALUES (?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, unixepoch(), unixepoch(), unixepoch())`
      )
      .bind(userId)
      .run();
    user = await getUser(db, userId);
  }

  if (!user) {
    return {
      ok: false,
      verified: false,
      status: 'banned_device',
      reason: 'user_init_failed',
      emulatorReasons: [],
      tokenMatchedClone: false,
      ownerExempt: isOwner,
      accountCount: 0,
      isCluster: false,
      isBannedDevice: false,
      deviceVerifiedSet: false,
      deviceChanges: 0,
      userChanges: 0,
      changes: 0,
    };
  }

  if (!isOwner && user.is_banned === 1) {
    return {
      ok: false,
      verified: false,
      status: 'banned_device',
      reason: 'Account is suspended.',
      emulatorReasons: [],
      tokenMatchedClone: false,
      ownerExempt: false,
      accountCount: 0,
      isCluster: false,
      isBannedDevice: false,
      deviceVerifiedSet: false,
      deviceChanges: 0,
      userChanges: 0,
      changes: 0,
    };
  }

  const emulatorReasons = isOwner ? [] : detectEmulatorSignals(params.signals);
  const persistenceToken = String(params.signals?.persistenceToken || '').trim();

  // Check exact device_hash match
  let existingDevice = await db
    .prepare('SELECT * FROM devices WHERE device_hash = ?')
    .bind(params.deviceHash)
    .first<DeviceRow>();

  // Cross-check persistenceToken inside signals_json (ignore OWNER_ID so owner accounts never self-flag)
  let tokenMatchedClone = false;
  if (!isOwner && persistenceToken.length >= 16) {
    const tokenRows = await db
      .prepare(
        `SELECT * FROM devices
         WHERE signals_json LIKE ?
         ORDER BY COALESCE(last_seen_at, 0) DESC
         LIMIT 5`
      )
      .bind(`%${persistenceToken.replace(/[%_]/g, '')}%`)
      .all<DeviceRow>();

    for (const row of tokenRows.results || []) {
      const rowMeta = parseDeviceMeta(row.meta_json, row.first_user_id);
      const otherNonOwnerUid = rowMeta.linked_uids.some(
        (id) => id !== userId && id !== ownerId
      );
      if (otherNonOwnerUid) {
        tokenMatchedClone = true;
        if (!existingDevice) existingDevice = row;
        if (rowMeta.is_banned) {
          return {
            ok: false,
            verified: false,
            status: 'banned_device',
            reason: 'This device has been permanently blocked for multi-account abuse.',
            emulatorReasons,
            tokenMatchedClone: true,
            ownerExempt: false,
            accountCount: rowMeta.linked_uids.length,
            isCluster: true,
            isBannedDevice: true,
            deviceVerifiedSet: false,
            deviceChanges: 0,
            userChanges: 0,
            changes: 0,
          };
        }
        break;
      }
    }
  }

  const existingMeta = existingDevice
    ? parseDeviceMeta(existingDevice.meta_json, existingDevice.first_user_id)
    : { linked_uids: [] as number[], is_banned: false };

  // Non-owner banned device gate (OWNER_ID is always exempt)
  if (!isOwner && existingDevice && existingMeta.is_banned) {
    return {
      ok: false,
      verified: false,
      status: 'banned_device',
      reason: 'This device has been permanently blocked for multi-account abuse.',
      emulatorReasons,
      tokenMatchedClone,
      ownerExempt: false,
      accountCount: existingMeta.linked_uids.length,
      isCluster: existingMeta.linked_uids.length > 1,
      isBannedDevice: true,
      deviceVerifiedSet: false,
      deviceChanges: 0,
      userChanges: 0,
      changes: 0,
    };
  }

  const linkedUids = [...existingMeta.linked_uids];
  if (!linkedUids.includes(userId)) {
    linkedUids.push(userId);
  }

  // Compute non-owner collision count so OWNER_ID sharing a device never flags anyone
  const nonOwnerUids = linkedUids.filter((id) => id !== ownerId);
  const ownerOwnsDevice =
    linkedUids.includes(ownerId) || existingDevice?.first_user_id === ownerId;
  const accountCount = linkedUids.length;
  const isCluster = !isOwner && (nonOwnerUids.length > 1 || tokenMatchedClone);
  const isFlaggedClone = !isOwner && (isCluster || emulatorReasons.length > 0);
  const isFlaggedVal =
    isOwner || (ownerOwnsDevice && nonOwnerUids.length <= 1)
      ? 0
      : isFlaggedClone
        ? 1
        : existingDevice?.is_flagged
          ? 1
          : 0;
  const isBannedVal = isOwner ? false : Boolean(existingMeta.is_banned);
  const nextMetaJson = JSON.stringify({
    linked_uids: linkedUids,
    is_banned: isBannedVal,
    owner_exempt: isOwner || ownerOwnsDevice,
    ...(emulatorReasons.length > 0 ? { emulator_reasons: emulatorReasons } : {}),
  });
  const nowIso = new Date().toISOString();

  const deviceStmt =
    existingDevice && existingDevice.device_hash === params.deviceHash
      ? db
          .prepare(
            `UPDATE devices
             SET first_user_id = COALESCE(first_user_id, ?),
                 account_count = ?,
                 is_flagged = ?,
                 last_seen = ?,
                 meta_json = ?,
                 last_seen_at = unixepoch(),
                 signals_json = ?
             WHERE device_hash = ?`
          )
          .bind(
            isOwner ? ownerId : userId,
            accountCount,
            isFlaggedVal,
            nowIso,
            nextMetaJson,
            params.signalsJson,
            params.deviceHash
          )
      : db
          .prepare(
            `INSERT INTO devices (
               device_hash, first_user_id, account_count, is_flagged,
               last_seen, meta_json, last_seen_at, signals_json
             ) VALUES (?, ?, ?, ?, ?, ?, unixepoch(), ?)
             ON CONFLICT(device_hash) DO UPDATE SET
               first_user_id = COALESCE(devices.first_user_id, excluded.first_user_id),
               account_count = excluded.account_count,
               is_flagged = CASE WHEN ? = 1 THEN 0 ELSE MAX(COALESCE(devices.is_flagged, 0), excluded.is_flagged) END,
               last_seen = excluded.last_seen,
               meta_json = excluded.meta_json,
               last_seen_at = unixepoch(),
               signals_json = excluded.signals_json`
          )
          .bind(
            params.deviceHash,
            isOwner ? ownerId : existingDevice?.first_user_id ?? userId,
            accountCount,
            isFlaggedVal,
            nowIso,
            nextMetaJson,
            params.signalsJson,
            isOwner ? 1 : 0
          );

  const isOriginalOwner =
    !existingDevice || existingDevice.first_user_id === userId || nonOwnerUids[0] === userId;
  const shouldSetDeviceVerified =
    isOwner ||
    !isFlaggedClone ||
    (!strictMode && !isCluster) ||
    (isOriginalOwner && emulatorReasons.length === 0);

  const ensureUserStmt = db
    .prepare(
      `INSERT OR IGNORE INTO users (
         user_id, balance, total_earned, total_withdrawn, referral_count,
         channel_verified, device_verified, device_verified_at,
         signup_credited, refer_credited, is_banned,
         created_at, last_seen_at, updated_at
       ) VALUES (?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, unixepoch(), unixepoch(), unixepoch())`
    )
    .bind(userId);

  const userStmt = shouldSetDeviceVerified
    ? db
        .prepare(
          `UPDATE users
           SET device_verified = 1,
               device_verified_at = unixepoch(),
               device_hash = ?1,
               updated_at = unixepoch(),
               last_seen_at = unixepoch()
           WHERE user_id = ?2`
        )
        .bind(params.deviceHash, userId)
    : db
        .prepare(
          `UPDATE users
           SET device_verified = 0,
               device_verified_at = 0,
               device_hash = ?1,
               updated_at = unixepoch(),
               last_seen_at = unixepoch()
           WHERE user_id = ?2`
        )
        .bind(params.deviceHash, userId);

  // Atomic batch write: user row ensured, `devices` upserted, and `users` updated together
  const batchRes = await db.batch([ensureUserStmt, deviceStmt, userStmt]);
  const deviceChanges = Number(batchRes[1]?.meta?.changes ?? 0);
  const userChanges = Number(batchRes[2]?.meta?.changes ?? 0);
  const totalChanges = deviceChanges + userChanges;

  console.log('verify_device_db_batch', {
    uid: userId,
    hashPrefix: params.deviceHash.slice(0, 12),
    shouldSetDeviceVerified,
    ownerExempt: isOwner,
    deviceChanges,
    userChanges,
  });

  if (shouldSetDeviceVerified && userChanges === 0) {
    console.warn('[verify-device] db_update_zero_rows', {
      userId,
      deviceHashPrefix: params.deviceHash.slice(0, 12),
      deviceChanges,
      userChanges,
    });
  }

  if (isFlaggedClone && !shouldSetDeviceVerified) {
    return {
      ok: false,
      verified: false,
      status: 'flagged_clone',
      reason:
        emulatorReasons.length > 0
          ? `Suspicious emulator/headless environment detected (${emulatorReasons[0]}). Verification blocked by Device Shield.`
          : `Duplicate device detected (${nonOwnerUids.length} accounts linked). Multi-account abuse is strictly blocked.`,
      emulatorReasons,
      tokenMatchedClone,
      ownerExempt: false,
      accountCount,
      isCluster,
      isBannedDevice: false,
      deviceVerifiedSet: false,
      deviceChanges,
      userChanges,
      changes: totalChanges,
    };
  }

  return {
    ok: true,
    verified: shouldSetDeviceVerified,
    status: isFlaggedClone ? 'flagged_clone' : 'verified',
    emulatorReasons,
    tokenMatchedClone,
    ownerExempt: isOwner,
    accountCount,
    isCluster,
    isBannedDevice: false,
    deviceVerifiedSet: shouldSetDeviceVerified,
    deviceChanges,
    userChanges,
    changes: totalChanges,
  };
}

export async function createWithdrawalRequest(
  db: D1Database,
  userId: number,
  amount: number,
  upiId: string
): Promise<{ ok: boolean; withdrawalId?: number; error?: string }> {
  await ensureSchema(db);
  const deduct = await db
    .prepare(
      `UPDATE users
       SET balance = COALESCE(balance, 0) - ?,
           updated_at = unixepoch()
       WHERE user_id = ?
         AND COALESCE(is_banned, 0) = 0
         AND COALESCE(balance, 0) >= ?`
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
  await ensureSchema(db);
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
       SET total_withdrawn = COALESCE(total_withdrawn, 0) + ?, updated_at = unixepoch()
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
  await ensureSchema(db);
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
       SET balance = COALESCE(balance, 0) + ?, updated_at = unixepoch()
       WHERE user_id = ?`
    )
    .bind(row.amount, row.user_id)
    .run();

  return { ok: true, row: { ...row, status: 'rejected', processed_by: adminId } };
}

export async function getActiveGiftCodesSafe(
  db: D1Database,
  limit = 10
): Promise<GiftCodeRow[]> {
  await ensureSchema(db);
  const rows = await db
    .prepare(
      `SELECT * FROM gift_codes
       WHERE COALESCE(is_active, 1) = 1
       ORDER BY COALESCE(NULLIF(created_at, 0), 0) DESC
       LIMIT ?`
    )
    .bind(limit)
    .all<Record<string, unknown>>();
  return (rows.results || []).map(normalizeGiftCodeRow);
}

export async function redeemGiftCode(
  db: D1Database,
  userId: number,
  rawCode: string
): Promise<{ ok: boolean; amount?: number; balance?: number; error?: string }> {
  await ensureSchema(db);
  const code = rawCode.trim().toUpperCase().replace(/[^A-Z0-9_\-]/g, '');
  if (!code) return { ok: false, error: 'Please enter a valid gift code.' };

  const rawGift = await db
    .prepare('SELECT * FROM gift_codes WHERE code = ? AND COALESCE(is_active, 1) = 1')
    .bind(code)
    .first<Record<string, unknown>>();

  if (!rawGift) return { ok: false, error: 'Gift code invalid or disabled.' };
  const gift = normalizeGiftCodeRow(rawGift);
  const nowSec = Math.floor(Date.now() / 1000);

  if (gift.expires_at > 0 && nowSec >= gift.expires_at) {
    return { ok: false, error: 'This gift code has expired.' };
  }

  if (gift.used_count >= gift.max_uses) {
    return { ok: false, error: 'This gift code has reached its claim limit.' };
  }

  // Check both gift_code_claims and legacy gift_claims to prevent duplicate redemptions
  const alreadyNew = await db
    .prepare('SELECT id FROM gift_code_claims WHERE code = ? AND user_id = ?')
    .bind(code, userId)
    .first<{ id: number }>();
  if (alreadyNew) return { ok: false, error: 'You already redeemed this gift code.' };

  const alreadyLegacy = await db
    .prepare('SELECT id FROM gift_claims WHERE code = ? AND user_id = ?')
    .bind(code, userId)
    .first<{ id: number }>()
    .catch(() => null);
  if (alreadyLegacy) return { ok: false, error: 'You already redeemed this gift code.' };

  // 1. Atomic claim lock FIRST (UNIQUE(code, user_id) prevents concurrent double-claims)
  const lockClaim = await db
    .prepare(
      `INSERT OR IGNORE INTO gift_code_claims (code, user_id, amount, claimed_at)
       VALUES (?, ?, ?, unixepoch())`
    )
    .bind(code, userId, gift.amount)
    .run();

  if ((lockClaim.meta?.changes ?? 0) !== 1) {
    return { ok: false, error: 'You already redeemed this gift code.' };
  }

  // 2. Conditional usage bump (guards against max_uses / expiry race conditions)
  const bumpUse = await db
    .prepare(
      `UPDATE gift_codes
       SET used_count = COALESCE(used_count, 0) + 1
       WHERE code = ?
         AND COALESCE(is_active, 1) = 1
         AND COALESCE(used_count, 0) < COALESCE(NULLIF(max_uses, 0), 1)
         AND (COALESCE(expires_at, 0) = 0 OR expires_at > unixepoch())`
    )
    .bind(code)
    .run();

  if ((bumpUse.meta?.changes ?? 0) !== 1) {
    await db
      .prepare('DELETE FROM gift_code_claims WHERE code = ? AND user_id = ?')
      .bind(code, userId)
      .run();
    return { ok: false, error: 'Gift code just expired or ran out of claims.' };
  }

  // 3. Instant atomic wallet credit
  await db
    .prepare(
      `UPDATE users
       SET balance = COALESCE(balance, 0) + ?,
           total_earned = COALESCE(total_earned, 0) + ?,
           updated_at = unixepoch()
       WHERE user_id = ?`
    )
    .bind(gift.amount, gift.amount, userId)
    .run();

  const updatedUser = await getUser(db, userId);
  return {
    ok: true,
    amount: gift.amount,
    balance: updatedUser?.balance ?? gift.amount,
  };
}

export async function getActiveBroadcastJob(
  db: D1Database
): Promise<BroadcastJobRow | null> {
  await ensureSchema(db);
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
  await ensureSchema(db);
  return db
    .prepare('SELECT * FROM broadcast_jobs ORDER BY id DESC LIMIT 1')
    .first<BroadcastJobRow>();
}

/**
 * Cryptographically fair random reward strictly clamped between [min, max] (2 decimal places).
 */
export function rollFairShakeReward(minReward: number, maxReward: number): number {
  const safeMin = Math.max(0.5, Number.isFinite(minReward) ? minReward : 3);
  const safeMax = Math.max(safeMin, Number.isFinite(maxReward) ? maxReward : safeMin);
  if (safeMax <= safeMin) {
    return Math.round(safeMin * 100) / 100;
  }
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  const unit = buf[0] / 0xffffffff;
  const raw = safeMin + unit * (safeMax - safeMin);
  const rounded = Math.round(raw * 100) / 100;
  return Math.min(safeMax, Math.max(safeMin, rounded));
}

/**
 * Atomically claims daily bonus shakes (24h cooldown via `last_daily_shake_at`).
 * Strictly respects `daily_bonus_shakes` (clamped 1..3).
 */
export async function claimDailyBonusShakes(
  db: D1Database,
  env: Env,
  userId: number
): Promise<{
  ok: boolean;
  addedShakes?: number;
  shakesBalance?: number;
  cooldownSeconds?: number;
  error?: string;
}> {
  await ensureSchema(db);
  const settings = await getSettings(db, env);
  const user = await getUser(db, userId);
  if (!user || user.is_banned === 1) {
    return { ok: false, error: 'Account unavailable.' };
  }

  const now = Math.floor(Date.now() / 1000);
  const cooldown = 86400;
  const lastClaim = Number(user.last_daily_shake_at || 0);
  if (lastClaim > 0 && now - lastClaim < cooldown) {
    return {
      ok: false,
      cooldownSeconds: cooldown - (now - lastClaim),
      error: 'Daily gift shakes already claimed. Come back after cooldown.',
    };
  }

  const qty = Math.min(3, Math.max(1, Math.trunc(settings.daily_bonus_shakes || 1)));
  const threshold = now - cooldown;

  const updateRes = await db
    .prepare(
      `UPDATE users
       SET shakes_balance = COALESCE(shakes_balance, 0) + ?,
           last_daily_shake_at = ?,
           updated_at = unixepoch()
       WHERE user_id = ?
         AND COALESCE(is_banned, 0) = 0
         AND COALESCE(last_daily_shake_at, 0) <= ?`
    )
    .bind(qty, now, userId, threshold)
    .run();

  if ((updateRes.meta?.changes ?? 0) !== 1) {
    return { ok: false, error: 'Daily bonus already claimed.' };
  }

  const updated = await getUser(db, userId);
  return {
    ok: true,
    addedShakes: qty,
    shakesBalance: updated?.shakes_balance ?? user.shakes_balance + qty,
    cooldownSeconds: cooldown,
  };
}

/**
 * Race-free atomic Christmas Tree shake:
 * 1. Conditionally decrements `shakes_balance` FIRST (`WHERE shakes_balance >= 1`).
 * 2. Rolls fair reward strictly inside `[min_shake_reward, max_shake_reward]`.
 * 3. Atomically credits `users.balance` & inserts into `shake_logs` via `db.batch(...)`.
 */
export async function shakeChristmasTree(
  db: D1Database,
  env: Env,
  userId: number,
  source = 'tree_shake'
): Promise<{
  ok: boolean;
  rewardAmount?: number;
  logId?: number;
  shakesBalance?: number;
  totalShakesUsed?: number;
  balance?: number;
  totalEarned?: number;
  minReward?: number;
  maxReward?: number;
  error?: string;
}> {
  await ensureSchema(db);
  const settings = await getSettings(db, env);
  const minReward = Math.max(0.5, settings.min_shake_reward);
  const maxReward = Math.max(minReward, settings.max_shake_reward);

  const decRes = await db
    .prepare(
      `UPDATE users
       SET shakes_balance = COALESCE(shakes_balance, 0) - 1,
           total_shakes_used = COALESCE(total_shakes_used, 0) + 1,
           updated_at = unixepoch()
       WHERE user_id = ?
         AND COALESCE(is_banned, 0) = 0
         AND COALESCE(shakes_balance, 0) >= 1`
    )
    .bind(userId)
    .run();

  if ((decRes.meta?.changes ?? 0) !== 1) {
    return { ok: false, error: 'No shakes remaining! Claim your daily bonus or invite a friend for +1 Shake.' };
  }

  const rewardAmount = rollFairShakeReward(minReward, maxReward);

  try {
    const batchRes = await db.batch([
      db
        .prepare(
          `UPDATE users
           SET balance = COALESCE(balance, 0) + ?,
               total_earned = COALESCE(total_earned, 0) + ?,
               updated_at = unixepoch()
           WHERE user_id = ?`
        )
        .bind(rewardAmount, rewardAmount, userId),
      db
        .prepare(
          `INSERT INTO shake_logs (user_id, reward_amount, source, created_at)
           VALUES (?, ?, ?, unixepoch())`
        )
        .bind(userId, rewardAmount, source),
    ]);

    const logId = Number(batchRes[1]?.meta?.last_row_id ?? 0);
    const updated = await getUser(db, userId);

    return {
      ok: true,
      rewardAmount,
      logId,
      shakesBalance: updated?.shakes_balance ?? 0,
      totalShakesUsed: updated?.total_shakes_used ?? 0,
      balance: updated?.balance ?? 0,
      totalEarned: updated?.total_earned ?? 0,
      minReward,
      maxReward,
    };
  } catch (err) {
    // Refund the shake if batch write fails unexpectedly
    await db
      .prepare(
        `UPDATE users
         SET shakes_balance = COALESCE(shakes_balance, 0) + 1,
             total_shakes_used = MAX(0, COALESCE(total_shakes_used, 0) - 1),
             updated_at = unixepoch()
         WHERE user_id = ?`
      )
      .bind(userId)
      .run();
    throw err;
  }
}

export async function getRecentShakeLogs(
  db: D1Database,
  userId: number,
  limit = 15
): Promise<ShakeLogRow[]> {
  await ensureSchema(db);
  const rows = await db
    .prepare(
      `SELECT id, user_id, reward_amount, source, created_at
       FROM shake_logs
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT ?`
    )
    .bind(userId, limit)
    .all<ShakeLogRow>();
  return rows.results || [];
}

export async function getRecentWithdrawals(
  db: D1Database,
  userId: number,
  limit = 15
): Promise<WithdrawalRow[]> {
  await ensureSchema(db);
  const rows = await db
    .prepare(
      `SELECT * FROM withdrawals
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT ?`
    )
    .bind(userId, limit)
    .all<WithdrawalRow>();
  return rows.results || [];
}

/**
 * Returns the exact reward slab for a 1-indexed leaderboard rank:
 * 1st = ₹100, 2nd = ₹70, 3rd = ₹50, 4th–10th = ₹20 each (configurable via settings).
 */
export function getLeaderboardPrizeForRank(rank: number, settings: BotSettings): number {
  if (rank === 1) return settings.lb_prize_1;
  if (rank === 2) return settings.lb_prize_2;
  if (rank === 3) return settings.lb_prize_3;
  if (rank >= 4 && rank <= 10) return settings.lb_prize_4_10;
  return 0;
}

/**
 * Returns a user's live referral count directly from `users WHERE referred_by = ?`
 * (taking MAX with synced `referral_count` so no legacy count is ever lost).
 */
export async function getLiveReferralCount(
  db: D1Database,
  userId: number,
  storedCount = 0
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM users
       WHERE referred_by = ?
         AND user_id != ?
         AND COALESCE(is_banned, 0) = 0`
    )
    .bind(userId, userId)
    .first<{ cnt: number }>();
  return Math.max(Number(storedCount || 0), Number(row?.cnt || 0));
}

/**
 * Fetches live Top N inviters (default 10, excluding OWNER_ID and banned accounts)
 * computed live from `users WHERE referred_by = ?` (taking MAX with `referral_count`)
 * so existing linked referrals show up immediately without losing any count.
 */
export async function getTopReferrers(
  db: D1Database,
  env: Env,
  limit = 10
): Promise<LeaderboardEntry[]> {
  await ensureSchema(db);
  const ownerId = getOwnerId(env);
  const settings = await getSettings(db, env);

  const rows = await db
    .prepare(
      `SELECT u.user_id,
              u.first_name,
              u.username,
              MAX(COALESCE(u.referral_count, 0), COALESCE(r.linked_cnt, 0)) AS referral_count
       FROM users u
       LEFT JOIN (
         SELECT referred_by, COUNT(*) AS linked_cnt
         FROM users
         WHERE referred_by IS NOT NULL
           AND referred_by != user_id
           AND COALESCE(is_banned, 0) = 0
         GROUP BY referred_by
       ) r ON r.referred_by = u.user_id
       WHERE COALESCE(u.is_banned, 0) = 0
         AND u.user_id != ?
         AND MAX(COALESCE(u.referral_count, 0), COALESCE(r.linked_cnt, 0)) > 0
       ORDER BY referral_count DESC, u.updated_at ASC
       LIMIT ?`
    )
    .bind(ownerId, limit)
    .all<{
      user_id: number;
      first_name: string | null;
      username: string | null;
      referral_count: number;
    }>();

  return (rows.results || []).map((r, idx) => {
    const rank = idx + 1;
    return {
      rank,
      user_id: Number(r.user_id),
      first_name: (r.first_name || 'Holiday Player').trim(),
      username: r.username || null,
      referral_count: Number(r.referral_count || 0),
      prize: getLeaderboardPrizeForRank(rank, settings),
    };
  });
}

/**
 * Atomically pays out the configured Top 10 Leaderboard prizes (1st ₹100, 2nd ₹70,
 * 3rd ₹50, 4th–10th ₹20 each) to `users.balance` and prevents double-payout
 * for the same `leaderboard_end_at` round via `lb_last_paid_epoch`.
 */
export async function payoutLeaderboardPrizes(
  db: D1Database,
  env: Env
): Promise<{
  ok: boolean;
  error?: string;
  paidRoundEpoch?: number;
  winners?: LeaderboardEntry[];
}> {
  await ensureSchema(db);
  const settings = await getSettings(db, env);
  const roundKey = settings.leaderboard_end_at > 0
    ? settings.leaderboard_end_at
    : Math.floor(Date.now() / 1000);

  if (settings.leaderboard_end_at > 0 && settings.lb_last_paid_epoch === settings.leaderboard_end_at) {
    return {
      ok: false,
      error: 'Prizes for this leaderboard round have already been paid out! Set a new timer first.',
    };
  }

  const winners = (await getTopReferrers(db, env, 10)).filter((w) => w.prize > 0);
  if (winners.length === 0) {
    return {
      ok: false,
      error: 'No eligible inviters found with referrals > 0.',
    };
  }

  const stmts: D1PreparedStatement[] = winners.map((w) =>
    db
      .prepare(
        `UPDATE users
         SET balance = COALESCE(balance, 0) + ?,
             total_earned = COALESCE(total_earned, 0) + ?,
             updated_at = unixepoch()
         WHERE user_id = ?`
      )
      .bind(w.prize, w.prize, w.user_id)
  );

  stmts.push(
    db
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES ('lb_last_paid_epoch', ?, unixepoch())
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()`
      )
      .bind(String(roundKey))
  );

  await db.batch(stmts);
  return { ok: true, paidRoundEpoch: roundKey, winners };
}

/**
 * Idempotent 30-hour channel-leave penalty:
 * If a referred user leaves a required force-join channel within 30 hours of joining,
 * deduct ₹1 (or configured `penalty_amount`) from the referrer's wallet ONCE per referral,
 * floored at ₹0 so the balance never goes negative, and log the event in `referral_penalties`.
 */
export async function applyChannelLeavePenalty(
  db: D1Database,
  env: Env,
  referredUserId: number,
  channelId: string
): Promise<{
  applied: boolean;
  reason?: string;
  penaltyAmount?: number;
  referrerId?: number;
  newBalance?: number;
  hoursSinceJoin?: number;
}> {
  await ensureSchema(db);
  const referred = await getUser(db, referredUserId);
  if (!referred) return { applied: false, reason: 'user_not_found' };
  if (!referred.referred_by || referred.referred_by === referredUserId) {
    return { applied: false, reason: 'no_referrer' };
  }
  if (referred.refer_credited !== 1) {
    return { applied: false, reason: 'referral_not_credited' };
  }

  const settings = await getSettings(db, env);
  const penaltyAmount = Math.max(0, Number(settings.penalty_amount || 1));
  const windowHours = Math.max(1, Number(settings.penalty_window_hours || 30));
  const windowSeconds = windowHours * 3600;
  if (penaltyAmount <= 0) return { applied: false, reason: 'penalty_disabled' };

  const nowSec = Math.floor(Date.now() / 1000);
  const joinedAt = Number(referred.joined_at || referred.created_at || nowSec);
  const elapsedSec = Math.max(0, nowSec - joinedAt);
  if (elapsedSec > windowSeconds) {
    return { applied: false, reason: 'outside_window' };
  }

  const ownerId = getOwnerId(env);
  if (referred.referred_by === ownerId) {
    // Keep owner permanently protected from automated deduction flags if desired;
    // still skip silently so owner test accounts aren't unexpectedly dinged.
    return { applied: false, reason: 'owner_exempt' };
  }

  // Idempotent lock: UNIQUE(referred_user_id) guarantees once-per-referral penalty
  const insertLock = await db
    .prepare(
      `INSERT OR IGNORE INTO referral_penalties (
         referred_user_id, referrer_user_id, penalty_amount, joined_at, left_at, channel_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, unixepoch())`
    )
    .bind(
      referredUserId,
      referred.referred_by,
      penaltyAmount,
      joinedAt,
      nowSec,
      channelId
    )
    .run();

  if ((insertLock.meta?.changes ?? 0) !== 1) {
    return { applied: false, reason: 'already_penalized' };
  }

  // Floor wallet at ₹0 so balance never goes negative
  await db
    .prepare(
      `UPDATE users
       SET balance = MAX(0, ROUND(COALESCE(balance, 0) - ?, 2)),
           updated_at = unixepoch()
       WHERE user_id = ?`
    )
    .bind(penaltyAmount, referred.referred_by)
    .run();

  const updatedReferrer = await getUser(db, referred.referred_by);
  return {
    applied: true,
    penaltyAmount,
    referrerId: referred.referred_by,
    newBalance: Number(updatedReferrer?.balance ?? 0),
    hoursSinceJoin: Math.round((elapsedSec / 3600) * 10) / 10,
  };
}

export async function getRecentReferralPenalties(
  db: D1Database,
  referrerUserId: number,
  limit = 15
): Promise<ReferralPenaltyRow[]> {
  await ensureSchema(db);
  const rows = await db
    .prepare(
      `SELECT id, referred_user_id, referrer_user_id, penalty_amount, joined_at, left_at, channel_id, created_at
       FROM referral_penalties
       WHERE referrer_user_id = ?
       ORDER BY id DESC
       LIMIT ?`
    )
    .bind(referrerUserId, limit)
    .all<ReferralPenaltyRow>();
  return rows.results || [];
}

/**
 * Generates a safe pre-reset backup summary JSON snapshot (row counts + total balance + top 10).
 */
export async function exportResetBackupSummary(
  db: D1Database,
  env: Env
): Promise<Record<string, unknown>> {
  await ensureSchema(db);
  const [usersAgg, wdAgg, shakeAgg, giftAgg, penAgg, top10] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(balance), 0) AS bal, COALESCE(SUM(referral_count), 0) AS refs FROM users').first<{ cnt: number; bal: number; refs: number }>(),
    db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS amt FROM withdrawals').first<{ cnt: number; amt: number }>(),
    db.prepare('SELECT COUNT(*) AS cnt FROM shake_logs').first<{ cnt: number }>(),
    db.prepare('SELECT COUNT(*) AS cnt FROM gift_codes').first<{ cnt: number }>(),
    db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(penalty_amount), 0) AS amt FROM referral_penalties').first<{ cnt: number; amt: number }>(),
    getTopReferrers(db, env, 10),
  ]);

  return {
    exported_at: new Date().toISOString(),
    users_count: Number(usersAgg?.cnt || 0),
    total_wallet_balance: Math.round(Number(usersAgg?.bal || 0) * 100) / 100,
    total_referrals: Number(usersAgg?.refs || 0),
    withdrawals_count: Number(wdAgg?.cnt || 0),
    withdrawals_total: Math.round(Number(wdAgg?.amt || 0) * 100) / 100,
    shake_logs_count: Number(shakeAgg?.cnt || 0),
    gift_codes_count: Number(giftAgg?.cnt || 0),
    penalties_count: Number(penAgg?.cnt || 0),
    penalties_total: Math.round(Number(penAgg?.amt || 0) * 100) / 100,
    top_10_snapshot: top10.map((t) => ({ rank: t.rank, user_id: t.user_id, referrals: t.referral_count })),
  };
}

/**
 * Complete Hard Reset — wipes ALL old Loot Factory data to 0 across D1 tables,
 * resets balances/referrals/shakes/joined_at, clears penalty/gift/shake/withdrawal logs,
 * keeps OWNER_ID verified & exempt, bumps season_epoch, and seeds Top 10 prize slabs.
 */
export async function hardResetAllSeasonData(
  db: D1Database,
  env: Env
): Promise<{ ok: boolean; newSeasonEpoch: number; leaderboardEndAt: number }> {
  await ensureSchema(db);
  const ownerId = getOwnerId(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const lbEnd = nowSec + 72 * 3600;

  await db.batch([
    db.prepare('DELETE FROM referral_penalties'),
    db.prepare('DELETE FROM shake_logs'),
    db.prepare('DELETE FROM withdrawals'),
    db.prepare('DELETE FROM gift_code_claims'),
    db.prepare('DELETE FROM gift_claims'),
    db.prepare('DELETE FROM gift_codes'),
    db.prepare('DELETE FROM broadcast_jobs'),
    db
      .prepare(
        `UPDATE users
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
             joined_at = ?,
             updated_at = ?
         WHERE user_id != ?`
      )
      .bind(nowSec, nowSec, ownerId),
    db
      .prepare(
        `UPDATE users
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
             device_verified_at = ?,
             is_banned = 0,
             updated_at = ?
         WHERE user_id = ?`
      )
      .bind(nowSec, nowSec, ownerId),
    db
      .prepare(
        `DELETE FROM devices
         WHERE COALESCE(first_user_id, 0) != ?
           AND COALESCE(meta_json, '') NOT LIKE ?`
      )
      .bind(ownerId, `%${ownerId}%`),
    db
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES
         ('season_epoch', ?, ?),
         ('require_reverify_epoch', ?, ?),
         ('leaderboard_end_at', ?, ?),
         ('lb_prize_1', '100', ?),
         ('lb_prize_2', '70', ?),
         ('lb_prize_3', '50', ?),
         ('lb_prize_4_10', '20', ?),
         ('lb_last_paid_epoch', '0', ?),
         ('penalty_amount', '1', ?),
         ('penalty_window_hours', '30', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .bind(
        String(nowSec), nowSec,
        String(nowSec), nowSec,
        String(lbEnd), nowSec,
        nowSec, nowSec, nowSec, nowSec, nowSec, nowSec, nowSec
      ),
  ]);

  invalidateSettingsCache();
  invalidateChannelsCache();
  return { ok: true, newSeasonEpoch: nowSec, leaderboardEndAt: lbEnd };
}
