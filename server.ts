import crypto from 'crypto';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { renderVerifyAppHtml } from './worker/src/verifyHtml.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OWNER_ID = 8838351233;

interface SimDevice {
  device_hash: string;
  first_uid: number;
  account_count: number;
  linked_uids: number[];
  is_flagged: boolean;
  is_banned: boolean;
  signals: Record<string, unknown>;
  last_seen_at: number;
}

interface SimShakeLog {
  id: number;
  user_id: number;
  reward_amount: number;
  source: string;
  created_at: number;
}

interface SimWithdrawal {
  id: number;
  user_id: number;
  amount: number;
  upi_id: string;
  status: string;
  created_at: number;
  processed_at: number | null;
}

interface SimUserRecord {
  device_hash: string | null;
  channel_verified: boolean;
  device_verified: boolean;
  device_verified_at: number;
  balance: number;
  total_earned: number;
  total_withdrawn: number;
  referral_count: number;
  upi_id: string | null;
  shakes_balance: number;
  total_shakes_used: number;
  last_daily_shake_at: number;
}

const simDevices = new Map<string, SimDevice>();
const simVerifiedUsers = new Map<number, SimUserRecord>();
const simShakeLogs: SimShakeLog[] = [];
const simWithdrawals: SimWithdrawal[] = [];
const simGiftCodes = new Map<string, { code: string; amount: number; max_uses: number; used_count: number; expires_at: number; is_active: boolean }>([
  ['SNOW50', { code: 'SNOW50', amount: 50, max_uses: 100, used_count: 0, expires_at: 0, is_active: true }],
]);
const simGiftCodeClaims = new Set<string>();
let nextShakeLogId = 1;
let nextWithdrawalId = 1;
const requireReverifyEpoch = 0;
const simSeasonEpoch = 1;
const simLeaderboardEndAt = Math.floor(Date.now() / 1000) + 72 * 3600;

function getOrCreateSimUser(uid: number): SimUserRecord {
  let user = simVerifiedUsers.get(uid);
  if (!user) {
    user = {
      device_hash: null,
      channel_verified: true,
      device_verified: uid === OWNER_ID,
      device_verified_at: uid === OWNER_ID ? Math.floor(Date.now() / 1000) : 0,
      balance: 0,
      total_earned: 0,
      total_withdrawn: 0,
      referral_count: 0,
      upi_id: null,
      shakes_balance: 1,
      total_shakes_used: 0,
      last_daily_shake_at: 0,
    };
    simVerifiedUsers.set(uid, user);
  }
  return user;
}

function normalizeUserId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(typeof value === 'string' ? value.trim() : value);
  if (!Number.isFinite(num)) return null;
  const intVal = Math.trunc(num);
  return Number.isSafeInteger(intVal) && intVal > 0 ? intVal : null;
}

function detectEmulatorSignals(signals: Record<string, unknown>): string[] {
  const reasons: string[] = [];
  if (signals.webdriver === true) reasons.push('webdriver_detected');
  const ua = String(signals.userAgent || '').toLowerCase();
  if (/headlesschrome|phantomjs|puppeteer|selenium|playwright|bluestacks|noxplayer|ldplayer|memu/.test(ua)) {
    reasons.push('emulator_ua');
  }
  const nestedWebgl = signals.webgl as Record<string, unknown> | undefined;
  const renderer = String(signals.webglRenderer || nestedWebgl?.renderer || '').toLowerCase();
  if (/swiftshader|llvmpipe|software rasterizer|bluestacks/.test(renderer)) {
    reasons.push('software_webgl');
  }
  return reasons;
}

