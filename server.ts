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

const simDevices = new Map<string, SimDevice>();
const simVerifiedUsers = new Map<
  number,
  {
    device_hash: string | null;
    channel_verified: boolean;
    device_verified: boolean;
    device_verified_at: number;
    balance: number;
  }
>();
const requireReverifyEpoch = 0;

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
    error: 'Open inside Loot Factory Telegram Mini App.',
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

  app.options(['/api/verify-device', '/api/verify-status'], (req, res) => {
    applyCorsHeaders(req, res);
    res.status(204).end();
  });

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
        error: auth.error || 'Open inside Loot Factory Telegram Mini App.',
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
        error: auth.error || 'Open inside Loot Factory Telegram Mini App.',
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

    const prevUser = simVerifiedUsers.get(resolvedUid);
    const alreadyCredited = Boolean(prevUser?.device_verified);
    simVerifiedUsers.set(resolvedUid, {
      device_hash: hash,
      channel_verified: true,
      device_verified: true,
      device_verified_at: Math.floor(Date.now() / 1000),
      balance: alreadyCredited ? prevUser!.balance : (prevUser?.balance ?? 0) + 5,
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
    console.log(`Loot Factory verification server running on http://0.0.0.0:${port}`);
  });
}

startServer();
