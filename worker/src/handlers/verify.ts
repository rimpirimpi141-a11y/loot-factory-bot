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

async function resolveMiniAppUserId(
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
      error: `Invalid or expired Telegram WebApp signature (${check.reason || 'invalid_init_data'}).`,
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
    error: 'Open inside Loot Factory Telegram Mini App.',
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
      return Response.json(
        {
          ok: false,
          verified: false,
          status: 'invalid_init_data',
          reason: auth.reason,
          error: auth.error,
        },
        { status: auth.statusCode }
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

    return Response.json({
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
    return Response.json(
      {
        ok: false,
        verified: false,
        status: 'invalid_init_data',
        reason: 'invalid_json_payload',
        error: 'Invalid request payload.',
      },
      { status: 400 }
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

    const auth = await resolveMiniAppUserId(
      env,
      body.initData || '',
      body.user_id ?? body.uid
    );
    if (!auth.ok) {
      return Response.json(
        {
          ok: false,
          verified: false,
          status: 'invalid_init_data',
          reason: auth.reason,
          error: auth.error,
        },
        { status: auth.statusCode }
      );
    }

    const uid = auth.userId;
    const ownerId = getOwnerId(env);
    const deviceHash = String(body.device_hash || '').trim().toLowerCase();

    if (!/^[a-f0-9]{64}$/.test(deviceHash)) {
      console.warn('[verify-device] invalid_device_hash', { uid, len: deviceHash.length });
      return Response.json(
        {
          ok: false,
          verified: false,
          status: 'invalid_init_data',
          reason: 'invalid_device_hash',
          error: 'Invalid SHA-256 device_hash signature.',
        },
        { status: 400 }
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
      return Response.json(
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
        { status: 403 }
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
      return Response.json(
        {
          ok: false,
          verified: false,
          status: 'flagged_clone',
          reason: result.emulatorReasons[0] || (result.tokenMatchedClone ? 'token_clone_match' : 'duplicate_device_hash'),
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
        { status: 403 }
      );
    }

    const rewards = await tryCreditVerificationRewards(env.DB, env, uid);
    const user = await getUser(env.DB, uid);
    const effectiveVerified = result.verified || result.ownerExempt || user?.device_verified === 1;

    let botNotice =
      `🛡️ <b>𝐃𝐞𝐯𝐢𝐜𝐞 𝐒𝐡𝐢𝐞𝐥𝐝 • ${result.status === 'verified' ? '𝐕𝐞𝐫𝐢𝐟𝐢𝐞𝐝' : '𝐅𝐥𝐚𝐠𝐠𝐞𝐝'}</b>\n\n` +
      `<blockquote>` +
      `🆔 <b>UID:</b> <code>${uid}</code>\n` +
      `🔑 <b>Device Hash:</b> <code>${deviceHash}</code>\n` +
      `📱 <b>Linked Accounts:</b> <b>${result.accountCount}</b>` +
      (result.ownerExempt ? `\n👑 <b>Mode:</b> Owner Exempt` : '') +
      `</blockquote>\n\n`;

    if (rewards.signupCreditedNow) {
      botNotice +=
        `🎉 <b>𝐁𝐎𝐎𝐌! ₹${rewards.signupAmount} 𝐒𝐢𝐠𝐧𝐮𝐩 𝐁𝐨𝐧𝐮𝐬 Credited!</b>\n` +
        `<i>Wallet ready hai — Refer dabao aur ₹${settings.refer_bonus}/friend kamana shuru karo!</i>`;
    } else if (user && user.channel_verified !== 1) {
      botNotice +=
        `📢 <i>Last step baaki hai:</i> Force-Join channels join karke <b>🔄 Refresh Status</b> dabao aur apna <b>₹${settings.signup_bonus} Signup Bonus</b> unlock karo!`;
    } else {
      botNotice += `✅ <i>Aapka account 100% verified aur payout-ready hai!</i>`;
    }

    await sendMessage(env.BOT_TOKEN, uid, botNotice);

    await sendPublicLog(
      env.DB,
      env,
      result.isCluster
        ? `⚠️ <b>𝐃𝐞𝐯𝐢𝐜𝐞 𝐂𝐥𝐮𝐬𝐭𝐞𝐫 𝐅𝐥𝐚𝐠𝐠𝐞𝐝</b>\n<blockquote>🆔 <b>UID:</b> <code>${uid}</code>\n🔑 <b>Device:</b> <code>${escapeHtml(deviceHash.slice(0, 12))}***</code>\n👥 <b>Linked Accounts:</b> <b>${result.accountCount}</b>\n📌 <b>Status:</b> ${result.status}</blockquote>`
        : `🛡️ <b>𝐃𝐞𝐯𝐢𝐜𝐞 𝐕𝐞𝐫𝐢𝐟𝐢𝐞𝐝</b>\n<blockquote>🆔 <b>UID:</b> <code>${uid}</code>\n🔑 <b>Device:</b> <code>${escapeHtml(deviceHash.slice(0, 12))}***</code>\n📌 <b>Status:</b> verified${result.ownerExempt ? ' (owner)' : ''}</blockquote>`
    );

    if (rewards.referCreditedNow && rewards.referrerId) {
      await sendMessage(
        env.BOT_TOKEN,
        rewards.referrerId,
        `💸 <b>𝐑𝐞𝐟𝐞𝐫𝐫𝐚𝐥 𝐏𝐚𝐲𝐨𝐮𝐭 • +₹${rewards.referAmount}</b>\n\n` +
          `<i>Boom! Aapke invite ne Channel + Device Shield dono pass kar liye!</i>\n\n` +
          `<blockquote>` +
          `👤 <b>Verified Referral UID:</b> <code>${uid}</code>\n` +
          `💰 <b>Instant Credit:</b> <b>+₹${rewards.referAmount}</b>` +
          `</blockquote>`
      );

      await sendPublicLog(
        env.DB,
        env,
        `🤝 <b>𝐕𝐞𝐫𝐢𝐟𝐢𝐞𝐝 𝐑𝐞𝐟𝐞𝐫𝐫𝐚𝐥 𝐏𝐚𝐲𝐨𝐮𝐭</b>\n` +
          `<blockquote>` +
          `👤 <b>Referrer UID:</b> <code>${rewards.referrerId}</code>\n` +
          `🆕 <b>New User UID:</b> <code>${uid}</code>\n` +
          `💸 <b>Credited:</b> ₹${rewards.referAmount}\n` +
          `🛡️ <b>Device:</b> <code>${deviceHash.slice(0, 10)}***</code>` +
          `</blockquote>`
      );
    }

    return Response.json({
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
          ? 'Device Shield verified! Complete Channel Join in the bot to unlock your bonus.'
          : result.ownerExempt
            ? 'Owner device verified & exempt from clone flags.'
            : result.status === 'flagged_clone'
              ? `Device linked with cluster warning (${result.accountCount} accounts).`
              : 'Device Shield verified successfully.',
    });
  } catch (err) {
    console.error('[verify-device] db_or_handler_error', err instanceof Error ? err.message : String(err));
    return Response.json(
      {
        ok: false,
        verified: false,
        status: 'invalid_init_data',
        reason: 'server_error',
        error: err instanceof Error ? err.message : 'Bad Request',
      },
      { status: 500 }
    );
  }
}
