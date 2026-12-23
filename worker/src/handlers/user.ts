import {
  createWithdrawalRequest,
  ensureOwnerUnflagged,
  ensureUser,
  getActiveForceChannels,
  getLiveReferralCount,
  getOwnerId,
  getSettings,
  getTopReferrers,
  getUser,
  isUserDeviceVerificationValid,
  normalizeUserId,
  redeemGiftCode,
  setPendingAction,
  tryCreditVerificationRewards,
} from '../db';
import {
  answerCallbackQuery,
  checkChannelMembership,
  deleteMessage,
  editMessageText,
  escapeHtml,
  maskUpi,
  sendMessage,
  sendPublicLog,
  sleep,
} from '../telegram';
import { Env, TelegramCallbackQuery, TelegramMessage, UserRow } from '../types';
import {
  buildUserReplyKeyboard,
  buildVerifyGateInlineKeyboard,
  formatBalanceCard,
  formatLeaderboardCard,
  formatReferCard,
  formatWelcomeCard,
} from '../ui';

let cachedBotUsername: string | null = null;

export async function getBotUsername(botToken: string): Promise<string> {
  if (cachedBotUsername) return cachedBotUsername;
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/getMe`);
    const data = (await res.json()) as {
      ok: boolean;
      result?: { username?: string };
    };
    if (data.ok && data.result?.username) {
      cachedBotUsername = data.result.username;
      return cachedBotUsername;
    }
  } catch {
    // fallback
  }
  return 'SantasSnowVaultBot';
}

export function resolveVerifyUrl(env: Env, origin: string, userId: number): string {
  const base = (env.VERIFY_APP_URL || `${origin.replace(/\/$/, '')}/verify`).trim();
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}uid=${userId}`;
}

export function parseStartReferrerId(startArg?: string): number | null {
  if (!startArg) return null;
  const cleaned = startArg.trim();
  const match =
    cleaned.match(/^(\d+)$/) ||
    cleaned.match(/^ref[_-]?(\d+)$/i) ||
    cleaned.match(/^r_(\d+)$/i);
  if (!match) return null;
  return normalizeUserId(match[1]);
}

export async function syncChannelVerification(
  env: Env,
  user: UserRow,
  context = 'bot',
  options?: { useCacheSeconds?: number }
): Promise<{
  allJoined: boolean;
  hasSystemError: boolean;
  missingCount: number;
  channels: Awaited<ReturnType<typeof getActiveForceChannels>>;
}> {
  const channels = await getActiveForceChannels(env.DB, env);
  const check = await checkChannelMembership(
    env.BOT_TOKEN,
    channels,
    user.user_id,
    env.DB,
    options
  );

  const newVal = check.allJoined ? 1 : 0;
  if (newVal !== user.channel_verified) {
    await env.DB.prepare(
      'UPDATE users SET channel_verified = ?, updated_at = unixepoch() WHERE user_id = ?'
    )
      .bind(newVal, user.user_id)
      .run();
  }

  if (check.hasSystemError) {
    const errLines = check.diagnostics
      .filter((d) => d.isConfigOrApiError)
      .map(
        (d) =>
          `• <code>${escapeHtml(d.channel_id)}</code>: ${escapeHtml(d.reason.slice(0, 120))}`
      )
      .join('\n');
    await sendPublicLog(
      env.DB,
      env,
      `⚠️ <b>Force Channel Check Error (${escapeHtml(context)})</b>\n` +
        `<blockquote>` +
        `🆔 <b>UID:</b> <code>${user.user_id}</code>\n` +
        `${errLines}` +
        `</blockquote>`
    );
  }

  return {
    allJoined: check.allJoined,
    hasSystemError: check.hasSystemError,
    missingCount: check.missing.length,
    channels,
  };
}

/**
 * Always reads fresh D1 state and enforces `require_reverify_epoch` for non-owners.
 * OWNER_ID (8838351233) is always exempt and kept verified/unflagged.
 */