function verifyTelegramInitDataNode(
  initData: string,
  botToken: string
): { valid: boolean; userId?: number; reason?: string } {
  try {
    const params = new URLSearchParams(initData);
    const hash = (params.get('hash') || '').trim().toLowerCase();
    if (!hash) return { valid: false, reason: 'missing_hash' };

    const entries: string[] = [];
    params.forEach((value, key) => {
      if (key !== 'hash') entries.push(`${key}=${value}`);
    });
    entries.sort();
    const dataCheckString = entries.join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const expectedHex = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

    if (expectedHex.length !== hash.length) return { valid: false, reason: 'hmac_mismatch' };
    if (!crypto.timingSafeEqual(Buffer.from(expectedHex), Buffer.from(hash))) {
      return { valid: false, reason: 'hmac_mismatch' };
    }

    const authDate = Number(params.get('auth_date') || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(authDate) || authDate <= 0 || nowSec - authDate > 86400) {
      return { valid: false, reason: 'auth_date_expired' };
    }

    const userRaw = params.get('user');
    if (!userRaw) return { valid: false, reason: 'missing_user_payload' };
    const parsed = JSON.parse(userRaw) as { id?: number | string };
    const uid = normalizeUserId(parsed?.id);
    if (!uid) return { valid: false, reason: 'invalid_user_id' };
    return { valid: true, userId: uid };
  } catch {
    return { valid: false, reason: 'invalid_user_json' };
  }
}

function resolveAuthenticatedUid(
  rawInitData: string,
  fallbackUid?: number | string
): { ok: boolean; statusCode?: number; reason?: string; error?: string; uid?: number } {
  const allowDevFallback = process.env.ALLOW_DEV_UID_FALLBACK === '1' || !process.env.BOT_TOKEN?.trim();
  const botToken = (process.env.BOT_TOKEN || '').trim();

  if (rawInitData) {
    if (botToken) {
      const check = verifyTelegramInitDataNode(rawInitData, botToken);
      if (check.valid && check.userId) return { ok: true, uid: check.userId };
      if (!allowDevFallback) {
        return {
          ok: false,
          statusCode: 401,
          reason: check.reason || 'invalid_init_data',
          error: `Invalid or expired Telegram WebApp signature (${check.reason || 'invalid_init_data'}).`,
        };
      }
    }
    try {
      const params = new URLSearchParams(rawInitData);
      const userRaw = params.get('user');
      if (userRaw) {
        const parsed = JSON.parse(userRaw) as { id?: number | string };
        const uid = normalizeUserId(parsed?.id);
        if (uid) return { ok: true, uid };
      }
    } catch {
      // Fall through to dev fallback if enabled
    }
  }

  if (allowDevFallback && rawInitData) {
    const uid = normalizeUserId(fallbackUid);
    if (uid) return { ok: true, uid };
  }

  return {
    ok: false,
    statusCode: 403,
    reason: 'missing_init_data',
    error: "Open inside Santa's Snow Vault Telegram Mini App.",
  };
}

const ALLOWED_CORS_ORIGINS = new Set([
  'https://loot-factory.ai.studio',
  'https://loot-factory-bot.rimpirimpi141.workers.dev',
]);

