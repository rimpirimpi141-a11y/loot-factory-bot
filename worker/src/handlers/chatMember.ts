import {
  applyChannelLeavePenalty,
  getActiveForceChannels,
  getDefaultLogsGroupId,
  getSettings,
  setRawSetting,
} from '../db';
import { escapeHtml, sendMessage, sendPublicLog } from '../telegram';
import { Env, TelegramChatMemberUpdated } from '../types';

function matchesChannelId(
  chatIdStr: string,
  chatUsername: string | undefined,
  configured: string
): boolean {
  const target = configured.trim().toLowerCase();
  if (!target) return false;
  if (target === chatIdStr.toLowerCase()) return true;
  if (chatUsername) {
    const withAt = `@${chatUsername.toLowerCase()}`;
    if (target === withAt || target === chatUsername.toLowerCase()) return true;
  }
  return false;
}

/**
 * Handles Telegram `my_chat_member` updates (bot promoted/demoted/added/removed
 * in LOGS_GROUP_ID or any configured force-join channel).
 * Strictly null-safe: never throws on missing fields.
 */
export async function handleMyChatMemberUpdate(
  env: Env,
  event: TelegramChatMemberUpdated | undefined
): Promise<void> {
  try {
    if (!event?.chat) return;
    const chatIdStr = String(event.chat.id);
    const chatTitle = escapeHtml(event.chat.title || event.chat.username || chatIdStr);
    const chatUsername = event.chat.username;
    const oldStatus = event.old_chat_member?.status || 'unknown';
    const newStatus = event.new_chat_member?.status || 'unknown';
    const actorId = event.from?.id ? String(event.from.id) : 'system';
    const nowSec = Math.floor(Date.now() / 1000);

    const settings = await getSettings(env.DB, env);
    const logsGroupId = settings.logs_channel_id || getDefaultLogsGroupId(env);
    const isLogsGroup = matchesChannelId(chatIdStr, chatUsername, logsGroupId);

    if (isLogsGroup) {
      await setRawSetting(env.DB, 'logs_bot_status', newStatus);
      await setRawSetting(env.DB, 'logs_bot_updated_at', String(nowSec));

      // Only attempt to post confirmation when bot is present in the group
      if (newStatus === 'administrator' || newStatus === 'creator' || newStatus === 'member') {
        const icon = newStatus === 'administrator' || newStatus === 'creator' ? '🛡️' : 'ℹ️';
        await sendPublicLog(
          env.DB,
          env,
          `${icon} <b>𝐋𝐨𝐠𝐬 𝐆𝐫𝐨𝐮𝐩 𝐒𝐭𝐚𝐭𝐮𝐬 𝐔𝐩𝐝𝐚𝐭𝐞𝐝</b>\n` +
            `<blockquote>` +
            `💬 <b>Chat:</b> ${chatTitle} (<code>${escapeHtml(chatIdStr)}</code>)\n` +
            `🔄 <b>Role Change:</b> <code>${escapeHtml(oldStatus)}</code> → <b>${escapeHtml(newStatus)}</b>\n` +
            `👤 <b>By UID:</b> <code>${escapeHtml(actorId)}</code>` +
            `</blockquote>`
        );
      }
      return;
    }

    // Track status for any configured force-join channel
    const channels = await getActiveForceChannels(env.DB, env);
    const matched = channels.find((ch) =>
      matchesChannelId(chatIdStr, chatUsername, ch.channel_id)
    );

    if (matched) {
      await setRawSetting(env.DB, `fc_status:${matched.channel_id}`, newStatus);
      await setRawSetting(env.DB, `fc_updated:${matched.channel_id}`, String(nowSec));

      await sendPublicLog(
        env.DB,
        env,
        `📢 <b>𝐅𝐨𝐫𝐜𝐞 𝐂𝐡𝐚𝐧𝐧𝐞𝐥 𝐁𝐨𝐭 𝐒𝐭𝐚𝐭𝐮𝐬</b>\n` +
          `<blockquote>` +
          `📡 <b>Channel:</b> ${chatTitle} (<code>${escapeHtml(matched.channel_id)}</code>)\n` +
          `🔄 <b>Role Change:</b> <code>${escapeHtml(oldStatus)}</code> → <b>${escapeHtml(newStatus)}</b>\n` +
          `👤 <b>By UID:</b> <code>${escapeHtml(actorId)}</code>` +
          `</blockquote>`
      );
    }
  } catch {
    // Never crash webhook acknowledgment on malformed chat member payloads
  }
}

