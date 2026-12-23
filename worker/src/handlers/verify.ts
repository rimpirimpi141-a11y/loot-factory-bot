import {
  ensureOwnerUnflagged,
  getOwnerId,
  getSettings,
  getUser,
  isUserDeviceVerificationValid,
  normalizeUserId,
  tryCreditVerificationRewards,
  upsertDeviceAndVerifyUser,
} from '../db';
import {
  escapeHtml,
  sendMessage,
  sendPublicLog,
  verifyTelegramInitData,
} from '../telegram';
import { Env } from '../types';
import { renderVerifyAppHtml } from '../verifyHtml';

const ALLOWED_CORS_ORIGINS = new Set([
  'https://loot-factory.ai.studio',
  'https://loot-factory-bot.rimpirimpi141.workers.dev',
]);

function isAllowedCorsOrigin(origin: string): boolean {
  if (!origin) return false;
  if (ALLOWED_CORS_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    return (
      (parsed.protocol === 'https:' &&
        (host.endsWith('.ai.studio') ||
          host.endsWith('.workers.dev') ||
          host.endsWith('.run.app'))) ||
      ((parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        (host === 'localhost' || host === '127.0.0.1'))
    );
  } catch {
    return false;
  }
}

export function buildVerifyCorsHeaders(request: Request): Record<string, string> {
  const origin = (request.headers.get('Origin') || '').trim();
  const allowOrigin = isAllowedCorsOrigin(origin)
    ? origin
    : 'https://loot-factory.ai.studio';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export function jsonWithCors(
  request: Request,
  payload: Record<string, unknown>,
  status = 200
): Response {
  return Response.json(payload, {
    status,
    headers: buildVerifyCorsHeaders(request),
  });
}

export function handleOptionsVerify(request: Request): Response {
  return new Response(null, {
    status: 204,
    headers: buildVerifyCorsHeaders(request),
  });
}

export function handleGetVerify(request: Request): Response {
  const url = new URL(request.url);
  const uid = url.searchParams.get('uid') || '';
  const html = renderVerifyAppHtml(uid);
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function resolveMiniAppUserId(
  env: Env,
  rawInitData: string,
  fallbackUserId?: unknown
): Promise<
  | { ok: true; userId: number; authMode: 'hmac' | 'dev_fallback' }
  | { ok: false; statusCode: number; reason: string; error: string }
> {
  const initData = String(rawInitData || '').trim();
  const allowDevFallback = env.ALLOW_DEV_UID_FALLBACK === '1';

  if (initData) {
    const check = await verifyTelegramInitData(initData, env.BOT_TOKEN);
    if (check.valid && check.userId) {
      const normalized = normalizeUserId(check.userId);
      if (normalized) {
        return { ok: true, userId: normalized, authMode: 'hmac' };
      }
      return {
        ok: false,
        statusCode: 401,
        reason: 'invalid_user_id',
        error: 'Signed Telegram user ID is invalid.',
      };
    }

    // Never silently fail — log exact diagnostic reason without secrets
    console.warn('[verify-auth] initData validation failed', {
      reason: check.reason || 'unknown',
      hasBotToken: Boolean(env.BOT_TOKEN?.trim()),
      initDataLength: initData.length,
    });

    if (allowDevFallback) {
      const devUid = normalizeUserId(fallbackUserId);
      if (devUid) {
        return { ok: true, userId: devUid, authMode: 'dev_fallback' };
      }
    }

    return {
      ok: false,
      statusCode: 401,
      reason: check.reason || 'invalid_init_data',
      error: `Invalid Telegram session (${check.reason || 'invalid_init_data'}). Open from the bot's Verify button inside Telegram and ensure Worker BOT_TOKEN matches this bot.`,
    };
  }

  if (allowDevFallback) {
    const devUid = normalizeUserId(fallbackUserId);
    if (devUid) {
      return { ok: true, userId: devUid, authMode: 'dev_fallback' };
    }
  }

  console.warn('[verify-auth] missing_init_data');
  return {
    ok: false,
    statusCode: 403,
    reason: 'missing_init_data',
    error: "Open from the bot's Verify button inside Telegram (direct browser access is blocked).",
  };
}

/**
 * Authenticated live status endpoint so the Device Shield Mini App displays
 * accurate real-time D1 step progress for Channel Join + Device Shield.
 */
export async function handlePostVerifyStatus(
  request: Request,
  env: Env
): Promise<Response> {
  try {
    const body = (await request.json()) as {
      initData?: string;
      user_id?: number | string;
      uid?: number | string;
    };
    const auth = await resolveMiniAppUserId(
      env,
      body.initData || '',
      body.user_id ?? body.uid
    );
    if (!auth.ok) {
      return jsonWithCors(
        request,
        {
          ok: false,
          verified: false,
          status: 'invalid_init_data',
          reason: auth.reason,
          error: auth.error,
        },
        auth.statusCode
      );
    }

    const ownerId = getOwnerId(env);
    if (auth.userId === ownerId) {
      await ensureOwnerUnflagged(env.DB, ownerId);
    }

    const user = await getUser(env.DB, auth.userId);
    const settings = await getSettings(env.DB, env);
    const deviceValid = user
      ? isUserDeviceVerificationValid(user, settings, ownerId)
      : auth.userId === ownerId;
    const reverifyRequired =
      auth.userId !== ownerId &&
      Boolean(user) &&
      user!.device_verified === 1 &&
      !deviceValid;

    return jsonWithCors(request, {
      ok: true,
      uid: auth.userId,
      user_id: auth.userId,
      verified: deviceValid,
      channel_verified: user ? user.channel_verified === 1 : false,
      device_verified: deviceValid,
      device_hash: user?.device_hash || null,
      reverify_required: reverifyRequired,
      require_reverify_epoch: settings.require_reverify_epoch,
      owner_exempt: auth.userId === ownerId,
      signup_bonus: settings.signup_bonus,
      refer_bonus: settings.refer_bonus,
      strict_device_mode: settings.strict_device_mode,
    });
  } catch (err) {
    console.error('[verify-status] unexpected_error', err instanceof Error ? err.message : String(err));
    return jsonWithCors(
      request,
      {
        ok: false,
        verified: false,
        status: 'invalid_init_data',
        reason: 'invalid_json_payload',
        error: 'Invalid request payload.',
      },
      400
    );
  }
}

export async function handlePostVerifyDevice(
  request: Request,
  env: Env
): Promise<Response> {
  try {
    const body = (await request.json()) as {
      uid?: number | string;
      user_id?: number | string;
      initData?: string;
      device_hash?: string;
      signals?: Record<string, unknown>;
    };

    const rawHash = String(body.device_hash || '').trim().toLowerCase();
    const rawUid = normalizeUserId(body.user_id ?? body.uid);

    // Explicit diagnostic hit log for Cloudflare Workers tail debugging
    console.log('verify_device_hit', {
      uid: rawUid,
      hashPrefix: rawHash ? rawHash.slice(0, 12) : '',
      hasInitData: Boolean(typeof body.initData === 'string' && body.initData.trim().length > 0),
      origin: request.headers.get('Origin') || '',
    });

    const auth = await resolveMiniAppUserId(
      env,
      body.initData || '',
      body.user_id ?? body.uid
    );
    if (!auth.ok) {
      return jsonWithCors(
        request,
        {
          ok: false,
          verified: false,
          status: 'invalid_init_data',
          reason: auth.reason,
          error: auth.error,
        },
        auth.statusCode
      );
    }

    const uid = Number(auth.userId);
    const ownerId = getOwnerId(env);
    const deviceHash = rawHash;

    if (!/^[a-f0-9]{64}$/.test(deviceHash)) {
      console.warn('[verify-device] invalid_device_hash', { uid, len: deviceHash.length });
      return jsonWithCors(
        request,
        {
          ok: false,
          verified: false,
          status: 'invalid_init_data',
          reason: 'invalid_device_hash',
          error: 'Invalid SHA-256 device_hash signature.',
        },
        400
      );
    }

    const settings = await getSettings(env.DB, env);
    const signalsObj =
      body.signals && typeof body.signals === 'object' ? body.signals : {};
    const signalsJson = JSON.stringify(signalsObj).slice(0, 4096);

    const result = await upsertDeviceAndVerifyUser(env.DB, {
      userId: uid,
      ownerId,
      deviceHash,
      signalsJson,
      signals: signalsObj,
      strictMode: settings.strict_device_mode,
    });

    console.log('verify_device_hit_result', {
      uid,
      hashPrefix: deviceHash.slice(0, 12),
      status: result.status,
      verified: result.verified,
      ownerExempt: result.ownerExempt,
      deviceChanges: result.deviceChanges,
      userChanges: result.userChanges,
      totalChanges: result.changes,
    });

    const userAfter = await getUser(env.DB, uid);

    if (result.status === 'banned_device') {
      console.warn('[verify-device] banned_device', {
        uid,
        reason: result.reason,
        hashPrefix: deviceHash.slice(0, 12),
      });
      await sendPublicLog(
        env.DB,
        env,
        `🚫 <b>𝐁𝐚𝐧𝐧𝐞𝐝 𝐃𝐞𝐯𝐢𝐜𝐞 𝐁𝐥𝐨𝐜𝐤𝐞𝐝</b>\n` +
          `<blockquote>` +
          `🆔 <b>UID:</b> <code>${uid}</code>\n` +
          `🔑 <b>Device:</b> <code>${escapeHtml(deviceHash.slice(0, 12))}***</code>\n` +
          `📌 <b>Status:</b> banned_device` +
          `</blockquote>`
      );
      return jsonWithCors(
        request,
        {
          ok: false,
          verified: false,
          status: 'banned_device',
          reason: result.reason || 'banned_device',
          error: result.reason || 'This device is permanently blocked.',
          accountCount: result.accountCount,
          isBannedDevice: true,
          channel_verified: userAfter?.channel_verified === 1,
          device_verified: false,
          changes: result.changes,
          deviceChanges: result.deviceChanges,
          userChanges: result.userChanges,
        },
        403
      );
    }

    if (result.status === 'flagged_clone' && !result.ok) {
      console.warn('[verify-device] flagged_clone_blocked', {
        uid,
        hashPrefix: deviceHash.slice(0, 12),
        tokenMatchedClone: result.tokenMatchedClone,
        emulatorReasons: result.emulatorReasons,
      });
      await sendPublicLog(
        env.DB,
        env,
        `⚠️ <b>𝐂𝐥𝐨𝐧𝐞 / 𝐄𝐦𝐮𝐥𝐚𝐭𝐨𝐫 𝐁𝐥𝐨𝐜𝐤𝐞𝐝</b>\n` +
          `<blockquote>` +
          `🆔 <b>UID:</b> <code>${uid}</code>\n` +
          `🔑 <b>Device:</b> <code>${escapeHtml(deviceHash.slice(0, 12))}***</code>\n` +
          `👥 <b>Cluster Accounts:</b> <b>${result.accountCount}</b>\n` +
          `🧪 <b>Token Match:</b> ${result.tokenMatchedClone ? 'Yes' : 'No'}\n` +
          `📌 <b>Status:</b> flagged_clone` +
          `</blockquote>`
      );
      return jsonWithCors(
        request,
        {
          ok: false,
          verified: false,
          status: 'flagged_clone',
          reason:
            result.emulatorReasons[0] ||
            (result.tokenMatchedClone ? 'token_clone_match' : 'duplicate_device_hash'),
          error: result.reason || 'Duplicate or emulated device flagged by Device Shield.',
          accountCount: result.accountCount,
          isCluster: result.isCluster,
          emulatorReasons: result.emulatorReasons,
          channel_verified: userAfter?.channel_verified === 1,
          device_verified: false,
          changes: result.changes,
          deviceChanges: result.deviceChanges,
          userChanges: result.userChanges,
        },
        403
      );
    }

    const rewards = await tryCreditVerificationRewards(env.DB, env, uid);
    const user = await getUser(env.DB, uid);
    const effectiveVerified =
      result.verified || result.ownerExempt || user?.device_verified === 1;

    let botNotice =
      `🎄 <b>${escapeHtml(settings.bot_brand_name)} • Device Shield ${result.status === 'verified' ? 'Verified' : 'Flagged'}</b>\n\n` +
      `<blockquote>` +
      `🆔 <b>UID:</b> <code>${uid}</code>\n` +
      `🔑 <b>Device Hash:</b> <code>${deviceHash}</code>\n` +
      `📱 <b>Linked Accounts:</b> <b>${result.accountCount}</b>` +
      (result.ownerExempt ? `\n👑 <b>Mode:</b> Owner Exempt` : '') +
      `</blockquote>\n\n`;

    if (rewards.signupCreditedNow) {
      botNotice +=
        `🎁 <b>Festive Welcome! ₹${rewards.signupAmount} Signup Bonus Credited!</b>\n` +
        `<i>Open the Christmas Tree Mini App to claim daily shakes and invite friends for +${settings.refer_shakes} Shake each!</i>`;
    } else if (user && user.channel_verified !== 1) {
      botNotice +=
        `📢 <i>One final step:</i> Join all required Force Channels and tap <b>🔄 Refresh Status</b> to unlock ${escapeHtml(settings.bot_brand_name)}!`;
    } else {
      botNotice += `✅ <i>Your sleigh pass is verified! Shake the Christmas Tree inside the Mini App to unwrap ₹${settings.min_shake_reward}–₹${settings.max_shake_reward} gifts.</i>`;
    }

    await sendMessage(env.BOT_TOKEN, uid, botNotice);

    await sendPublicLog(
      env.DB,
      env,
      result.isCluster
        ? `⚠️ <b>Device Cluster Flagged</b>\n<blockquote>🆔 <b>UID:</b> <code>${uid}</code>\n🔑 <b>Device:</b> <code>${escapeHtml(deviceHash.slice(0, 12))}***</code>\n👥 <b>Linked Accounts:</b> <b>${result.accountCount}</b>\n📌 <b>Status:</b> ${result.status}</blockquote>`
        : `🛡️ <b>Device Verified</b>\n<blockquote>🆔 <b>UID:</b> <code>${uid}</code>\n🔑 <b>Device:</b> <code>${escapeHtml(deviceHash.slice(0, 12))}***</code>\n📌 <b>Status:</b> verified${result.ownerExempt ? ' (owner)' : ''}</blockquote>`
    );

    if (rewards.referShakesCreditedNow && rewards.referrerId) {
      const sw = rewards.referShakesAmount === 1 ? 'Shake' : 'Shakes';
      await sendMessage(
        env.BOT_TOKEN,
        rewards.referrerId,
        `🎄 <b>New Referral Verified! +${rewards.referShakesAmount} ${sw} added to your tree.</b>\n\n` +
          `<i>Your friend completed Channel Join + Device Shield — your gift shake is waiting on the tree!</i>\n\n` +
          `<blockquote>` +
          `👤 <b>Verified Friend UID:</b> <code>${uid}</code>\n` +
          `🎁 <b>Reward:</b> <b>+${rewards.referShakesAmount} ${sw}</b>\n` +
          `✨ <b>Win Range:</b> ₹${settings.min_shake_reward}–₹${settings.max_shake_reward} per shake` +
          `</blockquote>\n\n` +
          `<i>Tap <b>🎄 Shake Tree</b> to open the Mini App and shake your reward!</i>`
      );

      await sendPublicLog(
        env.DB,
        env,
        `🤝 <b>Verified Referral Shake Credit</b>\n` +
          `<blockquote>` +
          `👤 <b>Referrer UID:</b> <code>${rewards.referrerId}</code>\n` +
          `🆕 <b>New User UID:</b> <code>${uid}</code>\n` +
          `🎁 <b>Credited:</b> +${rewards.referShakesAmount} Shake\n` +
          `🛡️ <b>Device:</b> <code>${deviceHash.slice(0, 10)}***</code>` +
          `</blockquote>`
      );
    }

    return jsonWithCors(request, {
      ok: true,
      verified: effectiveVerified,
      status: result.status,
      uid,
      user_id: uid,
      device_hash: deviceHash,
      ownerExempt: result.ownerExempt,
      changes: result.changes,
      deviceChanges: result.deviceChanges,
      userChanges: result.userChanges,
      accountCount: result.accountCount,
      isCluster: result.isCluster,
      channel_verified: user?.channel_verified === 1,
      device_verified: effectiveVerified,
      signupCreditedNow: rewards.signupCreditedNow,
      signupAmount: rewards.signupAmount,
      message: rewards.signupCreditedNow
        ? `Device verified & ₹${rewards.signupAmount} Signup Bonus credited!`
        : user && user.channel_verified !== 1
          ? 'Device Shield verified! Join the required channels to unlock the Gift Tree.'
          : result.ownerExempt
            ? 'Owner device verified & exempt from clone flags.'
            : result.status === 'flagged_clone'
              ? `Device linked with cluster warning (${result.accountCount} accounts).`
              : "Device Shield verified! Welcome to Santa's Snow Vault.",
    });
  } catch (err) {
    console.error('[verify-device] db_or_handler_error', err instanceof Error ? err.message : String(err));
    return jsonWithCors(
      request,
      {
        ok: false,
        verified: false,
        status: 'invalid_init_data',
        reason: 'server_error',
        error: err instanceof Error ? err.message : 'Bad Request',
      },
      500
    );
  }
}
