import {
  applyChannelLeavePenalty,
  getActiveForceChannels,
  getAllForceChannels,
  getDefaultLogsGroupId,
  getSettings,
  recordChannelJoinEvent,
  setRawSetting,
  updateForceChannelHealth,
} from '../db';
import {
  escapeHtml,
  getChannelMatchKeys,
  sendMessage,
  sendPublicLog,
} from '../telegram';
import {
  Env,
  ForceChannelRow,
  TelegramChatJoinRequest,
  TelegramChatMemberUpdated,
} from '../types';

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

function normalizeInviteForMatch(link: string | undefined | null): string {
  return String(link || '')
    .trim()
    .toLowerCase()
    .replace(/^http:\/\//, 'https://')
    .replace(/[/?#]+$/, '');
}

function matchForceChannel(
  channels: ForceChannelRow[],
  chatIdStr: string,
  chatUsername?: string,
  inviteLink?: string
): ForceChannelRow | undefined {
  const normInvite = normalizeInviteForMatch(inviteLink);
  return channels.find((ch) => {
    if (ch.chat_id && matchesChannelId(chatIdStr, chatUsername, ch.chat_id)) return true;
    if (matchesChannelId(chatIdStr, chatUsername, ch.channel_id)) return true;
    if (ch.username && matchesChannelId(chatIdStr, chatUsername, `@${ch.username}`)) return true;
    if (normInvite && ch.invite_link && normalizeInviteForMatch(ch.invite_link) === normInvite) {
      return true;
    }
    return false;
  });
}

/**
 * Handles Telegram `my_chat_member` updates (bot promoted/demoted/added/removed
 * in LOGS_GROUP_ID or any configured force-join channel).
 * Also updates D1 `force_channels` health status automatically.
 */
export async function handleMyChatMemberUpdate(
  env: Env,
  event: TelegramChatMemberUpdated | undefined
): Promise<void> {
  try {
    if (!event?.chat) return;
    const chatIdStr = String(event.chat.id);
    const chatTitle = event.chat.title || event.chat.username || chatIdStr;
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

      if (newStatus === 'administrator' || newStatus === 'creator' || newStatus === 'member') {
        const icon = newStatus === 'administrator' || newStatus === 'creator' ? '🛡️' : 'ℹ️';
        await sendPublicLog(
          env.DB,
          env,
          `${icon} <b>𝐋𝐨𝐠𝐬 𝐆𝐫𝐨𝐮𝐩 𝐒𝐭𝐚𝐭𝐮𝐬 𝐔𝐩𝐝𝐚𝐭𝐞𝐝</b>\n` +
            `<blockquote>` +
            `💬 <b>Chat:</b> ${escapeHtml(chatTitle)} (<code>${escapeHtml(chatIdStr)}</code>)\n` +
            `🔄 <b>Role Change:</b> <code>${escapeHtml(oldStatus)}</code> → <b>${escapeHtml(newStatus)}</b>\n` +
            `👤 <b>By UID:</b> <code>${escapeHtml(actorId)}</code>` +
            `</blockquote>`
        );
      }
      return;
    }

    const channels = await getAllForceChannels(env.DB, env);
    const matched = matchForceChannel(
      channels,
      chatIdStr,
      chatUsername,
      event.invite_link?.invite_link
    );

    if (matched) {
      const isBotAdmin = newStatus === 'administrator' || newStatus === 'creator';
      await setRawSetting(env.DB, `fc_status:${matched.channel_id}`, newStatus);
      await setRawSetting(env.DB, `fc_updated:${matched.channel_id}`, String(nowSec));
      await updateForceChannelHealth(env.DB, matched.channel_id, {
        chat_id: chatIdStr,
        username: chatUsername || matched.username || null,
        title: event.chat.title || matched.title || null,
        status: isBotAdmin ? 'ok' : 'missing_bot_admin',
        last_error: isBotAdmin
          ? null
          : `Bot role is "${newStatus}" — promote bot to Admin.`,
      });

      await sendPublicLog(
        env.DB,
        env,
        `📢 <b>Force Channel Bot Status</b>\n` +
          `<blockquote>` +
          `📡 <b>Channel:</b> ${escapeHtml(chatTitle)} (<code>${escapeHtml(chatIdStr)}</code>)\n` +
          `🔄 <b>Role Change:</b> <code>${escapeHtml(oldStatus)}</code> → <b>${escapeHtml(newStatus)}</b>\n` +
          `🩺 <b>Health:</b> ${isBotAdmin ? 'OK' : 'Missing Bot Admin'}\n` +
          `👤 <b>By UID:</b> <code>${escapeHtml(actorId)}</code>` +
          `</blockquote>`
      );
    } else if (newStatus === 'administrator' || newStatus === 'creator') {
      // Helpful diagnostic so admin can copy numeric chat_id for private invite channels
      const hasPendingPrivate = channels.some((c) => c.status === 'needs_chat_id');
      if (hasPendingPrivate) {
        await sendPublicLog(
          env.DB,
          env,
          `ℹ️ <b>Bot Promoted in Channel</b>\n` +
            `<blockquote>` +
            `📡 <b>Chat:</b> ${escapeHtml(chatTitle)}\n` +
            `🆔 <b>Chat ID:</b> <code>${escapeHtml(chatIdStr)}</code>\n` +
            `💡 <i>If this is a private Force Channel, paste this ID in Admin Panel → Force Join Set.</i>` +
            `</blockquote>`
        );
      }
    }
  } catch {
    // Never crash webhook acknowledgment on malformed chat member payloads
  }
}

/**
 * Handles Telegram `chat_join_request` updates for private approval-based channels:
 * - Auto-links numeric `chat_id` onto matching `force_channels` row by `invite_link`.
 * - Records `pending` join request in `channel_join_records`.
 */
export async function handleChatJoinRequestUpdate(
  env: Env,
  event: TelegramChatJoinRequest | undefined
): Promise<void> {
  try {
    if (!event?.chat?.id || !event.from?.id) return;
    if (event.from.is_bot) return;
    const chatIdStr = String(event.chat.id);
    const chatUsername = event.chat.username;
    const reqInvite = event.invite_link?.invite_link;
    const userId = Number(event.from.id);
    if (!Number.isFinite(userId) || userId <= 0) return;

    const channels = await getAllForceChannels(env.DB, env);
    const matched = matchForceChannel(channels, chatIdStr, chatUsername, reqInvite);
    if (!matched) return;

    // Auto-resolve numeric chat_id on private invite-only rows
    if (!matched.chat_id || matched.status === 'needs_chat_id') {
      await updateForceChannelHealth(env.DB, matched.channel_id, {
        chat_id: chatIdStr,
        username: chatUsername || matched.username || null,
        title: event.chat.title || matched.title || null,
        invite_link: matched.invite_link || reqInvite || null,
        status: 'ok',
        last_error: 'Auto-linked via chat_join_request (verify bot admin via Test Force Channels).',
      });
    }

    const keys = Array.from(new Set([...getChannelMatchKeys(matched), chatIdStr.toLowerCase()]));
    await recordChannelJoinEvent(env.DB, keys, userId, 'pending', 'chat_join_request');
  } catch {
    // Non-fatal
  }
}

/**
 * Handles Telegram `chat_member` updates (user joins/leaves/is banned in a tracked
 * force-join channel) to immediately sync `channel_join_records`, `users.channel_verified`,
 * and trigger the idempotent 30-hour leave penalty.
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
    const matchedChannel = matchForceChannel(
      channels,
      chatIdStr,
      chatUsername,
      event.invite_link?.invite_link
    );
    if (!matchedChannel) return;

    // Auto-link chat_id if matched via private invite_link
    if (!matchedChannel.chat_id || matchedChannel.status === 'needs_chat_id') {
      await updateForceChannelHealth(env.DB, matchedChannel.channel_id, {
        chat_id: chatIdStr,
        username: chatUsername || matchedChannel.username || null,
        title: event.chat.title || matchedChannel.title || null,
        invite_link: matchedChannel.invite_link || event.invite_link?.invite_link || null,
        status: 'ok',
        last_error: null,
      });
    }

    const newStatus = event.new_chat_member.status;
    const isJoined =
      newStatus === 'member' ||
      newStatus === 'administrator' ||
      newStatus === 'creator' ||
      (newStatus === 'restricted' && event.new_chat_member.is_member === true);

    const keys = Array.from(
      new Set([...getChannelMatchKeys(matchedChannel), chatIdStr.toLowerCase()])
    );
    await recordChannelJoinEvent(
      env.DB,
      keys,
      memberUserId,
      isJoined ? 'joined' : newStatus === 'kicked' ? 'kicked' : 'left',
      'chat_member'
    );

    if (!isJoined) {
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
