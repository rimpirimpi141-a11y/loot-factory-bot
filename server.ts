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
  { device_hash: string; channel_verified: boolean; device_verified: boolean; balance: number }
>();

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

async function startServer() {
  const app = express();
  const port = 3000;

  app.use(express.json({ limit: '1mb' }));

  // Serve standalone Worker Device Verification Mini App at GET /verify
  app.get('/verify', (req, res) => {
    const uid = String(req.query.uid || '');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(renderVerifyAppHtml(uid));
  });

  // Strict Telegram Mini App gate on POST /api/verify-device
  app.post('/api/verify-device', (req, res) => {
    const { uid, initData, device_hash, signals } = req.body as {
      uid?: number | string;
      initData?: string;
      device_hash?: string;
      signals?: Record<string, unknown>;
    };

    const rawInitData = typeof initData === 'string' ? initData.trim() : '';
    if (!rawInitData) {
      res.status(403).json({
        ok: false,
        error: 'Open inside Loot Factory Telegram Mini App.',
      });
      return;
    }

    let resolvedUid = Number(uid);
    const botToken = (process.env.BOT_TOKEN || '').trim();
    if (botToken) {
      const check = verifyTelegramInitDataNode(rawInitData, botToken);
      if (!check.valid || !check.userId) {
        res.status(401).json({
          ok: false,
          error: 'Invalid or expired Telegram WebApp signature.',
        });
        return;
      }
      resolvedUid = check.userId;
    }

    const hash = String(device_hash || '').trim().toLowerCase();
    if (!Number.isFinite(resolvedUid) || resolvedUid <= 0) {
      res.status(400).json({ ok: false, error: 'Valid Telegram User ID is required.' });
      return;
    }
    if (!/^[a-f0-9]{64}$/.test(hash)) {
      res.status(400).json({ ok: false, error: 'Invalid SHA-256 device_hash.' });
      return;
    }

    const existing = simDevices.get(hash);
    if (existing?.is_banned) {
      res.status(403).json({
        ok: false,
        isBannedDevice: true,
        error: 'This device has been flagged and blocked for multi-account abuse.',
      });
      return;
    }

    const linkedUids = existing ? [...existing.linked_uids] : [];
    if (!linkedUids.includes(resolvedUid)) linkedUids.push(resolvedUid);

    const accountCount = linkedUids.length;
    const isCluster = accountCount > 1;

    simDevices.set(hash, {
      device_hash: hash,
      first_uid: existing?.first_uid ?? resolvedUid,
      account_count: accountCount,
      linked_uids: linkedUids,
      is_flagged: isCluster || Boolean(existing?.is_flagged),
      is_banned: Boolean(existing?.is_banned),
      signals: signals || {},
      last_seen_at: Math.floor(Date.now() / 1000),
    });

    const prevUser = simVerifiedUsers.get(resolvedUid);
    const alreadyCredited = prevUser?.device_verified;
    simVerifiedUsers.set(resolvedUid, {
      device_hash: hash,
      channel_verified: true,
      device_verified: true,
      balance: alreadyCredited ? prevUser!.balance : (prevUser?.balance ?? 0) + 5,
    });

    res.json({
      ok: true,
      uid: resolvedUid,
      device_hash: hash,
      accountCount,
      isCluster,
      signupCreditedNow: !alreadyCredited,
      signupAmount: !alreadyCredited ? 5 : 0,
      message: !alreadyCredited
        ? 'Device verified & ₹5 Signup Bonus unlocked.'
        : 'Device verified successfully.',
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
