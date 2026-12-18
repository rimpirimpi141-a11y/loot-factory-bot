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
        { ok: false, error: 'Open inside Loot Factory Telegram Mini App.' },
        { status: 403 }
      );
    }

    // Strict HMAC-SHA256 Telegram WebApp initData validation (blocks external browser requests)
    const check = await verifyTelegramInitData(initData, env.BOT_TOKEN);
    if (!check.valid || !check.userId) {
      return Response.json(
        { ok: false, error: 'Invalid or expired Telegram WebApp signature.' },
        { status: 401 }
      );
    }

    const uid = check.userId;
    const deviceHash = String(body.device_hash || '').trim().toLowerCase();

    if (!/^[a-f0-9]{64}$/.test(deviceHash)) {
      return Response.json(
        { ok: false, error: 'Invalid SHA-256 device_hash signature.' },
        { status: 400 }
      );
    }

    const signalsJson = JSON.stringify(body.signals || {}).slice(0, 4096);
    const result = await upsertDeviceAndVerifyUser(env.DB, {
      userId: uid,
      deviceHash,
      signalsJson,
    });

    if (!result.ok) {
      return Response.json(
        {
          ok: false,
          error: result.reason || 'Verification rejected.',
          isBannedDevice: result.isBannedDevice,
        },
        { status: 403 }
      );
    }

    const rewards = await tryCreditVerificationRewards(env.DB, env, uid);
    const user = await getUser(env.DB, uid);
    const settings = await getSettings(env.DB, env);

    let botNotice =
      `🛡️ <b>𝐃𝐞𝐯𝐢𝐜𝐞 𝐒𝐡𝐢𝐞𝐥𝐝 • 𝐕𝐞𝐫𝐢𝐟𝐢𝐞𝐝</b>\n\n` +
      `<i>Hardware signature locked &amp; cleared!</i>\n\n` +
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
        `📢 <i>Ek last step baaki hai:</i> Force-Join channels join karke <b>Verify</b> dabao aur apna <b>₹${settings.signup_bonus} Signup Bonus</b> unlock karo!`;
    } else {
      botNotice += `✅ <i>Aapka account 100% verified aur payout-ready hai!</i>`;
    }

    await sendMessage(env.BOT_TOKEN, uid, botNotice);

    if (rewards.referCreditedNow && rewards.referrerId) {
      await sendMessage(
        env.BOT_TOKEN,
        rewards.referrerId,
        `💸 <b>𝐑𝐞𝐟𝐞𝐫𝐫𝐚𝐥 𝐏𝐚𝐲𝐨𝐮𝐭 • +₹${rewards.referAmount}</b>\n\n` +
          `<i>Boom! Aapke invite ne Channel + Device Shield dono pass kar liye!</i>\n\n` +
          `<blockquote>` +
          `👤 <b>Verified Referral UID:</b> <code>${uid}</code>\n` +
          `💰 <b>Instant Credit:</b> <b>+₹${rewards.referAmount}</b>` +
          `</blockquote>\n\n` +
          `<i>Share karte raho — har genuine friend par seedha ₹${rewards.referAmount} wallet mein!</i>`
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

    if (result.isCluster) {
      await sendPublicLog(
        env.DB,
        env,
        `⚠️ <b>𝐃𝐞𝐯𝐢𝐜𝐞 𝐂𝐥𝐮𝐬𝐭𝐞𝐫 𝐃𝐞𝐭𝐞𝐜𝐭𝐞𝐝</b>\n` +
          `<blockquote>` +
          `🆔 <b>Latest UID:</b> <code>${uid}</code>\n` +
          `🔑 <b>Device Hash:</b> <code>${escapeHtml(deviceHash.slice(0, 12))}***</code>\n` +
          `👥 <b>Accounts on Device:</b> <b>${result.accountCount}</b>` +
          `</blockquote>`
      );
    }

    return Response.json({
      ok: true,
      uid,
      device_hash: deviceHash,
      accountCount: result.accountCount,
      isCluster: result.isCluster,
      signupCreditedNow: rewards.signupCreditedNow,
      signupAmount: rewards.signupAmount,
      message: rewards.signupCreditedNow
        ? `Device verified & ₹${rewards.signupAmount} Signup Bonus credited!`
        : user && user.channel_verified !== 1
          ? 'Device verified! Complete Channel Join in the bot to unlock your bonus.'
          : 'Device verified successfully.',
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Bad Request' },
      { status: 400 }
    );
  }
}