function applyCorsHeaders(req: express.Request, res: express.Response): void {
  const origin = String(req.headers.origin || '').trim();
  let allowOrigin = 'https://loot-factory.ai.studio';
  if (ALLOWED_CORS_ORIGINS.has(origin)) {
    allowOrigin = origin;
  } else {
    try {
      const parsed = new URL(origin);
      const host = parsed.hostname.toLowerCase();
      if (
        (parsed.protocol === 'https:' &&
          (host.endsWith('.ai.studio') ||
            host.endsWith('.workers.dev') ||
            host.endsWith('.run.app'))) ||
        host === 'localhost' ||
        host === '127.0.0.1'
      ) {
        allowOrigin = origin;
      }
    } catch {
      // keep default
    }
  }
  res.setHeader('Access-Control-Allow-Origin', allowOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Vary', 'Origin');
}

async function startServer() {
  const app = express();
  const port = 3000;

  app.use(express.json({ limit: '1mb' }));

  app.options(
    [
      '/api/verify-device',
      '/api/verify-status',
      '/api/miniapp/state',
      '/api/miniapp/claim-daily',
      '/api/shake-tree',
      '/api/miniapp/withdraw',
      '/api/miniapp/redeem-code',
      '/api/miniapp/leaderboard',
    ],
    (req, res) => {
      applyCorsHeaders(req, res);
      res.status(204).end();
    }
  );

  app.get('/verify', (req, res) => {
    const uid = String(req.query.uid || '');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(renderVerifyAppHtml(uid));
  });

  app.post('/api/verify-status', (req, res) => {
    applyCorsHeaders(req, res);
    const { initData, uid, user_id } = req.body as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
    };
    const auth = resolveAuthenticatedUid(typeof initData === 'string' ? initData.trim() : '', user_id ?? uid);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({
        ok: false,
        verified: false,
        status: 'invalid_init_data',
        reason: auth.reason || 'missing_init_data',
        error: auth.error || "Open inside Santa's Snow Vault Telegram Mini App.",
      });
      return;
    }

    const user = simVerifiedUsers.get(auth.uid);
    const isOwner = auth.uid === OWNER_ID;
    const valid = isOwner
      ? true
      : Boolean(user?.device_verified) &&
        (requireReverifyEpoch <= 0 || (user?.device_verified_at || 0) >= requireReverifyEpoch);

    res.json({
      ok: true,
      uid: auth.uid,
      user_id: auth.uid,
      verified: valid,
      channel_verified: Boolean(user?.channel_verified),
      device_verified: valid,
      device_hash: user?.device_hash || null,
      reverify_required: !isOwner && Boolean(user?.device_verified) && !valid,
      require_reverify_epoch: requireReverifyEpoch,
      owner_exempt: isOwner,
      signup_bonus: 5,
      refer_bonus: 3,
      strict_device_mode: true,
    });
  });

  app.post('/api/verify-device', (req, res) => {
    applyCorsHeaders(req, res);
    const { uid, user_id, initData, device_hash, signals } = req.body as {
      uid?: number | string;
      user_id?: number | string;
      initData?: string;
      device_hash?: string;
      signals?: Record<string, unknown>;
    };

    const auth = resolveAuthenticatedUid(typeof initData === 'string' ? initData.trim() : '', user_id ?? uid);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({
        ok: false,
        verified: false,
        status: 'invalid_init_data',
        reason: auth.reason || 'missing_init_data',
        error: auth.error || "Open inside Santa's Snow Vault Telegram Mini App.",
      });
      return;
    }

    const resolvedUid = auth.uid;
    const isOwner = resolvedUid === OWNER_ID;
    const hash = String(device_hash || '').trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      res.status(400).json({
        ok: false,
        verified: false,
        status: 'invalid_init_data',
        reason: 'invalid_device_hash',
        error: 'Invalid SHA-256 device_hash signature.',
      });
      return;
    }

    const safeSignals = signals && typeof signals === 'object' ? signals : {};
    const emulatorReasons = isOwner ? [] : detectEmulatorSignals(safeSignals);
    const incomingToken =
      typeof safeSignals.persistenceToken === 'string'
        ? safeSignals.persistenceToken.trim()
        : '';

    const existing = simDevices.get(hash);
    if (!isOwner && existing?.is_banned) {
      res.status(403).json({
        ok: false,
        verified: false,
        status: 'banned_device',
        reason: 'banned_device',
        isBannedDevice: true,
        accountCount: existing.account_count,
        channel_verified: Boolean(simVerifiedUsers.get(resolvedUid)?.channel_verified),
        device_verified: false,
        changes: 0,
        error: 'This device has been flagged and blocked for multi-account abuse.',
      });
      return;
    }

    let tokenMatchedClone = false;
    if (!isOwner && incomingToken) {
      for (const dev of simDevices.values()) {
        const storedToken =
          typeof dev.signals?.persistenceToken === 'string'
            ? dev.signals.persistenceToken.trim()
            : '';
        if (
          storedToken &&
          storedToken === incomingToken &&
          dev.linked_uids.some((id) => id !== resolvedUid && id !== OWNER_ID)
        ) {
          tokenMatchedClone = true;
          break;
        }
      }
    }

    const linkedUids = existing ? [...existing.linked_uids] : [];
    if (!linkedUids.includes(resolvedUid)) linkedUids.push(resolvedUid);
    const nonOwnerUids = linkedUids.filter((id) => id !== OWNER_ID);
    const accountCount = linkedUids.length;
    const isCluster = !isOwner && (nonOwnerUids.length > 1 || tokenMatchedClone);

    simDevices.set(hash, {
      device_hash: hash,
      first_uid: isOwner ? OWNER_ID : existing?.first_uid ?? resolvedUid,
      account_count: accountCount,
      linked_uids: linkedUids,
      is_flagged: isOwner ? false : isCluster || emulatorReasons.length > 0 || Boolean(existing?.is_flagged),
      is_banned: isOwner ? false : Boolean(existing?.is_banned),
      signals: safeSignals,
      last_seen_at: Math.floor(Date.now() / 1000),
    });

    if (!isOwner && (isCluster || emulatorReasons.length > 0)) {
      res.status(403).json({
        ok: false,
        verified: false,
        status: 'flagged_clone',
        reason: emulatorReasons[0] || (tokenMatchedClone ? 'token_clone_match' : 'duplicate_device_hash'),
        accountCount,
        isCluster,
        emulatorReasons,
        channel_verified: Boolean(simVerifiedUsers.get(resolvedUid)?.channel_verified),
        device_verified: false,
        changes: 1,
        error:
          emulatorReasons.length > 0
            ? 'Automated or emulated browser environment detected by Device Shield.'
            : 'Duplicate device or cloned session detected. Only 1 account per real device is allowed.',
      });
      return;
    }

    const prevUser = getOrCreateSimUser(resolvedUid);
    const alreadyCredited = Boolean(prevUser.device_verified);
    simVerifiedUsers.set(resolvedUid, {
      ...prevUser,
      device_hash: hash,
      channel_verified: true,
      device_verified: true,
      device_verified_at: Math.floor(Date.now() / 1000),
      balance: alreadyCredited ? prevUser.balance : prevUser.balance + 5,
      total_earned: alreadyCredited ? prevUser.total_earned : prevUser.total_earned + 5,
    });

    res.json({
      ok: true,
      verified: true,
      status: 'verified',
      uid: resolvedUid,
      user_id: resolvedUid,
      device_hash: hash,
      ownerExempt: isOwner,
      changes: 2,
      deviceChanges: 1,
      userChanges: 1,
      accountCount,
      isCluster: false,
      channel_verified: true,
      device_verified: true,
      signupCreditedNow: !alreadyCredited,
      signupAmount: !alreadyCredited ? 5 : 0,
      message: isOwner
        ? 'Owner device verified & exempt from clone flags.'
        : !alreadyCredited
          ? 'Device Shield verified & ₹5 Signup Bonus credited!'
          : 'Device Shield verified successfully.',
    });
  });

  app.post('/api/miniapp/state', (req, res) => {
    applyCorsHeaders(req, res);
    const { initData, uid, user_id } = req.body as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
    };
    const auth = resolveAuthenticatedUid(typeof initData === 'string' ? initData.trim() : '', user_id ?? uid);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({
        ok: false,
        status: 'invalid_init_data',
        reason: auth.reason || 'missing_init_data',
        error: auth.error || "Open inside Santa's Snow Vault Telegram Mini App.",
      });
      return;
    }

    const userId = auth.uid;
    const isOwner = userId === OWNER_ID;
    const user = getOrCreateSimUser(userId);
    const nowSec = Math.floor(Date.now() / 1000);
    const elapsed = user.last_daily_shake_at > 0 ? nowSec - user.last_daily_shake_at : 86400;
    const dailyCooldownSeconds = Math.max(0, 86400 - elapsed);

    res.json({
      ok: true,
      brand_name: "Santa's Snow Vault",
      season_epoch: simSeasonEpoch,
      season_active: true,
      maintenance: false,
      owner_exempt: isOwner,
      bot_username: 'SantasSnowVaultBot',
      daily_gift_channel_url: 'https://t.me/smartmoneyboost2',
      user: {
        user_id: userId,
        first_name: 'Friend',
        username: null,
        balance: user.balance,
        total_earned: user.total_earned,
        total_withdrawn: user.total_withdrawn,
        referral_count: user.referral_count,
        upi_id: user.upi_id,
        shakes_balance: user.shakes_balance,
        total_shakes_used: user.total_shakes_used,
        last_daily_shake_at: user.last_daily_shake_at,
        channel_verified: true,
        raw_channel_verified: true,
        device_verified: isOwner || user.device_verified,
        device_hash: user.device_hash,
        reverify_required: false,
        is_banned: false,
      },
      force_channels: [],
      missing_channels_count: 0,
      settings: {
        min_shake_reward: 3,
        max_shake_reward: 5,
        daily_bonus_shakes: 1,
        refer_shakes: 1,
        min_withdraw: 20,
        signup_bonus: 0,
        strict_device_mode: true,
        leaderboard_end_at: simLeaderboardEndAt,
        lb_prize_1: 100,
        lb_prize_2: 70,
        lb_prize_3: 50,
        lb_prize_4_10: 20,
        penalty_amount: 1,
        penalty_window_hours: 30,
      },
      leaderboard: {
        ends_at: simLeaderboardEndAt,
        prizes: [100, 70, 50],
        prize_4_10: 20,
        entries: [],
      },
      daily_ready: dailyCooldownSeconds === 0,
      daily_cooldown_seconds: dailyCooldownSeconds,
      recent_shakes: simShakeLogs.filter((l) => l.user_id === userId).slice(0, 15),
      recent_withdrawals: simWithdrawals.filter((w) => w.user_id === userId).slice(0, 15),
      recent_penalties: [],
    });
  });

  app.post('/api/miniapp/claim-daily', (req, res) => {
    applyCorsHeaders(req, res);
    const { initData, uid, user_id } = req.body as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
    };
    const auth = resolveAuthenticatedUid(typeof initData === 'string' ? initData.trim() : '', user_id ?? uid);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({ ok: false, reason: auth.reason, error: auth.error });
      return;
    }

    const user = getOrCreateSimUser(auth.uid);
    const nowSec = Math.floor(Date.now() / 1000);
    const elapsed = user.last_daily_shake_at > 0 ? nowSec - user.last_daily_shake_at : 86400;
    if (elapsed < 86400) {
      res.status(400).json({
        ok: false,
        reason: 'daily_cooldown',
        cooldown_seconds: 86400 - elapsed,
        error: 'Daily bonus already claimed.',
      });
      return;
    }

    user.shakes_balance += 1;
    user.last_daily_shake_at = nowSec;
    res.json({
      ok: true,
      added_shakes: 1,
      shakes_balance: user.shakes_balance,
      daily_ready: false,
      daily_cooldown_seconds: 86400,
    });
  });

  app.post('/api/shake-tree', (req, res) => {
    applyCorsHeaders(req, res);
    const { initData, uid, user_id } = req.body as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
    };
    const auth = resolveAuthenticatedUid(typeof initData === 'string' ? initData.trim() : '', user_id ?? uid);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({ ok: false, reason: auth.reason, error: auth.error });
      return;
    }

    const user = getOrCreateSimUser(auth.uid);
    if (user.shakes_balance < 1) {
      res.status(400).json({ ok: false, reason: 'no_shakes', error: 'No shakes available.' });
      return;
    }

    const rand = crypto.randomInt(300, 501);
    const reward = Math.round(rand) / 100;
    user.shakes_balance -= 1;
    user.total_shakes_used += 1;
    user.balance = Math.round((user.balance + reward) * 100) / 100;
    user.total_earned = Math.round((user.total_earned + reward) * 100) / 100;

    const log: SimShakeLog = {
      id: nextShakeLogId++,
      user_id: auth.uid,
      reward_amount: reward,
      source: 'tree_shake',
      created_at: Math.floor(Date.now() / 1000),
    };
    simShakeLogs.unshift(log);

    res.json({
      ok: true,
      log_id: log.id,
      reward_amount: reward,
      shakes_balance: user.shakes_balance,
      total_shakes_used: user.total_shakes_used,
      balance: user.balance,
      total_earned: user.total_earned,
      min_shake_reward: 3,
      max_shake_reward: 5,
      recent_shakes: simShakeLogs.filter((l) => l.user_id === auth.uid).slice(0, 15),
    });
  });

  app.post('/api/miniapp/withdraw', (req, res) => {
    applyCorsHeaders(req, res);
    const { initData, uid, user_id, upi_id, amount } = req.body as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
      upi_id?: string;
      amount?: number | string;
    };
    const auth = resolveAuthenticatedUid(typeof initData === 'string' ? initData.trim() : '', user_id ?? uid);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({ ok: false, reason: auth.reason, error: auth.error });
      return;
    }

    const upi = String(upi_id || '').trim();
    const amt = Math.round(Number(amount) * 100) / 100;
    if (!/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}$/.test(upi)) {
      res.status(400).json({ ok: false, reason: 'invalid_upi', error: 'Enter a valid UPI ID.' });
      return;
    }
    if (!Number.isFinite(amt) || amt < 20) {
      res.status(400).json({ ok: false, reason: 'below_min_withdraw', error: 'Minimum withdrawal is ₹20.' });
      return;
    }

    const user = getOrCreateSimUser(auth.uid);
    if (user.balance < amt) {
      res.status(400).json({ ok: false, reason: 'insufficient_balance', error: 'Insufficient balance.' });
      return;
    }

    user.upi_id = upi;
    user.balance = Math.round((user.balance - amt) * 100) / 100;
    const wd: SimWithdrawal = {
      id: nextWithdrawalId++,
      user_id: auth.uid,
      amount: amt,
      upi_id: upi,
      status: 'pending',
      created_at: Math.floor(Date.now() / 1000),
      processed_at: null,
    };
    simWithdrawals.unshift(wd);

    res.json({
      ok: true,
      withdrawal_id: wd.id,
      balance: user.balance,
      upi_id: upi,
      recent_withdrawals: simWithdrawals.filter((w) => w.user_id === auth.uid).slice(0, 15),
      message: `Withdrawal #${wd.id} for ₹${amt.toFixed(2)} submitted!`,
    });
  });

  app.post('/api/miniapp/redeem-code', (req, res) => {
    applyCorsHeaders(req, res);
    const { initData, uid, user_id, code } = req.body as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
      code?: string;
    };
    const auth = resolveAuthenticatedUid(typeof initData === 'string' ? initData.trim() : '', user_id ?? uid);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({ ok: false, reason: auth.reason, error: auth.error });
      return;
    }
    const cleanCode = String(code || '').trim().toUpperCase();
    const row = simGiftCodes.get(cleanCode);
    if (!row || !row.is_active) {
      res.status(400).json({ ok: false, reason: 'gift_rejected', error: 'Invalid or inactive gift code.' });
      return;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (row.expires_at > 0 && row.expires_at <= nowSec) {
      res.status(400).json({ ok: false, reason: 'gift_rejected', error: 'This gift code has expired.' });
      return;
    }
    if (row.used_count >= row.max_uses) {
      res.status(400).json({ ok: false, reason: 'gift_rejected', error: 'All claims for this code are used.' });
      return;
    }
    const claimKey = `${cleanCode}:${auth.uid}`;
    if (simGiftCodeClaims.has(claimKey)) {
      res.status(400).json({ ok: false, reason: 'gift_rejected', error: 'You already redeemed this gift code.' });
      return;
    }
    simGiftCodeClaims.add(claimKey);
    row.used_count += 1;
    const user = getOrCreateSimUser(auth.uid);
    user.balance = Math.round((user.balance + row.amount) * 100) / 100;
    user.total_earned = Math.round((user.total_earned + row.amount) * 100) / 100;
    res.json({
      ok: true,
      code: cleanCode,
      amount: row.amount,
      balance: user.balance,
      total_earned: user.total_earned,
      message: `Gift code ${cleanCode} unlocked! +₹${row.amount.toFixed(2)} added to your vault.`,
    });
  });

  app.post('/api/miniapp/leaderboard', (req, res) => {
    applyCorsHeaders(req, res);
    const { initData, uid, user_id } = req.body as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
    };
    const auth = resolveAuthenticatedUid(typeof initData === 'string' ? initData.trim() : '', user_id ?? uid);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({ ok: false, reason: auth.reason, error: auth.error });
      return;
    }
    const user = getOrCreateSimUser(auth.uid);
    res.json({
      ok: true,
      ends_at: simLeaderboardEndAt,
      prizes: [100, 70, 50],
      prize_4_10: 20,
      entries: [],
      my_referrals: user.referral_count,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Santa's Snow Vault verification server running on http://0.0.0.0:${port}`);
  });
}

startServer();