async function syncAndCheckDeviceVerification(
  env: Env,
  userId: number,
  settings: Awaited<ReturnType<typeof getSettings>>
): Promise<{ user: UserRow; deviceValid: boolean; reverifyRequired: boolean }> {
  const ownerId = getOwnerId(env);
  if (userId === ownerId) {
    await ensureOwnerUnflagged(env.DB, ownerId);
    const ownerUser = await getUser(env.DB, userId);
    if (ownerUser) {
      return {
        user: { ...ownerUser, device_verified: 1 },
        deviceValid: true,
        reverifyRequired: false,
      };
    }
  }

  const freshUser = await getUser(env.DB, userId);
  if (!freshUser) {
    throw new Error('User not found during verification check');
  }

  const deviceValid = isUserDeviceVerificationValid(freshUser, settings, ownerId);
  const reverifyRequired = freshUser.device_verified === 1 && !deviceValid;

  if (reverifyRequired) {
    await env.DB.prepare(
      `UPDATE users
       SET device_verified = 0,
           updated_at = unixepoch()
       WHERE user_id = ? AND user_id != ?`
    )
      .bind(userId, ownerId)
      .run();
    const updatedAfter = await getUser(env.DB, userId);
    return {
      user: updatedAfter || { ...freshUser, device_verified: 0 },
      deviceValid: false,
      reverifyRequired: true,
    };
  }

  return { user: freshUser, deviceValid, reverifyRequired: false };
}

/**
 * /start Live 3-Frame Emoji-Only Animation + High-Craft Welcome Card + Bot API 9.4 Keyboard
 */
