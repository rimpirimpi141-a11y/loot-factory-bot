import crypto from 'crypto';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { renderVerifyAppHtml } from './worker/src/verifyHtml.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
  { device_hash: string | null; channel_verified: boolean; device_verified: boolean; balance: number }
>();

function detectEmulatorSignals(signals: Record<string, unknown>): string[] {
  const reasons: string[] = [];
  if (signals.webdriver === true) reasons.push('webdriver_detected');
  const ua = String(signals.userAgent || '').toLowerCase();
  if (/headlesschrome|phantomjs|puppeteer|selenium|bluestacks|noxplayer|ldplayer|memu/.test(ua)) {
    reasons.push('emulator_ua');
  }
  const renderer = String(signals.webglRenderer || '').toLowerCase();
  if (/swiftshader|llvmpipe|software rasterizer|bluestacks/.test(renderer)) {
    reasons.push('software_webgl');
  }
  return reasons;
}

function verifyTelegramInitDataNode(
  initData: string,
  botToken: string
): { valid: boolean; userId?: number } {
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return { valid: false };

    const entries: string[] = [];
    params.forEach((value, key) => {
      if (key !== 'hash') entries.push(`${key}=${value}`);
    });
    entries.sort();
    const dataCheckString = entries.join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const expectedHex = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

    if (expectedHex !== hash) return { valid: false };

    const authDate = Number(params.get('auth_date') || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(authDate) || authDate <= 0 || nowSec - authDate > 86400) {
      return { valid: false };
    }

    const userRaw = params.get('user');
    if (userRaw) {
      const parsed = JSON.parse(userRaw) as { id?: number };
      if (parsed?.id) return { valid: true, userId: Number(parsed.id) };
    }
    return { valid: true };
  } catch {
    return { valid: false };
  }
}

function resolveAuthenticatedUid(
  rawInitData: string,
  fallbackUid?: number | string
): { ok: boolean; statusCode?: number; error?: string; uid?: number } {
  if (!rawInitData) {
    return {
      ok: false,
      statusCode: 403,
      error: 'Open inside Loot Factory Telegram Mini App.',
    };
  }

  const botToken = (process.env.BOT_TOKEN || '').trim();
  if (botToken) {
    const check = verifyTelegramInitDataNode(rawInitData, botToken);
    if (!check.valid || !check.userId) {
      return {
        ok: false,
        statusCode: 401,
        error: 'Invalid or expired Telegram WebApp signature.',
      };
    }
    return { ok: true, uid: check.userId };
  }

  // Fallback parsing only when BOT_TOKEN isn't injected in local preview sandbox
  try {
    const params = new URLSearchParams(rawInitData);
    const userRaw = params.get('user');
    if (userRaw) {
      const parsed = JSON.parse(userRaw) as { id?: number };
      if (parsed?.id && Number.isFinite(Number(parsed.id))) {
        return { ok: true, uid: Number(parsed.id) };
      }
    }
  } catch {
    // Fall through to explicit fallbackUid check
  }

  const numericFallback = Number(fallbackUid);
  if (Number.isFinite(numericFallback) && numericFallback > 0) {
    return { ok: true, uid: numericFallback };
  }

  return { ok: false, statusCode: 401, error: 'Invalid Telegram WebApp context.' };
}

