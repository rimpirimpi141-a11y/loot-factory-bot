import {
  getSettings,
  getUser,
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

/**
 * Authenticated live status endpoint so the Device Shield Mini App displays
 * accurate real-time step progress for Channel Join + Device Shield.
 */
export async function handlePostVerifyStatus(
  request: Request,
  env: Env
): Promise<Response> {
  try {
    const body = (await request.json()) as { initData?: string };
    const initData = typeof body.initData === 'string' ? body.initData.trim() : '';
    if (!initData) {
      return Response.json(
        {
          ok: false,
          status: 'invalid_init_data',
          error: 'Open inside Loot Factory Telegram Mini App.',
        },
        { status: 403 }
      );
    }

    const check = await verifyTelegramInitData(initData, env.BOT_TOKEN);
    if (!check.valid || !check.userId) {
      return Response.json(
        {
          ok: false,
          status: 'invalid_init_data',
          error: 'Invalid or expired Telegram WebApp signature.',
        },
        { status: 401 }
      );
    }

    const user = await getUser(env.DB, check.userId);
    const settings = await getSettings(env.DB, env);

    return Response.json({
      ok: true,
      uid: check.userId,
      channel_verified: user ? user.channel_verified === 1 : false,
      device_verified: user ? user.device_verified === 1 : false,
      device_hash: user?.device_hash || null,
      signup_bonus: settings.signup_bonus,
      refer_bonus: settings.refer_bonus,
      strict_device_mode: settings.strict_device_mode,
    });
  } catch {
    return Response.json(
      { ok: false, status: 'invalid_init_data', error: 'Invalid request payload.' },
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
      initData?: string;
      device_hash?: string;
      signals?: Record<string, unknown>;
    };

    const initData = typeof body.initData === 'string' ? body.initData.trim() : '';
    if (!initData) {
      return Response.json(
        {
          ok: false,
          status: 'invalid_init_data',
          error: 'Open inside Loot Factory Telegram Mini App.',
        },
        { status: 403 }
      );
    }

    // Strict HMAC-SHA256 Telegram WebApp initData validation (blocks external browser requests)
    const check = await verifyTelegramInitData(initData, env.BOT_TOKEN);
    if (!check.valid || !check.userId) {
      return Response.json(
        {
          ok: false,
          status: 'invalid_init_data',
          error: 'Invalid or expired Telegram WebApp signature.',
        },
        { status: 401 }
      );
    }

    const uid = check.userId;
    const deviceHash = String(body.device_hash || '').trim().toLowerCase();

    if (!/^[a-f0-9]{64}$/.test(deviceHash)) {
      return Response.json(
        {
          ok: false,
          status: 'invalid_init_data',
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
      deviceHash,
      signalsJson,
      signals: signalsObj,
      strictMode: settings.strict_device_mode,
    });

    const userAfter = await getUser(env.DB, uid);

    if (result.status === 'banned_device') {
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
          status: 'banned_device',
          error: result.reason || 'This device is permanently blocked.',
          accountCount: result.accountCount,
          isBannedDevice: true,
          channel_verified: userAfter?.channel_verified === 1,
          device_verified: false,
        },
        { status: 403 }
      );
    }

    if (result.status === 'flagged_clone' && !result.ok) {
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
          status: 'flagged_clone',
          error: result.reason || 'Duplicate or emulated device flagged by Device Shield.',
          accountCount: result.accountCount,
          isCluster: result.isCluster,
          emulatorReasons: result.emulatorReasons,
          channel_verified: userAfter?.channel_verified === 1,
          device_verified: false,
        },
        { status: 403 }
      );
    }

    const rewards = await tryCreditVerificationRewards(env.DB, env, uid);
    const user = await getUser(env.DB, uid);

    let botNotice =
      `🛡️ <b>𝐃𝐞𝐯𝐢𝐜𝐞 𝐒𝐡𝐢𝐞𝐥𝐝 • ${result.status === 'verified' ? '𝐕𝐞𝐫𝐢𝐟𝐢𝐞𝐝' : '𝐅𝐥𝐚𝐠𝐠𝐞𝐝'}</b>\n\n` +
      `<blockquote>` +
      `🆔 <b>UID:</b> <code>${uid}</code>\n` +
      `🔑 <b>Device Hash:</b> <code>${deviceHash}</code>\n` +
      `📱 <b>Linked Accounts:</b> <b>${result.accountCount}</b>` +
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
        : `🛡️ <b>𝐃𝐞𝐯𝐢𝐜𝐞 𝐕𝐞𝐫𝐢𝐟𝐢𝐞𝐝</b>\n<blockquote>🆔 <b>UID:</b> <code>${uid}</code>\n🔑 <b>Device:</b> <code>${escapeHtml(deviceHash.slice(0, 12))}***</code>\n📌 <b>Status:</b> verified</blockquote>`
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
      status: result.status,
      uid,
      device_hash: deviceHash,
      accountCount: result.accountCount,
      isCluster: result.isCluster,
      channel_verified: user?.channel_verified === 1,
      device_verified: user?.device_verified === 1,
      signupCreditedNow: rewards.signupCreditedNow,
      signupAmount: rewards.signupAmount,
      message: rewards.signupCreditedNow
        ? `Device verified & ₹${rewards.signupAmount} Signup Bonus credited!`
        : user && user.channel_verified !== 1
          ? 'Device Shield verified! Complete Channel Join in the bot to unlock your bonus.'
          : result.status === 'flagged_clone'
            ? `Device linked with cluster warning (${result.accountCount} accounts).`
            : 'Device Shield verified successfully.',
    });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        status: 'invalid_init_data',
        error: err instanceof Error ? err.message : 'Bad Request',
      },
      { status: 400 }
    );
  }
}