export async function handleStartCommand(
  env: Env,
  msg: TelegramMessage,
  origin: string,
  startArg?: string
): Promise<void> {
  const from = msg.from;
  if (!from) return;
  const userId = normalizeUserId(from.id);
  if (!userId) return;

  const referredBy = parseStartReferrerId(startArg);

  const { user, isNew } = await ensureUser(env.DB, {
    userId,
    username: from.username || null,
    firstName: from.first_name || null,
    referredBy,
  });

  if (user.is_banned === 1) {
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🚫 <b>𝐀𝐜𝐜𝐨𝐮𝐧𝐭 𝐑𝐞𝐬𝐭𝐫𝐢𝐜𝐭𝐞𝐝</b>\n\n` +
        `<blockquote>🆔 <b>UID:</b> <code>${user.user_id}</code></blockquote>\n` +
        `<i>Aapka account anti-abuse rules ke under suspend kiya gaya hai.</i>`
    );
    return;
  }

  // 3-frame festive Christmas emoji animation with graceful rate-limit fallback
  const anim = await sendMessage(env.BOT_TOKEN, msg.chat.id, '🎄✨❄️');
  if (anim.ok && anim.result?.message_id) {
    const animMsgId = anim.result.message_id;
    try {
      await sleep(420);
      const step2 = await editMessageText(env.BOT_TOKEN, msg.chat.id, animMsgId, '🎅🎁🔔');
      if (step2.ok) {
        await sleep(420);
        await editMessageText(env.BOT_TOKEN, msg.chat.id, animMsgId, '🔥💸🎄');
        await sleep(320);
      } else if (step2.error_code === 429) {
        await sleep(200);
      }
      await deleteMessage(env.BOT_TOKEN, msg.chat.id, animMsgId);
    } catch {
      // Non-fatal: always continue to welcome card
    }
  }

  const settings = await getSettings(env.DB, env);
  const ownerId = getOwnerId(env);
  const isOwner = user.user_id === ownerId;
  const sync = await syncChannelVerification(env, user, 'bot/start', {
    useCacheSeconds: 45,
  });
  const devCheck = await syncAndCheckDeviceVerification(env, user.user_id, settings);
  const rewards = await tryCreditVerificationRewards(env.DB, env, user.user_id);
  const finalUser = (await getUser(env.DB, user.user_id)) || devCheck.user;

  if (isNew) {
    await sendPublicLog(
      env.DB,
      env,
      `🆕 <b>𝐍𝐞𝐰 𝐔𝐬𝐞𝐫 𝐉𝐨𝐢𝐧𝐞𝐝</b>\n` +
        `<blockquote>` +
        `🆔 <b>UID:</b> <code>${finalUser.user_id}</code>\n` +
        `🔗 <b>Referred By:</b> ${finalUser.referred_by ? `<code>${finalUser.referred_by}</code>` : 'Direct'}` +
        `</blockquote>`
    );
  }

  if (rewards.referShakesCreditedNow && rewards.referrerId) {
    const sw = rewards.referShakesAmount === 1 ? 'Shake' : 'Shakes';
    await sendMessage(
      env.BOT_TOKEN,
      rewards.referrerId,
      `🎄 <b>New Referral Verified! +${rewards.referShakesAmount} ${sw} added to your tree.</b>\n\n` +
        `<blockquote>👤 <b>Friend UID:</b> <code>${finalUser.user_id}</code>\n🎁 <b>Added:</b> <b>+${rewards.referShakesAmount} ${sw}</b></blockquote>\n` +
        `<i>Tap <b>🎄 Shake Tree</b> to open the Mini App and unwrap your gift!</i>`
    );
    await sendPublicLog(
      env.DB,
      env,
      `🤝 <b>Verified Referral Shake Credit</b>\n` +
        `<blockquote>` +
        `👤 <b>Referrer UID:</b> <code>${rewards.referrerId}</code>\n` +
        `🆕 <b>New User UID:</b> <code>${finalUser.user_id}</code>\n` +
        `🎁 <b>Credited:</b> +${rewards.referShakesAmount} ${sw}` +
        `</blockquote>`
    );
  }

  await sendMessage(
    env.BOT_TOKEN,
    msg.chat.id,
    formatWelcomeCard(finalUser, settings, sync.missingCount),
    {
      reply_markup: buildUserReplyKeyboard(finalUser.user_id, ownerId),
    }
  );

  const verifyUrl = resolveVerifyUrl(env, origin, finalUser.user_id);
  if (!isOwner && (!sync.allJoined || !devCheck.deviceValid)) {
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🛡️ <b>Christmas Tree Entry Gate</b>\n\n` +
        `<i>Complete both quick steps to unlock <b>${escapeHtml(settings.bot_brand_name)}</b> and start shaking gifts (₹${settings.min_shake_reward}+ guaranteed per shake!):</i>\n\n` +
        `<blockquote>` +
        `1️⃣ <b>Channel Join:</b> ${finalUser.channel_verified ? '✅ Cleared' : '⏳ Pending'}\n` +
        `2️⃣ <b>Device Shield:</b> ${finalUser.device_verified ? '✅ Cleared' : '🛡️ Pending'}` +
        `</blockquote>`,
      {
        reply_markup: buildVerifyGateInlineKeyboard(
          sync.channels,
          verifyUrl,
          finalUser.channel_verified === 1,
          finalUser.device_verified === 1
        ),
      }
    );
  } else {
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🎅 <b>Your Snow Vault Pass Is Ready!</b>\n<i>Tap below to launch the interactive Christmas Tree and unwrap your daily shake${settings.daily_bonus_shakes === 1 ? '' : 's'}!</i>`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "🎄 Open Santa's Snow Vault",
                web_app: { url: verifyUrl },
                style: 'success',
              },
            ],
          ],
        },
      }
    );
  }
}

export async function handleUserTextAction(
  env: Env,
  msg: TelegramMessage,
  origin: string
): Promise<boolean> {
  const from = msg.from;
  const text = (msg.text || '').trim();
  if (!from || !text) return false;
  const userId = normalizeUserId(from.id);
  if (!userId) return false;

  const { user } = await ensureUser(env.DB, {
    userId,
    username: from.username || null,
    firstName: from.first_name || null,
  });

  if (user.is_banned === 1) {
    await sendMessage(env.BOT_TOKEN, msg.chat.id, '🚫 Account suspended.');
    return true;
  }

  const settings = await getSettings(env.DB, env);

  if (user.pending_action === 'awaiting_gift_code') {
    await setPendingAction(env.DB, user.user_id, null);
    if (text.toLowerCase() === 'cancel') {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '❌ <i>Gift code claim cancelled.</i>');
      return true;
    }
    const ownerId = getOwnerId(env);
    const isOwner = user.user_id === ownerId;
    const syncGift = await syncChannelVerification(env, user, 'bot/redeem-code');
    const devCheckGift = await syncAndCheckDeviceVerification(env, user.user_id, settings);
    if (!isOwner && (!syncGift.allJoined || !devCheckGift.deviceValid)) {
      const verifyUrl = resolveVerifyUrl(env, origin, user.user_id);
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        syncGift.allJoined
          ? '🔒 Please verify your device with Device Shield before redeeming gift codes.'
          : '🔒 <b>Join Required Channels First!</b>\n\n<i>Join every required channel below, tap Verify Channel Join, and redeem your code.</i>',
        {
          reply_markup: buildVerifyGateInlineKeyboard(
            syncGift.channels,
            verifyUrl,
            syncGift.allJoined,
            devCheckGift.deviceValid
          ),
        }
      );
      return true;
    }
    const res = await redeemGiftCode(env.DB, user.user_id, text);
    if (!res.ok) {
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `❌ <b>Gift Code Rejected</b>\n\n` +
          `<blockquote>🏷️ <b>Code:</b> <code>${escapeHtml(text.toUpperCase())}</code>\n⚠️ <b>Reason:</b> ${escapeHtml(res.error)}</blockquote>`
      );
      return true;
    }
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🎁 <b>Gift Code Unlocked!</b>\n\n` +
        `<i>Holiday magic confirmed — credited instantly to your vault!</i>\n\n` +
        `<blockquote>` +
        `🏷️ <b>Code:</b> <code>${escapeHtml(text.toUpperCase())}</code>\n` +
        `💰 <b>Vault Credit:</b> <b>+₹${Number(res.amount).toFixed(2)}</b>\n` +
        `💵 <b>Updated Balance:</b> <b>₹${Number(res.balance ?? user.balance + Number(res.amount)).toFixed(2)}</b>` +
        `</blockquote>`
    );
    await sendPublicLog(
      env.DB,
      env,
      `🎟️ <b>Gift Code Redeemed</b>\n<blockquote>🆔 <b>UID:</b> <code>${user.user_id}</code>\n🏷️ <b>Code:</b> <code>${escapeHtml(text.toUpperCase())}</code>\n💰 <b>Amount:</b> +₹${Number(res.amount).toFixed(2)}</blockquote>`
    );
    return true;
  }

  if (user.pending_action === 'awaiting_upi') {
    await setPendingAction(env.DB, user.user_id, null);
    if (!/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}$/.test(text)) {
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `⚠️ <b>Invalid UPI Format</b>\n\nValid format example: <code>rahul@okaxis</code>`
      );
      return true;
    }
    await env.DB.prepare(
      'UPDATE users SET upi_id = ?, updated_at = unixepoch() WHERE user_id = ?'
    )
      .bind(text, user.user_id)
      .run();
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ <b>𝐔𝐏𝐈 𝐈𝐃 𝐋𝐢𝐧𝐤𝐞𝐝!</b>\n\n` +
        `<blockquote>📲 <b>Saved UPI:</b> <code>${escapeHtml(text)}</code></blockquote>\n` +
        `<i>Ab <b>Wallet</b> dabake instant withdrawal queue mein lagao!</i>`
    );
    return true;
  }

  if (user.pending_action === 'awaiting_withdraw_amount') {
    await setPendingAction(env.DB, user.user_id, null);
    const amt = Number(text);
    if (!Number.isFinite(amt) || amt < settings.min_withdraw) {
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `⚠️ <b>Minimum Withdrawal ₹${settings.min_withdraw}</b>\n\n<i>Kam se kam ₹${settings.min_withdraw} enter karein.</i>`
      );
      return true;
    }
    if (!user.upi_id) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⚠️ Pehle apna UPI ID save karo.');
      return true;
    }
    const ownerId = getOwnerId(env);
    const isOwner = user.user_id === ownerId;
    const sync = await syncChannelVerification(env, user, 'bot/withdraw');
    const devCheckWd = await syncAndCheckDeviceVerification(env, user.user_id, settings);
    const verifyUrl = resolveVerifyUrl(env, origin, user.user_id);

    if (!isOwner && !sync.allJoined) {
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `📢 <b>Force-Join Check Failed!</b>\n\n` +
          `<i>Join all required channels below to unlock withdrawals.</i>`,
        {
          reply_markup: buildVerifyGateInlineKeyboard(
            sync.channels,
            verifyUrl,
            false,
            devCheckWd.deviceValid
          ),
        }
      );
      return true;
    }

    if (!isOwner && !devCheckWd.deviceValid) {
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        devCheckWd.reverifyRequired
          ? '🔄 Security update: Withdrawal ke liye Device Shield dobara verify karna zaroori hai.'
          : '🔒 Withdrawal ke liye Channel + Device Verification complete hona zaroori hai.',
        {
          reply_markup: buildVerifyGateInlineKeyboard(
            sync.channels,
            verifyUrl,
            sync.allJoined,
            false
          ),
        }
      );
      return true;
    }

    const wd = await createWithdrawalRequest(env.DB, user.user_id, amt, user.upi_id);
    if (!wd.ok) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, `❌ ${escapeHtml(wd.error)}`);
      return true;
    }

    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🏦 <b>𝐖𝐢𝐭𝐡𝐝𝐫𝐚𝐰𝐚𝐥 𝐐𝐮𝐞𝐮𝐞𝐝 (#${wd.withdrawalId})</b>\n\n` +
        `<i>Aapki payout request priority queue mein lag chuki hai!</i>\n\n` +
        `<blockquote>` +
        `🆔 <b>UID:</b> <code>${user.user_id}</code>\n` +
        `💵 <b>Amount:</b> <b>₹${amt.toFixed(2)}</b>\n` +
        `📲 <b>UPI ID:</b> <code>${escapeHtml(user.upi_id)}</code>\n` +
        `⏳ <b>Status:</b> Pending Admin Review` +
        `</blockquote>`
    );

    await sendPublicLog(
      env.DB,
      env,
      `💸 <b>𝐖𝐢𝐭𝐡𝐝𝐫𝐚𝐰𝐚𝐥 𝐑𝐞𝐪𝐮𝐞𝐬𝐭 (#${wd.withdrawalId})</b>\n` +
        `<blockquote>` +
        `🆔 <b>UID:</b> <code>${user.user_id}</code>\n` +
        `💵 <b>Amount:</b> ₹${amt.toFixed(2)}\n` +
        `📲 <b>UPI:</b> <code>${escapeHtml(maskUpi(user.upi_id))}</code>\n` +
        `📌 <b>Status:</b> Queued (Pending)` +
        `</blockquote>`
    );
    return true;
  }

  switch (text) {
    case '💰 My Vault':
    case 'Balance': {
      const liveRefs = await getLiveReferralCount(
        env.DB,
        user.user_id,
        user.referral_count
      );
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        formatBalanceCard({ ...user, referral_count: liveRefs }, settings)
      );
      return true;
    }

    case '🎟️ Gift Code':
    case 'Gift code': {
      await setPendingAction(env.DB, user.user_id, 'awaiting_gift_code');
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `🎟️ <b>Holiday Gift Code Vault</b>\n\n` +
          `<i>Have a secret Christmas drop code?</i>\n` +
          `Reply with your code below (example: <code>SNOW25</code>) or type <code>cancel</code>:`,
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '📢 Daily Gift Codes',
                  url: settings.daily_gift_channel_url || 'https://t.me/smartmoneyboost2',
                  style: 'primary',
                },
              ],
            ],
          },
        }
      );
      return true;
    }

    case '🏆 Top 10 Board':
    case '🏆 Top 3 Board': {
      const top10 = await getTopReferrers(env.DB, env, 10);
      const verifyUrl = resolveVerifyUrl(env, origin, user.user_id);
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        formatLeaderboardCard(top10, settings),
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '🏆 View Live Podium in Mini App',
                  web_app: { url: verifyUrl },
                  style: 'success',
                },
              ],
            ],
          },
        }
      );
      return true;
    }

    case '🎄 Shake Tree':
    case 'Bonus / Shake Tree':
    case 'Bonus': {
      const ownerId = getOwnerId(env);
      const isOwner = user.user_id === ownerId;
      const syncBonus = await syncChannelVerification(
        env,
        user,
        'bot/shake-tree',
        { useCacheSeconds: 45 }
      );
      const devCheckBonus = await syncAndCheckDeviceVerification(env, user.user_id, settings);
      const freshBonusUser = devCheckBonus.user;
      const verifyUrl = resolveVerifyUrl(env, origin, freshBonusUser.user_id);

      if (!settings.tree_season_active || settings.maintenance) {
        if (!isOwner) {
          await sendMessage(
            env.BOT_TOKEN,
            msg.chat.id,
            `❄️ <b>Santa Is Restocking the Tree!</b>\n\n<i>We are polishing the ornaments and refilling gifts. Check back shortly!</i>`
          );
          return true;
        }
      }

      if (!isOwner && (!syncBonus.allJoined || !devCheckBonus.deviceValid)) {
        await sendMessage(
          env.BOT_TOKEN,
          msg.chat.id,
          devCheckBonus.reverifyRequired
            ? `♻️ <b>Quick Shield Refresh Needed!</b>\n\n<i>Please re-verify your device once to keep shaking ${escapeHtml(settings.bot_brand_name)}:</i>`
            : `🔒 <b>Unlock ${escapeHtml(settings.bot_brand_name)}!</b>\n\n<i>Join our required channels and clear Device Shield first — then unwrap <b>₹${settings.min_shake_reward}–₹${settings.max_shake_reward}</b> per shake!</i>`,
          {
            reply_markup: buildVerifyGateInlineKeyboard(
              syncBonus.channels,
              verifyUrl,
              syncBonus.allJoined,
              devCheckBonus.deviceValid
            ),
          }
        );
        return true;
      }

      const now = Math.floor(Date.now() / 1000);
      const cooldown = 86400;
      const lastDaily = Number(freshBonusUser.last_daily_shake_at || 0);
      const dailyStatus =
        lastDaily === 0 || now - lastDaily >= cooldown
          ? `✅ <b>Ready to Claim (+${settings.daily_bonus_shakes} free shake${settings.daily_bonus_shakes === 1 ? '' : 's'}!)</b>`
          : `⏳ Ready in ~${Math.ceil((cooldown - (now - lastDaily)) / 3600)}h`;

      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `🎄 <b>${escapeHtml(settings.bot_brand_name)} Is Waiting!</b>\n\n` +
          `<i>“Shake the snowy pine, catch your tumbling gift, and unwrap guaranteed holiday cash.”</i>\n\n` +
          `<blockquote>` +
          `🎁 <b>Shakes Available:</b> <b>${freshBonusUser.shakes_balance}</b>\n` +
          `✨ <b>Daily Bonus Shake:</b> ${dailyStatus}\n` +
          `💸 <b>Reward Per Shake:</b> <b>₹${settings.min_shake_reward}–₹${settings.max_shake_reward}</b>\n` +
          `💰 <b>Vault Balance:</b> <b>₹${freshBonusUser.balance.toFixed(2)}</b>` +
          `</blockquote>\n\n` +
          `<i>Tap below to open the snowy Mini App, shake the branches, and tap your falling gift!</i>`,
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '🎄 Open Mini App & Shake Tree',
                  web_app: { url: verifyUrl },
                  style: 'success',
                },
              ],
            ],
          },
        }
      );
      return true;
    }

    case '💸 Withdraw':
    case 'Wallet / Withdraw':
    case 'Wallet': {
      const verifyUrl = resolveVerifyUrl(env, origin, user.user_id);
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `💸 <b>${escapeHtml(settings.bot_brand_name)} • Vault &amp; Payouts</b>\n\n` +
          `<i>Both bot and Mini App stay synced in real time with instant UPI queue tracking:</i>\n\n` +
          `<blockquote>` +
          `🆔 <b>UID:</b> <code>${user.user_id}</code>\n` +
          `💵 <b>Available Balance:</b> <b>₹${user.balance.toFixed(2)}</b>\n` +
          `🎁 <b>Shakes Ready:</b> <b>${user.shakes_balance}</b>\n` +
          `📲 <b>Linked UPI ID:</b> ${user.upi_id ? `<code>${escapeHtml(user.upi_id)}</code>` : '<i>Not linked yet</i>'}\n` +
          `🎯 <b>Min Withdraw:</b> ₹${settings.min_withdraw}` +
          `</blockquote>`,
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '📲 Set / Change UPI ID',
                  callback_data: 'user:set_upi',
                  style: 'primary',
                },
                {
                  text: '💸 Request Withdraw',
                  callback_data: 'user:withdraw_ask',
                  style: 'success',
                },
              ],
              [
                {
                  text: '🎒 Open Vault in Mini App',
                  web_app: { url: verifyUrl },
                  style: 'primary',
                },
              ],
            ],
          },
        }
      );
      return true;
    }

    case '✨ Rules':
    case 'Support / Rules':
    case 'Bot stats': {
      const stats = await env.DB.prepare(
        `SELECT
           COUNT(*) AS total_users,
           SUM(CASE WHEN device_verified = 1 THEN 1 ELSE 0 END) AS verified_users,
           COALESCE(SUM(total_withdrawn), 0) AS total_paid,
           COALESCE(SUM(total_shakes_used), 0) AS total_shakes
         FROM users`
      ).first<{
        total_users: number;
        verified_users: number;
        total_paid: number;
        total_shakes: number;
      }>();

      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `✨ <b>${escapeHtml(settings.bot_brand_name)} • Rules &amp; Live Pulse</b>\n\n` +
          `<blockquote>` +
          `1️⃣ <b>One Device, One Account:</b> Multi-accounts or emulators are blocked by Device Shield.\n` +
          `2️⃣ <b>Stay Joined:</b> Keep all Force Channels joined to unlock shakes, codes, and withdrawals.\n` +
          `3️⃣ <b>Invite = +${settings.refer_shakes} Shake:</b> Friends must join &amp; verify. Shake in the Mini App to claim cash!\n` +
          `4️⃣ <b>Guaranteed Gifts:</b> Every shake drops <b>₹${settings.min_shake_reward}–₹${settings.max_shake_reward}</b>.\n` +
          `5️⃣ <b>Top 3 Board:</b> Prizes ₹${settings.lb_prize_1} / ₹${settings.lb_prize_2} / ₹${settings.lb_prize_3}.\n` +
          `6️⃣ <b>UPI Payouts:</b> Minimum withdrawal is <b>₹${settings.min_withdraw}</b>.` +
          `</blockquote>\n\n` +
          `📊 <b>Live Community Stats:</b>\n` +
          `• Players: <b>${Number(stats?.total_users ?? 0)}</b> (${Number(stats?.verified_users ?? 0)} verified)\n` +
          `• Gifts Opened: <b>${Number(stats?.total_shakes ?? 0)}</b>\n` +
          `• Total Paid Out: <b>₹${Number(stats?.total_paid ?? 0).toFixed(2)}</b>`
      );
      return true;
    }

    case '🎁 Invite & Shakes':
    case 'Refer & Earn':
    case 'Refer': {
      const [botUsername, liveRefs] = await Promise.all([
        getBotUsername(env.BOT_TOKEN),
        getLiveReferralCount(env.DB, user.user_id, user.referral_count),
      ]);
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        formatReferCard({ ...user, referral_count: liveRefs }, botUsername, settings)
      );
      return true;
    }

    case 'Verify': {
      const sync = await syncChannelVerification(env, user, 'bot/verify');
      const devCheckVerify = await syncAndCheckDeviceVerification(env, user.user_id, settings);
      const rewards = await tryCreditVerificationRewards(env.DB, env, user.user_id);
      const finalUser = (await getUser(env.DB, user.user_id)) || devCheckVerify.user;
      const effectiveDeviceOk = devCheckVerify.deviceValid;
      const verifyUrl = resolveVerifyUrl(env, origin, finalUser.user_id);

      let textOut =
        `🛡️ <b>Christmas Entry Shield</b>\n\n` +
        `<blockquote>` +
        `🆔 <b>UID:</b> <code>${finalUser.user_id}</code>\n` +
        `📢 <b>Channel Join:</b> ${finalUser.channel_verified ? '✅ Cleared' : '⏳ Not Joined'}\n` +
        `🔐 <b>Device Shield:</b> ${effectiveDeviceOk ? '✅ Verified' : devCheckVerify.reverifyRequired ? '♻️ Re-Verify Required' : '🛡️ Mini App Pending'}\n` +
        `🔑 <b>Device Hash:</b> ${finalUser.device_hash ? `<code>${finalUser.device_hash}</code>` : '<i>Not linked yet</i>'}` +
        `</blockquote>`;

      if (rewards.signupCreditedNow) {
        textOut += `\n\n🎉 <b>₹${rewards.signupAmount} Welcome Gift credited!</b>`;
      } else if (devCheckVerify.reverifyRequired) {
        textOut += `\n\n<i>Security update: Please re-run Device Shield once to stay verified.</i>`;
      } else if (finalUser.channel_verified !== 1 || !effectiveDeviceOk) {
        textOut += `\n\n<i>Launch the Mini App inside Telegram using the button below to verify your device.</i>`;
      }

      await sendMessage(env.BOT_TOKEN, msg.chat.id, textOut, {
        reply_markup: buildVerifyGateInlineKeyboard(
          sync.channels,
          verifyUrl,
          finalUser.channel_verified === 1,
          effectiveDeviceOk
        ),
      });
      return true;
    }

    default:
      return false;
  }
}