async function startServer() {
  const app = express();
  const port = 3000;

  app.use(express.json({ limit: '1mb' }));

  // Serve standalone Worker Device Shield Mini App at GET /verify
  app.get('/verify', (req, res) => {
    const uid = String(req.query.uid || '');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(renderVerifyAppHtml(uid));
  });

  // Live status endpoint matching Worker POST /api/verify-status
  app.post('/api/verify-status', (req, res) => {
    const { initData } = req.body as { initData?: string };
    const rawInitData = typeof initData === 'string' ? initData.trim() : '';
    const auth = resolveAuthenticatedUid(rawInitData);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({
        ok: false,
        status: 'invalid_init_data',
        error: auth.error || 'Open inside Loot Factory Telegram Mini App.',
      });
      return;
    }

    const user = simVerifiedUsers.get(auth.uid);
    res.json({
      ok: true,
      uid: auth.uid,
      channel_verified: Boolean(user?.channel_verified),
      device_verified: Boolean(user?.device_verified),
      device_hash: user?.device_hash || null,
      signup_bonus: 5,
      refer_bonus: 3,
      strict_device_mode: true,
    });
  });

  // Strict Telegram Mini App gate matching Worker POST /api/verify-device
  app.post('/api/verify-device', (req, res) => {
    const { uid, initData, device_hash, signals } = req.body as {
      uid?: number | string;
      initData?: string;
      device_hash?: string;
      signals?: Record<string, unknown>;
    };

    const rawInitData = typeof initData === 'string' ? initData.trim() : '';
    const auth = resolveAuthenticatedUid(rawInitData, uid);
    if (!auth.ok || !auth.uid) {
      res.status(auth.statusCode || 403).json({
        ok: false,
        status: 'invalid_init_data',
        error: auth.error || 'Open inside Loot Factory Telegram Mini App.',
      });
      return;
    }

    const resolvedUid = auth.uid;
    const hash = String(device_hash || '').trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      res.status(400).json({
        ok: false,
        status: 'invalid_init_data',
        error: 'Invalid SHA-256 device_hash signature.',
      });
      return;
    }

    const safeSignals = signals && typeof signals === 'object' ? signals : {};
    const emulatorReasons = detectEmulatorSignals(safeSignals);
    const incomingToken =
      typeof safeSignals.persistenceToken === 'string'
        ? safeSignals.persistenceToken.trim()
        : '';

    const existing = simDevices.get(hash);
    if (existing?.is_banned) {
      res.status(403).json({
        ok: false,
        status: 'banned_device',
        isBannedDevice: true,
        accountCount: existing.account_count,
        channel_verified: Boolean(simVerifiedUsers.get(resolvedUid)?.channel_verified),
        device_verified: false,
        error: 'This device has been flagged and blocked for multi-account abuse.',
      });
      return;
    }

    // Cross-device persistence token clone check
    let tokenMatchedClone = false;
    if (incomingToken) {
      for (const dev of simDevices.values()) {
        const storedToken =
          typeof dev.signals?.persistenceToken === 'string'
            ? dev.signals.persistenceToken.trim()
            : '';
        if (storedToken && storedToken === incomingToken && !dev.linked_uids.includes(resolvedUid)) {
          tokenMatchedClone = true;
          break;
        }
      }
    }

    const linkedUids = existing ? [...existing.linked_uids] : [];
    if (!linkedUids.includes(resolvedUid)) linkedUids.push(resolvedUid);
    const accountCount = linkedUids.length;
    const isCluster = accountCount > 1 || tokenMatchedClone;

    simDevices.set(hash, {
      device_hash: hash,
      first_uid: existing?.first_uid ?? resolvedUid,
      account_count: accountCount,
      linked_uids: linkedUids,
      is_flagged: isCluster || emulatorReasons.length > 0 || Boolean(existing?.is_flagged),
      is_banned: Boolean(existing?.is_banned),
      signals: safeSignals,
      last_seen_at: Math.floor(Date.now() / 1000),
    });

    if (isCluster || emulatorReasons.length > 0) {
      res.status(403).json({
        ok: false,
        status: 'flagged_clone',
        accountCount,
        isCluster,
        emulatorReasons,
        channel_verified: Boolean(simVerifiedUsers.get(resolvedUid)?.channel_verified),
        device_verified: false,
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
      balance: alreadyCredited ? prevUser!.balance : (prevUser?.balance ?? 0) + 5,
    });

    res.json({
      ok: true,
      status: 'verified',
      uid: resolvedUid,
      device_hash: hash,
      accountCount,
      isCluster: false,
      channel_verified: true,
      device_verified: true,
      signupCreditedNow: !alreadyCredited,
      signupAmount: !alreadyCredited ? 5 : 0,
      message: !alreadyCredited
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