/**
 * Handles Telegram `chat_member` updates (user joins/leaves/is banned in a tracked
 * force-join channel) to immediately sync `users.channel_verified` in D1.
 * Strictly null-safe: never throws on missing fields or unknown users.
 */
export async function handleChatMemberUpdate(
  env: Env,
  event: TelegramChatMemberUpdated | undefined
): Promise<void> {
  try {
    if (!event?.chat || !event.new_chat_member?.user?.id) return;
    const memberUserId = Number(event.new_chat_member.user.id);
    if (!Number.isFinite(memberUserId) || memberUserId <= 0) return;
    if (event.new_chat_member.user.is_bot) return;

    const chatIdStr = String(event.chat.id);
    const chatUsername = event.chat.username;
    const channels = await getActiveForceChannels(env.DB, env);
    const isTrackedForceChannel = channels.some((ch) =>
      matchesChannelId(chatIdStr, chatUsername, ch.channel_id)
    );
    if (!isTrackedForceChannel) return;

    const newStatus = event.new_chat_member.status;
    const isJoined =
      newStatus === 'member' ||
      newStatus === 'administrator' ||
      newStatus === 'creator' ||
      newStatus === 'restricted';

    if (!isJoined) {
      // Immediately mark channel_verified = 0 if a user leaves a required channel
      await env.DB.prepare(
        `UPDATE users
         SET channel_verified = 0, updated_at = unixepoch()
         WHERE user_id = ?`
      )
        .bind(memberUserId)
        .run();

      // Apply idempotent 30-hour leave penalty (₹1 deducted once, floored at ₹0)
      const penalty = await applyChannelLeavePenalty(
        env.DB,
        env,
        memberUserId,
        chatIdStr
      );
      if (penalty.applied && penalty.referrerId) {
        const amt = Number(penalty.penaltyAmount || 1);
        const hrs = penalty.hoursSinceJoin ?? 0;
        const nextBal = Number(penalty.newBalance ?? 0);

        await sendMessage(
          env.BOT_TOKEN,
          penalty.referrerId,
          `⚠️ <b>Referral Leave Penalty (-₹${amt.toFixed(2)})</b>\n\n` +
            `<blockquote>` +
            `👤 <b>Referred UID:</b> <code>${memberUserId}</code>\n` +
            `⏱ <b>Left After:</b> ${hrs}h <i>(within 30h rule)</i>\n` +
            `💸 <b>Deducted:</b> <b>-₹${amt.toFixed(2)}</b>\n` +
            `💰 <b>Wallet Balance:</b> ₹${nextBal.toFixed(2)}` +
            `</blockquote>\n` +
            `<i>Balance is safely floored at ₹0.00.</i>`
        );

        await sendPublicLog(
          env.DB,
          env,
          `⚠️ <b>30h Channel Leave Penalty</b>\n` +
            `<blockquote>` +
            `👤 <b>Referrer UID:</b> <code>${penalty.referrerId}</code>\n` +
            `🚪 <b>Referred UID:</b> <code>${memberUserId}</code>\n` +
            `⏱ <b>Elapsed:</b> ${hrs}h\n` +
            `💸 <b>Deducted:</b> -₹${amt.toFixed(2)} (New Bal: ₹${nextBal.toFixed(2)})` +
            `</blockquote>`
        );
      }
    } else if (channels.length === 1) {
      // Fast-path sync when there is a single required channel
      await env.DB.prepare(
        `UPDATE users
         SET channel_verified = 1, updated_at = unixepoch()
         WHERE user_id = ?`
      )
        .bind(memberUserId)
        .run();
    }
  } catch {
    // Non-fatal background sync
  }
}