export async function handleUserCallback(
  env: Env,
  cb: TelegramCallbackQuery,
  origin: string
): Promise<boolean> {
  const data = cb.data || '';
  if (!data.startsWith('user:')) return false;

  const userId = normalizeUserId(cb.from.id);
  if (!userId) return false;
  const chatId = cb.message?.chat.id || userId;
  const msgId = cb.message?.message_id;

  const user = await getUser(env.DB, userId);
  if (!user) {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Please send /start first.', true);
    return true;
  }

  if (data === 'user:check_channels' || data === 'user:refresh_status') {
    const settings = await getSettings(env.DB, env);
    const sync = await syncChannelVerification(env, user, 'bot/check-channels');
    const devCheckRefresh = await syncAndCheckDeviceVerification(env, userId, settings);
    const rewards = await tryCreditVerificationRewards(env.DB, env, userId);
    const updated = (await getUser(env.DB, userId)) || devCheckRefresh.user;
    const effectiveDeviceOk = devCheckRefresh.deviceValid;
    const verifyUrl = resolveVerifyUrl(env, origin, userId);

    if (rewards.referShakesCreditedNow && rewards.referrerId) {
      const sw = rewards.referShakesAmount === 1 ? 'Shake' : 'Shakes';
      await sendMessage(
        env.BOT_TOKEN,
        rewards.referrerId,
        `🎄 <b>New Referral Verified! +${rewards.referShakesAmount} ${sw} added to your tree.</b>\nUID <code>${userId}</code> verified — open the Mini App to shake your gift!`
      );
      await sendPublicLog(
        env.DB,
        env,
        `🤝 <b>Verified Referral Shake Credit</b>\n<blockquote>👤 <b>Referrer:</b> <code>${rewards.referrerId}</code>\n🆕 <b>User:</b> <code>${userId}</code>\n🎁 <b>Credited:</b> +${rewards.referShakesAmount} ${sw}</blockquote>`
      );
    }

    const alertText = !sync.allJoined
      ? `Abhi ${sync.missingCount} channel join karna baaki hai!`
      : rewards.signupCreditedNow
        ? `🎉 Verified! ₹${rewards.signupAmount} Signup Bonus credited!`
        : devCheckRefresh.reverifyRequired
          ? '♻️ Please re-verify Device Shield once to stay active.'
          : effectiveDeviceOk
            ? '✅ Both Channel & Device Shield verified!'
            : '✅ Channels joined! Ab Device Shield Mini App launch karein.';

    await answerCallbackQuery(env.BOT_TOKEN, cb.id, alertText, !sync.allJoined || devCheckRefresh.reverifyRequired);

    if (msgId) {
      await editMessageText(
        env.BOT_TOKEN,
        chatId,
        msgId,
        `🛡️ <b>𝐕𝐞𝐫𝐢𝐟𝐢𝐜𝐚𝐭𝐢𝐨𝐧 𝐆𝐚𝐭𝐞</b>\n\n` +
          `<blockquote>` +
          `1️⃣ <b>Channel Join:</b> ${updated.channel_verified ? '✅ Cleared' : '⏳ Pending'}\n` +
          `2️⃣ <b>Device Shield:</b> ${effectiveDeviceOk ? '✅ Cleared' : devCheckRefresh.reverifyRequired ? '♻️ Re-Verify Required' : '🛡️ Mini App Pending'}` +
          `</blockquote>\n\n` +
          (rewards.signupCreditedNow
            ? `🎉 <b>₹${rewards.signupAmount} Signup Bonus</b> credited to your wallet!`
            : `<i>Min Withdraw: ₹${settings.min_withdraw}</i>`),
        {
          reply_markup: buildVerifyGateInlineKeyboard(
            sync.channels,
            verifyUrl,
            updated.channel_verified === 1,
            effectiveDeviceOk
          ),
        }
      );
    }
    return true;
  }

  if (data === 'user:set_upi') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'awaiting_upi');
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `📲 <b>𝐋𝐢𝐧𝐤 𝐘𝐨𝐮𝐫 𝐔𝐏𝐈 𝐈𝐃</b>\n\nApna valid UPI ID reply mein bhejo (example: <code>name@okaxis</code>):`
    );
    return true;
  }

  if (data === 'user:withdraw_ask') {
    const settings = await getSettings(env.DB, env);
    if (!user.upi_id) {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Pehle UPI ID set karo!', true);
      return true;
    }
    if (user.balance < settings.min_withdraw) {
      await answerCallbackQuery(
        env.BOT_TOKEN,
        cb.id,
        `Minimum withdrawal ₹${settings.min_withdraw} hai.`,
        true
      );
      return true;
    }
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'awaiting_withdraw_amount');
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `💸 <b>𝐄𝐧𝐭𝐞𝐫 𝐖𝐢𝐭𝐡𝐝𝐫𝐚𝐰𝐚𝐥 𝐀𝐦𝐨𝐮𝐧𝐭</b>\n\n` +
        `<blockquote>💵 <b>Available:</b> ₹${user.balance.toFixed(2)}\n🎯 <b>Minimum:</b> ₹${settings.min_withdraw}</blockquote>\n` +
        `Kitna ₹ withdraw karna hai? Amount reply karo:`
    );
    return true;
  }

  return false;
}
