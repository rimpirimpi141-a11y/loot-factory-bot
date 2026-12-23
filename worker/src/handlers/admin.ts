import {
  approveWithdrawal,
  deleteForceChannelByRef,
  ensureSchema,
  exportResetBackupSummary,
  forceReverifyAllNonOwners,
  getActiveBroadcastJob,
  getActiveForceChannels,
  getAllForceChannels,
  getActiveGiftCodesSafe,
  getDefaultLogsGroupId,
  getLatestBroadcastJob,
  getOwnerId,
  getRawSetting,
  getSettings,
  getTopReferrers,
  getUser,
  hardResetAllSeasonData,
  isAdmin,
  listUsersSafe,
  parseDeviceMeta,
  payoutLeaderboardPrizes,
  rejectWithdrawalAndRefund,
  setPendingAction,
  updateForceChannelHealth,
  updateSetting,
  upsertForceChannelNormalized,
} from '../db';
import {
  answerCallbackQuery,
  deleteMessage,
  editMessageText,
  escapeHtml,
  inspectForceChannelHealth,
  maskUpi,
  parseForceChannelInput,
  sendMessage,
  sendPublicLog,
} from '../telegram';
import {
  DeviceRow,
  Env,
  ForceChannelRow,
  StyledInlineKeyboardButton,
  TelegramCallbackQuery,
  TelegramMessage,
  UserRow,
  WithdrawalRow,
} from '../types';
import { buildAdminMainInlineKeyboard } from '../ui';
import { createBroadcastJob, processBroadcastTick } from './broadcast';

function adminMainText(): string {
  return (
    `🎄 <b>Santa's Snow Vault • Admin Command Center</b>\n\n` +
    `<i>100% inline D1 control deck — Shake Tree rewards, Top 3 Leaderboard timer &amp; payouts, Gift Codes, resumable Broadcast engine, Device Shield clusters &amp; masked logs.</i>\n\n` +
    `<blockquote>⚡ Every setting change updates D1 and reflects inside the Mini App immediately.</blockquote>`
  );
}

export async function openAdminPanel(
  env: Env,
  chatId: number,
  userId: number
): Promise<void> {
  if (!(await isAdmin(env.DB, env, userId))) {
    await sendMessage(env.BOT_TOKEN, chatId, '⛔ Access Denied. Admins only.');
    return;
  }
  await sendMessage(env.BOT_TOKEN, chatId, adminMainText(), {
    reply_markup: buildAdminMainInlineKeyboard(),
  });
}

async function renderScreen(
  env: Env,
  chatId: number,
  messageId: number | undefined,
  text: string,
  inline_keyboard: StyledInlineKeyboardButton[][]
): Promise<void> {
  if (messageId) {
    await editMessageText(env.BOT_TOKEN, chatId, messageId, text, {
      reply_markup: { inline_keyboard },
    });
  } else {
    await sendMessage(env.BOT_TOKEN, chatId, text, {
      reply_markup: { inline_keyboard },
    });
  }
}

export async function handleAdminTextInput(
  env: Env,
  ctx: ExecutionContext,
  msg: TelegramMessage,
  origin: string
): Promise<boolean> {
  const from = msg.from;
  const text = (msg.text || '').trim();
  const forwardedChat = msg.forward_origin?.chat || msg.forward_from_chat;
  if (!from || (!text && !forwardedChat)) return false;

  const adminUser = await getUser(env.DB, from.id);
  const action = adminUser?.pending_action;
  if (!action || !action.startsWith('adm:')) return false;

  if (!(await isAdmin(env.DB, env, from.id))) {
    await setPendingAction(env.DB, from.id, null);
    return false;
  }

  await setPendingAction(env.DB, from.id, null);

  if (text.toLowerCase() === 'cancel') {
    await sendMessage(env.BOT_TOKEN, msg.chat.id, '❌ Admin input cancelled.', {
      reply_markup: buildAdminMainInlineKeyboard(),
    });
    return true;
  }

  // 2. Search User by ID
  if (action === 'adm:search_user') {
    const uid = Number(text);
    const target = Number.isFinite(uid) ? await getUser(env.DB, uid) : null;
    if (!target) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, `❌ User <code>${escapeHtml(text)}</code> not found.`);
      return true;
    }
    await sendUserDetailCard(env, msg.chat.id, undefined, target);
    return true;
  }

  // 2b. Adjust Balance (+/-)
  if (action.startsWith('adm:adj_bal:')) {
    const targetUid = Number(action.split(':')[2]);
    const delta = Number(text);
    if (!Number.isFinite(delta) || delta === 0) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⚠️ Invalid amount. Example: +50 or -10');
      return true;
    }
    await env.DB.prepare(
      'UPDATE users SET balance = MAX(0, balance + ?), updated_at = unixepoch() WHERE user_id = ?'
    )
      .bind(delta, targetUid)
      .run();
    const updated = await getUser(env.DB, targetUid);
    if (updated) {
      await sendUserDetailCard(env, msg.chat.id, undefined, updated);
    }
    return true;
  }

  // 3. Add Admin
  if (action === 'adm:add_admin') {
    const newId = Number(text);
    if (!Number.isFinite(newId) || newId <= 0) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⚠️ Valid numeric Telegram User ID bhejein.');
      return true;
    }
    await env.DB.prepare(
      `INSERT OR IGNORE INTO admins (user_id, added_by, role, created_at)
       VALUES (?, ?, 'admin', unixepoch())`
    )
      .bind(newId, from.id)
      .run();
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ User <code>${newId}</code> added to Admins.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 3b. Remove Admin
  if (action === 'adm:rem_admin') {
    const remId = Number(text);
    if (remId === getOwnerId(env)) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⛔ Primary Owner cannot be removed.');
      return true;
    }
    await env.DB.prepare('DELETE FROM admins WHERE user_id = ?').bind(remId).run();
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🗑️ Admin <code>${remId}</code> removed.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 4. Broadcast Start Draft -> Launches resumable D1 job immediately
  if (action === 'adm:broadcast_draft') {
    const job = await createBroadcastJob(env.DB, from.id, text);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🚀 <b>𝐁𝐫𝐨𝐚𝐝𝐜𝐚𝐬𝐭 𝐋𝐚𝐮𝐧𝐜𝐡𝐞𝐝 (#${job.id})</b>\n\n` +
        `<blockquote>` +
        `👥 <b>Total Queued:</b> ${job.total_users}\n` +
        `📍 <b>Cursor:</b> <code>last_user_id = 0</code>\n` +
        `⚡ <b>Engine:</b> Chunked 25/tick + 429 Backoff + Self-Chaining` +
        `</blockquote>`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '📊 Delivery Report', callback_data: 'adm:bc_report', style: 'primary' },
              { text: '⏸️ Pause', callback_data: 'adm:bc_pause', style: 'danger' },
            ],
            [{ text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' }],
          ],
        },
      }
    );

    ctx.waitUntil(processBroadcastTick(env, ctx, origin, job.id));
    return true;
  }

  // 6. Add Force-Join Channel (universal: -100..., @username, https://t.me/..., https://t.me/+..., or forwarded post)
  if (action === 'adm:add_channel') {
    const fwdChatId = forwardedChat?.id ? String(forwardedChat.id) : null;
    const rawCandidate =
      text ||
      (fwdChatId
        ? `${fwdChatId}${forwardedChat?.username ? ` | @${forwardedChat.username}` : ''}`
        : '');
    const parsed = parseForceChannelInput(rawCandidate);
    if (!parsed.ok) {
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `⚠️ <b>Invalid Channel Format</b>\n\n${escapeHtml(parsed.error)}\n\n` +
          `Examples:\n` +
          `• <code>@mychannel</code>\n` +
          `• <code>https://t.me/mychannel</code>\n` +
          `• <code>-1001234567890</code>\n` +
          `• <code>-1001234567890 | https://t.me/+AbCdEf</code>\n` +
          `• <code>https://t.me/+AbCdEf</code> <i>(bot will ask for -100... chat_id next)</i>`
      );
      return true;
    }

    // Private invite link entered WITHOUT numeric chat_id -> save as needs_chat_id and prompt immediately
    if (parsed.isPrivateInviteOnly && !fwdChatId) {
      await upsertForceChannelNormalized(env.DB, {
        channel_id: parsed.canonicalKey,
        chat_id: null,
        username: null,
        title: 'Private Channel',
        invite_link: parsed.inviteLink,
        status: 'needs_chat_id',
        last_error: 'Private invite link needs numeric -100... chat_id to verify membership.',
      });
      await setPendingAction(
        env.DB,
        from.id,
        `adm:add_channel_chat_id:${parsed.canonicalKey}`
      );
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `⚠️ <b>Private Invite Link Saved — Needs Chat ID</b>\n\n` +
          `<blockquote>🔗 <b>Invite:</b> <code>${escapeHtml(parsed.inviteLink)}</code>\n🩺 <b>Status:</b> Needs Chat ID</blockquote>\n\n` +
          `To make verification 100% strict (unbypassable), reply with the channel's numeric <b><code>-100...</code></b> chat ID — <i>or simply forward any post from that channel!</i>\n\n` +
          `<i>Type <code>skip</code> to leave pending (will auto-link on join request or can be added later).</i>`
      );
      return true;
    }

    const effectiveChatId = parsed.chatId || fwdChatId;
    const tempRow: ForceChannelRow = {
      channel_id: effectiveChatId || (parsed.username ? `@${parsed.username}` : parsed.canonicalKey),
      chat_id: effectiveChatId,
      username: parsed.username || forwardedChat?.username || null,
      title: forwardedChat?.title || (parsed.username ? `@${parsed.username}` : parsed.canonicalKey),
      invite_link: parsed.inviteLink,
      is_active: 1,
    };

    const health = await inspectForceChannelHealth(env.BOT_TOKEN, tempRow);
    const finalChannelId = health.chatId || tempRow.channel_id;
    const finalTitle = health.title || tempRow.title;
    const finalInvite = parsed.inviteLink || health.inviteLink;

    await upsertForceChannelNormalized(env.DB, {
      channel_id: finalChannelId,
      chat_id: health.chatId || effectiveChatId,
      username: health.username || tempRow.username,
      title: finalTitle,
      invite_link: finalInvite,
      status: health.status,
      last_error: health.healthy ? null : health.reason,
    });

    const badge =
      health.status === 'ok'
        ? '✅ OK (Bot is Admin)'
        : health.status === 'missing_bot_admin'
          ? '⚠️ Missing Bot Admin'
          : health.status === 'needs_chat_id'
            ? '❌ Needs Chat ID'
            : '❌ Error';

    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `📢 <b>Force-Join Channel Saved</b>\n\n` +
        `<blockquote>` +
        `🏷️ <b>Title:</b> ${escapeHtml(finalTitle)}\n` +
        `🆔 <b>Chat ID:</b> <code>${escapeHtml(health.chatId || effectiveChatId || 'unknown')}</code>\n` +
        `👤 <b>Username:</b> ${health.username ? `@${escapeHtml(health.username)}` : '<i>Private</i>'}\n` +
        `🔗 <b>Join URL:</b> ${finalInvite ? `<code>${escapeHtml(finalInvite)}</code>` : '<i>None</i>'}\n` +
        `🩺 <b>Health:</b> <b>${badge}</b>\n` +
        `💬 <b>Detail:</b> ${escapeHtml(health.reason)}` +
        `</blockquote>`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 6a. Second step for private invite-only channel: attach numeric -100... chat_id (or forwarded post)
  if (action.startsWith('adm:add_channel_chat_id:')) {
    const pendingKey = action.slice('adm:add_channel_chat_id:'.length).trim();
    if (text.toLowerCase() === 'skip') {
      await setPendingAction(env.DB, from.id, null);
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `⏸ Kept <code>${escapeHtml(pendingKey)}</code> as <b>Needs Chat ID</b>. Verification will fail closed until a numeric chat ID is linked.`,
        { reply_markup: buildAdminMainInlineKeyboard() }
      );
      return true;
    }

    const fwdChatId = forwardedChat?.id ? String(forwardedChat.id) : null;
    const numericId = fwdChatId || (/^-\d{5,}$/.test(text) ? text : null);
    if (!numericId) {
      await setPendingAction(env.DB, from.id, action);
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        '⚠️ Send a valid numeric chat ID like <code>-1001234567890</code>, forward any post from the channel, or type <code>skip</code>.'
      );
      return true;
    }

    const existing = await env.DB.prepare(
      'SELECT * FROM force_channels WHERE channel_id = ?'
    )
      .bind(pendingKey)
      .first<ForceChannelRow>();

    const tempRow: ForceChannelRow = {
      channel_id: numericId,
      chat_id: numericId,
      username: forwardedChat?.username || existing?.username || null,
      title: forwardedChat?.title || existing?.title || 'Private Channel',
      invite_link: existing?.invite_link || pendingKey,
      is_active: 1,
    };

    const health = await inspectForceChannelHealth(env.BOT_TOKEN, tempRow);
    const finalChannelId = health.chatId || numericId;

    await upsertForceChannelNormalized(env.DB, {
      channel_id: finalChannelId,
      replace_channel_id: pendingKey,
      chat_id: health.chatId || numericId,
      username: health.username || tempRow.username,
      title: health.title || tempRow.title,
      invite_link: existing?.invite_link || health.inviteLink || pendingKey,
      status: health.status,
      last_error: health.healthy ? null : health.reason,
    });

    const badge =
      health.status === 'ok'
        ? '✅ OK (Bot is Admin)'
        : health.status === 'missing_bot_admin'
          ? '⚠️ Missing Bot Admin'
          : '❌ Error';

    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🔗 <b>Private Channel Linked!</b>\n\n` +
        `<blockquote>` +
        `🏷️ <b>Title:</b> ${escapeHtml(health.title || tempRow.title)}\n` +
        `🆔 <b>Chat ID:</b> <code>${escapeHtml(finalChannelId)}</code>\n` +
        `🔗 <b>Invite:</b> <code>${escapeHtml(existing?.invite_link || pendingKey)}</code>\n` +
        `🩺 <b>Health:</b> <b>${badge}</b>\n` +
        `💬 <b>Detail:</b> ${escapeHtml(health.reason)}` +
        `</blockquote>`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 6b. Remove Force-Join Channel
  if (action === 'adm:rem_channel') {
    const deleted = await deleteForceChannelByRef(env.DB, text);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      deleted > 0
        ? `🗑️ Removed channel: <code>${escapeHtml(text)}</code>`
        : `⚠️ No matching channel found for <code>${escapeHtml(text)}</code>`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 7. Set Logs Channel ID
  if (action === 'adm:set_logs_channel') {
    await updateSetting(env.DB, 'logs_channel_id', text);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ Logs Group ID updated to <code>${escapeHtml(text)}</code>`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 8. Set Rates (signup_bonus, refer_bonus, min_withdraw)
  if (
    action === 'adm:rate_signup' ||
    action === 'adm:rate_refer' ||
    action === 'adm:rate_min_wd'
  ) {
    const val = Number(text);
    if (!Number.isFinite(val) || val < 0) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⚠️ Enter a valid non-negative number.');
      return true;
    }
    const key =
      action === 'adm:rate_signup'
        ? 'signup_bonus'
        : action === 'adm:rate_refer'
          ? 'refer_bonus'
          : 'min_withdraw';
    await updateSetting(env.DB, key, val);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ Updated <b>${key}</b> to <b>₹${val}</b>.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 8b. Christmas Tree Shake Settings (Text Inputs)
  if (action === 'adm:shake_min') {
    const val = Math.round(Number(text) * 100) / 100;
    if (!Number.isFinite(val) || val < 0.5) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⚠️ Enter a valid number >= 0.5 (e.g. 3).');
      return true;
    }
    const cur = await getSettings(env.DB, env);
    await updateSetting(env.DB, 'min_shake_reward', val);
    if (cur.max_shake_reward < val) {
      await updateSetting(env.DB, 'max_shake_reward', val);
    }
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ Min Shake Reward updated to <b>₹${val}</b> (strictly enforced on server).`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  if (action === 'adm:shake_max') {
    const val = Math.round(Number(text) * 100) / 100;
    const cur = await getSettings(env.DB, env);
    if (!Number.isFinite(val) || val < cur.min_shake_reward) {
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `⚠️ Max Shake Reward must be >= current Min Shake Reward (₹${cur.min_shake_reward}).`
      );
      return true;
    }
    await updateSetting(env.DB, 'max_shake_reward', val);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ Max Shake Reward updated to <b>₹${val}</b>.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  if (action === 'adm:shake_daily') {
    const val = Math.trunc(Number(text));
    if (!Number.isFinite(val) || val < 1 || val > 3) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⚠️ Daily Bonus Shakes must be between 1 and 3.');
      return true;
    }
    await updateSetting(env.DB, 'daily_bonus_shakes', val);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ Daily Bonus Shakes set to <b>${val}</b> shake${val === 1 ? '' : 's'}/day.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  if (action === 'adm:shake_refer') {
    const val = Math.trunc(Number(text));
    if (!Number.isFinite(val) || val < 0 || val > 20) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⚠️ Enter a valid integer (0–20) for Per-Refer Shakes.');
      return true;
    }
    await updateSetting(env.DB, 'refer_shakes', val);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ Per-Refer Shakes updated to <b>+${val}</b> shake${val === 1 ? '' : 's'} per verified friend.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  if (action === 'adm:brand_name') {
    const clean = text.slice(0, 48).trim();
    if (!clean) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⚠️ Brand name cannot be empty.');
      return true;
    }
    await updateSetting(env.DB, 'bot_brand_name', clean);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ Brand name updated to <b>${escapeHtml(clean)}</b>.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 8c. Leaderboard Settings Text Inputs (custom timer + prize amounts)
  if (action === 'adm:lb_custom_end') {
    let ts = 0;
    if (/^\d{9,12}$/.test(text)) {
      ts = Math.trunc(Number(text));
    } else {
      const parsed = Date.parse(text.includes('T') ? text : text.replace(' ', 'T') + (text.endsWith('Z') ? '' : 'Z'));
      if (Number.isFinite(parsed)) ts = Math.floor(parsed / 1000);
    }
    if (!ts || ts <= Math.floor(Date.now() / 1000)) {
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        '⚠️ Enter a future UTC timestamp (<code>2026-12-31 18:00</code>) or Unix seconds.'
      );
      return true;
    }
    await updateSetting(env.DB, 'leaderboard_end_at', ts);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ Leaderboard timer set to <code>${new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 16)} UTC</code>.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  if (
    action === 'adm:lb_prize_1' ||
    action === 'adm:lb_prize_2' ||
    action === 'adm:lb_prize_3' ||
    action === 'adm:lb_prize_4_10'
  ) {
    const val = Math.round(Number(text) * 100) / 100;
    if (!Number.isFinite(val) || val < 0) {
      await sendMessage(env.BOT_TOKEN, msg.chat.id, '⚠️ Enter a valid non-negative prize amount (₹).');
      return true;
    }
    const key =
      action === 'adm:lb_prize_1'
        ? 'lb_prize_1'
        : action === 'adm:lb_prize_2'
          ? 'lb_prize_2'
          : action === 'adm:lb_prize_3'
            ? 'lb_prize_3'
            : 'lb_prize_4_10';
    await updateSetting(env.DB, key, val);
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `✅ Updated <b>${key.replace(/_/g, ' ')}</b> to <b>₹${val}</b>.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 9. Flag / Reset Device by hash prefix or UID
  if (action === 'adm:reset_device') {
    const uid = Number(text);
    if (Number.isFinite(uid) && uid > 0) {
      await env.DB.prepare(
        'UPDATE users SET device_verified = 0, device_hash = NULL, updated_at = unixepoch() WHERE user_id = ?'
      )
        .bind(uid)
        .run();
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        `🔄 Device link reset for UID <code>${uid}</code>.`,
        { reply_markup: buildAdminMainInlineKeyboard() }
      );
      return true;
    }
    await env.DB.prepare(
      'UPDATE users SET device_verified = 0, device_hash = NULL WHERE device_hash LIKE ?'
    )
      .bind(`${text}%`)
      .run();
    await env.DB.prepare('DELETE FROM devices WHERE device_hash LIKE ?')
      .bind(`${text}%`)
      .run();
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🔄 Device cluster cleared for hash <code>${escapeHtml(text)}</code>.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 10. Create Gift Code (format: CODE AMOUNT MAX_USES [EXPIRY_HOURS])
  if (action === 'adm:create_gift') {
    const parts = text.split(/\s+/);
    const code = (parts[0] || '').toUpperCase().replace(/[^A-Z0-9_\-]/g, '');
    const amount = Math.round(Number(parts[1]) * 100) / 100;
    const maxUses = Math.max(1, Math.trunc(Number(parts[2] || 1)));
    const expiryHours = parts[3] !== undefined ? Number(parts[3]) : 0;
    if (!code || !Number.isFinite(amount) || amount <= 0) {
      await sendMessage(
        env.BOT_TOKEN,
        msg.chat.id,
        '⚠️ Format: <code>SNOW50 10 25 24</code>\n<i>(CODE AMOUNT MAX_CLAIMS [EXPIRY_HOURS, optional])</i>'
      );
      return true;
    }
    const expiresAt =
      Number.isFinite(expiryHours) && expiryHours > 0
        ? Math.floor(Date.now() / 1000) + Math.round(expiryHours * 3600)
        : 0;
    await env.DB.prepare(
      `INSERT INTO gift_codes (code, amount, max_uses, used_count, expires_at, is_active, created_by, created_at)
       VALUES (?, ?, ?, 0, ?, 1, ?, unixepoch())
       ON CONFLICT(code) DO UPDATE SET
         amount = excluded.amount,
         max_uses = excluded.max_uses,
         expires_at = excluded.expires_at,
         is_active = 1`
    )
      .bind(code, amount, maxUses, expiresAt, from.id)
      .run();
    const expLabel = expiresAt > 0
      ? ` · expires in ${expiryHours}h`
      : ' · no expiry';
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🎁 Gift Code <code>${escapeHtml(code)}</code> created!\n<blockquote>💰 ₹${amount} × <b>${maxUses}</b> claims${expLabel}</blockquote>`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  // 10b. Disable Gift Code
  if (action === 'adm:disable_gift') {
    await env.DB.prepare('UPDATE gift_codes SET is_active = 0 WHERE code = ?')
      .bind(text.toUpperCase())
      .run();
    await sendMessage(
      env.BOT_TOKEN,
      msg.chat.id,
      `🚫 Disabled Gift Code <code>${escapeHtml(text.toUpperCase())}</code>.`,
      { reply_markup: buildAdminMainInlineKeyboard() }
    );
    return true;
  }

  return false;
}

async function sendUserDetailCard(
  env: Env,
  chatId: number,
  msgId: number | undefined,
  u: UserRow
) {
  const txt =
    `👤 <b>𝐔𝐬𝐞𝐫 𝐑𝐞𝐜𝐨𝐫𝐝</b>\n\n` +
    `<blockquote>` +
    `🆔 <b>UID:</b> <code>${u.user_id}</code>\n` +
    `🏷️ <b>Username:</b> ${u.username ? `@${escapeHtml(u.username)}` : '<i>None</i>'}\n` +
    `💰 <b>Balance:</b> <b>₹${u.balance.toFixed(2)}</b>\n` +
    `📈 <b>Total Earned:</b> ₹${u.total_earned.toFixed(2)}\n` +
    `🏦 <b>Withdrawn:</b> ₹${u.total_withdrawn.toFixed(2)}\n` +
    `👥 <b>Referrals:</b> ${u.referral_count}\n` +
    `🎁 <b>Shakes Ready:</b> ${u.shakes_balance} | 🎄 <b>Opened:</b> ${u.total_shakes_used}\n` +
    `📢 <b>Channel:</b> ${u.channel_verified ? '✅' : '❌'} | 🛡️ <b>Device:</b> ${u.device_verified ? '✅' : '❌'}\n` +
    `📲 <b>UPI:</b> ${u.upi_id ? `<code>${escapeHtml(u.upi_id)}</code>` : '<i>None</i>'}\n` +
    `🔑 <b>Device Hash:</b> ${u.device_hash ? `<code>${u.device_hash.slice(0, 14)}...</code>` : '<i>None</i>'}\n` +
    `🚫 <b>Banned:</b> ${u.is_banned ? 'YES' : 'NO'}` +
    `</blockquote>`;

  await renderScreen(env, chatId, msgId, txt, [
    [
      { text: '💰 Adjust Balance (+/-)', callback_data: `adm:u_bal:${u.user_id}`, style: 'primary' },
      {
        text: u.is_banned ? '✅ Unban User' : '🚫 Ban User',
        callback_data: `adm:u_ban:${u.user_id}`,
        style: u.is_banned ? 'success' : 'danger',
      },
    ],
    [
      {
        text: '🔄 Reset Device Sync',
        callback_data: `adm:u_reset_dev:${u.user_id}`,
        style: 'danger',
      },
      { text: '« Back', callback_data: 'adm:users:0', style: 'primary' },
    ],
    [{ text: '✖ Close', callback_data: 'adm:close', style: 'primary' }],
  ]);
}

export async function handleAdminCallback(
  env: Env,
  ctx: ExecutionContext,
  cb: TelegramCallbackQuery,
  origin: string
): Promise<boolean> {
  const data = cb.data || '';
  if (!data.startsWith('adm:')) return false;

  const userId = cb.from.id;
  if (!(await isAdmin(env.DB, env, userId))) {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id, '⛔ Admins only.', true);
    return true;
  }

  const chatId = cb.message?.chat.id || userId;
  const msgId = cb.message?.message_id;

  // Main Menu
  if (data === 'adm:main') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await renderScreen(env, chatId, msgId, adminMainText(), buildAdminMainInlineKeyboard().inline_keyboard);
    return true;
  }

  // Strictly Inline Close (NEVER overwrites or hijacks the user's bottom reply keyboard)
  if (data === 'adm:close' || data === 'adm:exit_to_user') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Panel closed');
    if (msgId) {
      const del = await deleteMessage(env.BOT_TOKEN, chatId, msgId);
      if (!del.ok) {
        await editMessageText(
          env.BOT_TOKEN,
          chatId,
          msgId,
          '<i>Admin panel closed. Send /admin anytime to reopen.</i>'
        );
      }
    }
    return true;
  }

  // 1. Pending Payouts
  if (data.startsWith('adm:payouts:')) {
    const offset = Math.max(0, Number(data.split(':')[2] || 0));
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);

    const rows = await env.DB.prepare(
      `SELECT * FROM withdrawals WHERE status = 'pending' ORDER BY id ASC LIMIT 1 OFFSET ?`
    )
      .bind(offset)
      .all<WithdrawalRow>();
    const totalRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM withdrawals WHERE status = 'pending'`
    ).first<{ cnt: number }>();
    const total = Number(totalRow?.cnt ?? 0);
    const wd = rows.results?.[0];

    if (!wd) {
      await renderScreen(
        env,
        chatId,
        msgId,
        `💸 <b>𝐏𝐞𝐧𝐝𝐢𝐧𝐠 𝐏𝐚𝐲𝐨𝐮𝐭𝐬 (0)</b>\n\n<i>Queue bilkul clean hai — koi pending withdrawal nahi hai.</i>`,
        [[{ text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' }]]
      );
      return true;
    }

    const txt =
      `💸 <b>𝐏𝐞𝐧𝐝𝐢𝐧𝐠 𝐏𝐚𝐲𝐨𝐮𝐭 #${wd.id}</b> (${offset + 1}/${total})\n\n` +
      `<blockquote>` +
      `🆔 <b>UID:</b> <code>${wd.user_id}</code>\n` +
      `💵 <b>Amount:</b> <b>₹${wd.amount.toFixed(2)}</b>\n` +
      `📲 <b>UPI ID:</b> <code>${escapeHtml(wd.upi_id)}</code>` +
      `</blockquote>`;

    const navRow: StyledInlineKeyboardButton[] = [];
    if (offset > 0) {
      navRow.push({ text: '◀️ Prev', callback_data: `adm:payouts:${offset - 1}`, style: 'primary' });
    }
    if (offset + 1 < total) {
      navRow.push({ text: 'Next ▶️', callback_data: `adm:payouts:${offset + 1}`, style: 'primary' });
    }

    const kb: StyledInlineKeyboardButton[][] = [
      [
        { text: '✅ Approve & Pay', callback_data: `adm:wd_ok:${wd.id}`, style: 'success' },
        { text: '❌ Reject & Refund', callback_data: `adm:wd_rej:${wd.id}`, style: 'danger' },
      ],
    ];
    if (navRow.length > 0) kb.push(navRow);
    kb.push([{ text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' }]);

    await renderScreen(env, chatId, msgId, txt, kb);
    return true;
  }

  if (data.startsWith('adm:wd_ok:')) {
    const wdId = Number(data.split(':')[2]);
    const res = await approveWithdrawal(env.DB, wdId, userId);
    if (!res.ok || !res.row) {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Already processed.', true);
      return true;
    }
    await answerCallbackQuery(env.BOT_TOKEN, cb.id, `Payout #${wdId} Approved!`);
    await sendMessage(
      env.BOT_TOKEN,
      res.row.user_id,
      `✅ <b>𝐏𝐚𝐲𝐨𝐮𝐭 𝐒𝐞𝐭𝐭𝐥𝐞𝐝 (#${wdId})!</b>\n\n` +
        `<i>Boom! Aapka UPI payout process ho chuka hai!</i>\n\n` +
        `<blockquote>💵 <b>Amount Sent:</b> <b>₹${res.row.amount.toFixed(2)}</b>\n📲 <b>UPI ID:</b> <code>${escapeHtml(res.row.upi_id)}</code></blockquote>`
    );
    await sendPublicLog(
      env.DB,
      env,
      `✅ <b>𝐖𝐢𝐭𝐡𝐝𝐫𝐚𝐰𝐚𝐥 𝐀𝐩𝐩𝐫𝐨𝐯𝐞𝐝 (#${wdId})</b>\n` +
        `<blockquote>🆔 <b>UID:</b> <code>${res.row.user_id}</code>\n💵 <b>Amount:</b> ₹${res.row.amount.toFixed(2)}\n📲 <b>UPI:</b> <code>${escapeHtml(maskUpi(res.row.upi_id))}</code>\n📌 <b>Status:</b> Paid</blockquote>`
    );
    await renderScreen(
      env,
      chatId,
      msgId,
      `✅ <b>Payout #${wdId} Settled</b>\n\n<blockquote>💵 ₹${res.row.amount.toFixed(2)} marked <b>PAID</b> for UID <code>${res.row.user_id}</code>.</blockquote>`,
      [
        [
          { text: '📋 View Queue', callback_data: 'adm:payouts:0', style: 'primary' },
          { text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' },
        ],
      ]
    );
    return true;
  }

  if (data.startsWith('adm:wd_rej:')) {
    const wdId = Number(data.split(':')[2]);
    const res = await rejectWithdrawalAndRefund(env.DB, wdId, userId);
    if (!res.ok || !res.row) {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Already processed.', true);
      return true;
    }
    await answerCallbackQuery(env.BOT_TOKEN, cb.id, `Payout #${wdId} Rejected & Refunded`);
    await sendMessage(
      env.BOT_TOKEN,
      res.row.user_id,
      `↩️ <b>𝐏𝐚𝐲𝐨𝐮𝐭 𝐑𝐞𝐣𝐞𝐜𝐭𝐞𝐝 &amp; 𝐑𝐞𝐟𝐮𝐧𝐝𝐞𝐝 (#${wdId})</b>\n\n` +
        `<blockquote>💰 <b>Refunded to Wallet:</b> <b>₹${res.row.amount.toFixed(2)}</b>\n📲 <b>UPI ID:</b> <code>${escapeHtml(res.row.upi_id)}</code></blockquote>\n` +
        `<i>Check your UPI details and submit a fresh request anytime.</i>`
    );
    await sendPublicLog(
      env.DB,
      env,
      `↩️ <b>𝐖𝐢𝐭𝐡𝐝𝐫𝐚𝐰𝐚𝐥 𝐑𝐞𝐣𝐞𝐜𝐭𝐞𝐝 &amp; 𝐑𝐞𝐟𝐮𝐧𝐝𝐞𝐝 (#${wdId})</b>\n` +
        `<blockquote>🆔 <b>UID:</b> <code>${res.row.user_id}</code>\n💵 <b>Amount:</b> ₹${res.row.amount.toFixed(2)}\n📲 <b>UPI:</b> <code>${escapeHtml(maskUpi(res.row.upi_id))}</code>\n📌 <b>Status:</b> Refunded</blockquote>`
    );
    await renderScreen(
      env,
      chatId,
      msgId,
      `↩️ <b>Payout #${wdId} Rejected &amp; Refunded</b>\n\n<blockquote>💰 ₹${res.row.amount.toFixed(2)} restored to UID <code>${res.row.user_id}</code>.</blockquote>`,
      [
        [
          { text: '📋 View Queue', callback_data: 'adm:payouts:0', style: 'primary' },
          { text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' },
        ],
      ]
    );
    return true;
  }

  // 2. User List (Full User Data)
  if (data.startsWith('adm:users:')) {
    const page = Math.max(0, Number(data.split(':')[2] || 0));
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    const limit = 5;
    const users = await listUsersSafe(env.DB, limit, page * limit);

    const lines = users.map(
      (u) =>
        `• <code>${u.user_id}</code> | ₹${u.balance.toFixed(1)} | Ref:${u.referral_count} | ${u.device_verified ? '🛡️' : '⏳'}${u.is_banned ? '🚫' : ''}`
    );

    const kb: StyledInlineKeyboardButton[][] = users.map((u) => [
      {
        text: `Inspect ${u.user_id} (₹${u.balance.toFixed(1)})`,
        callback_data: `adm:u_view:${u.user_id}`,
        style: 'primary',
      },
    ]);
    kb.push([
      { text: '🔍 Search by ID', callback_data: 'adm:u_search', style: 'success' },
      ...(page > 0 ? [{ text: '◀️ Prev', callback_data: `adm:users:${page - 1}`, style: 'primary' as const }] : []),
      ...(users.length === limit ? [{ text: 'Next ▶️', callback_data: `adm:users:${page + 1}`, style: 'primary' as const }] : []),
    ]);
    kb.push([{ text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' }]);

    await renderScreen(
      env,
      chatId,
      msgId,
      `👥 <b>𝐔𝐬𝐞𝐫 𝐋𝐢𝐬𝐭 (Page ${page + 1})</b>\n\n` + (lines.join('\n') || '<i>No users found.</i>'),
      kb
    );
    return true;
  }

  if (data.startsWith('adm:u_view:')) {
    const uid = Number(data.split(':')[2]);
    const u = await getUser(env.DB, uid);
    if (!u) {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'User not found', true);
      return true;
    }
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await sendUserDetailCard(env, chatId, msgId, u);
    return true;
  }

  if (data === 'adm:u_search') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:search_user');
    await sendMessage(env.BOT_TOKEN, chatId, '🔍 Reply with the User ID (`UID`) to inspect:');
    return true;
  }

  if (data.startsWith('adm:u_bal:')) {
    const targetUid = Number(data.split(':')[2]);
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, `adm:adj_bal:${targetUid}`);
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `💰 Reply with adjustment amount for <code>${targetUid}</code> (e.g. <code>+25</code> or <code>-10</code>):`
    );
    return true;
  }

  if (data.startsWith('adm:u_ban:')) {
    const targetUid = Number(data.split(':')[2]);
    const target = await getUser(env.DB, targetUid);
    if (!target) return true;
    const nextBan = target.is_banned ? 0 : 1;
    await env.DB.prepare('UPDATE users SET is_banned = ?, updated_at = unixepoch() WHERE user_id = ?')
      .bind(nextBan, targetUid)
      .run();
    await answerCallbackQuery(
      env.BOT_TOKEN,
      cb.id,
      nextBan ? 'User Banned' : 'User Unbanned'
    );
    const updated = await getUser(env.DB, targetUid);
    if (updated) await sendUserDetailCard(env, chatId, msgId, updated);
    return true;
  }

  if (data.startsWith('adm:u_reset_dev:')) {
    const targetUid = Number(data.split(':')[2]);
    await env.DB.prepare(
      `UPDATE users
       SET device_verified = 0,
           device_hash = NULL,
           updated_at = unixepoch()
       WHERE user_id = ?`
    )
      .bind(targetUid)
      .run();
    await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Device sync reset!');
    const updated = await getUser(env.DB, targetUid);
    if (updated) await sendUserDetailCard(env, chatId, msgId, updated);
    return true;
  }

  // 3. Manage Admin
  if (data === 'adm:admins') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    const list = await env.DB.prepare('SELECT user_id, role FROM admins ORDER BY created_at ASC').all<{
      user_id: number;
      role: string;
    }>();
    const rowsText = (list.results || [])
      .map((a) => `• <code>${a.user_id}</code> (${escapeHtml(a.role)})`)
      .join('\n');

    await renderScreen(
      env,
      chatId,
      msgId,
      `👮 <b>𝐌𝐚𝐧𝐚𝐠𝐞 𝐀𝐝𝐦𝐢𝐧𝐬</b>\n\n<blockquote>${rowsText || 'Owner only'}</blockquote>`,
      [
        [
          { text: '➕ Add Admin', callback_data: 'adm:add_admin_ask', style: 'success' },
          { text: '➖ Remove Admin', callback_data: 'adm:rem_admin_ask', style: 'danger' },
        ],
        [{ text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' }],
      ]
    );
    return true;
  }

  if (data === 'adm:add_admin_ask') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:add_admin');
    await sendMessage(env.BOT_TOKEN, chatId, '➕ Reply with Telegram User ID to grant Admin access:');
    return true;
  }

  if (data === 'adm:rem_admin_ask') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:rem_admin');
    await sendMessage(env.BOT_TOKEN, chatId, '➖ Reply with Admin User ID to revoke:');
    return true;
  }

  // 4. Broadcast [Resumable D1 Cursor Delivery Engine]
  if (
    data === 'adm:broadcast' ||
    data === 'adm:bc_report' ||
    data === 'adm:bc_pause' ||
    data === 'adm:bc_resume' ||
    data === 'adm:bc_cancel' ||
    data === 'adm:bc_tick'
  ) {
    let statusNote = '';
    if (data === 'adm:bc_pause') {
      await env.DB.prepare(
        `UPDATE broadcast_jobs SET status = 'paused', updated_at = unixepoch() WHERE status = 'running'`
      ).run();
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, '⏸️ Broadcast Paused');
      statusNote = '\n<i>Job paused. Tap Resume anytime to continue from saved cursor.</i>';
    } else if (data === 'adm:bc_resume') {
      const paused = await env.DB.prepare(
        `SELECT id FROM broadcast_jobs WHERE status = 'paused' ORDER BY id DESC LIMIT 1`
      ).first<{ id: number }>();
      if (!paused) {
        await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'No paused broadcast job.', true);
      } else {
        await env.DB.prepare(
          `UPDATE broadcast_jobs SET status = 'running', next_retry_at = 0, updated_at = unixepoch() WHERE id = ?`
        )
          .bind(paused.id)
          .run();
        ctx.waitUntil(processBroadcastTick(env, ctx, origin, paused.id));
        await answerCallbackQuery(env.BOT_TOKEN, cb.id, `▶️ Resumed Job #${paused.id}`);
        statusNote = `\n<i>Resumed Job #${paused.id} — sending next batch now.</i>`;
      }
    } else if (data === 'adm:bc_tick') {
      const active = await env.DB.prepare(
        `SELECT id FROM broadcast_jobs WHERE status = 'running' ORDER BY id DESC LIMIT 1`
      ).first<{ id: number }>();
      if (!active) {
        await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'No running broadcast job.', true);
      } else {
        const res = await processBroadcastTick(env, ctx, origin, active.id);
        await answerCallbackQuery(
          env.BOT_TOKEN,
          cb.id,
          `Sent +${res.sentDelta}, failed +${res.failedDelta} (${res.status})`
        );
        statusNote = `\n<i>Batch processed: +${res.sentDelta} sent, +${res.failedDelta} skipped/failed.</i>`;
      }
    } else if (data === 'adm:bc_cancel') {
      await env.DB.prepare(
        `UPDATE broadcast_jobs SET status = 'cancelled', updated_at = unixepoch() WHERE status IN ('running', 'paused')`
      ).run();
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, '🛑 Broadcast Cancelled');
      statusNote = '\n<i>Active broadcast cancelled.</i>';
    } else {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    }

    const job = (await getActiveBroadcastJob(env.DB)) || (await getLatestBroadcastJob(env.DB));
    const jobCard = job
      ? `<blockquote>` +
        `🆔 <b>Job:</b> #${job.id} (${job.status.toUpperCase()})\n` +
        `📍 <b>Cursor:</b> <code>last_user_id = ${job.last_user_id}</code>\n` +
        `📨 <b>Delivered:</b> <b>${job.sent_count}</b> / ${job.total_users}\n` +
        `🚫 <b>Blocked (403):</b> ${job.blocked_count}\n` +
        `💀 <b>Deactivated (400):</b> ${job.deactivated_count}\n` +
        `⚠️ <b>Failed:</b> ${job.failed_count}` +
        `</blockquote>`
      : '<i>No broadcast jobs recorded yet.</i>';

    await renderScreen(
      env,
      chatId,
      msgId,
      `📣 <b>Snow Vault Broadcast Engine</b>\n\n${jobCard}${statusNote}\n\n<i>Runs automatically via Cron every minute + self-chaining. Use Send Next Batch to pump manually anytime.</i>`,
      [
        [
          { text: '📝 Start Draft', callback_data: 'adm:bc_start', style: 'success' },
          { text: '🔄 Refresh Report', callback_data: 'adm:bc_report', style: 'primary' },
        ],
        [
          { text: '▶️ Send Next Batch', callback_data: 'adm:bc_tick', style: 'success' },
        ],
        [
          { text: '⏸️ Pause', callback_data: 'adm:bc_pause', style: 'danger' },
          { text: '▶️ Resume', callback_data: 'adm:bc_resume', style: 'success' },
          { text: '🛑 Cancel', callback_data: 'adm:bc_cancel', style: 'danger' },
        ],
        [{ text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' }],
      ]
    );
    return true;
  }

  if (data === 'adm:bc_start') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:broadcast_draft');
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `📝 <b>Start Broadcast Draft</b>\n\nReply with your HTML-formatted message (or type <code>cancel</code>). It will iterate D1 users in rate-limited batches with live cursor tracking.`
    );
    return true;
  }

  // 5. Bot Detailed Stats
  if (data === 'adm:stats' || data === 'adm:stats_fin' || data === 'adm:stats_ver') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    const uStats = await env.DB.prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN channel_verified = 1 THEN 1 ELSE 0 END) AS ch_ok,
         SUM(CASE WHEN device_verified = 1 THEN 1 ELSE 0 END) AS dev_ok,
         SUM(CASE WHEN is_banned = 1 THEN 1 ELSE 0 END) AS banned,
         COALESCE(SUM(balance), 0) AS wallet_liability,
         COALESCE(SUM(total_earned), 0) AS total_earned,
         COALESCE(SUM(total_withdrawn), 0) AS total_paid
       FROM users`
    ).first<Record<string, number>>();

    const wdStats = await env.DB.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END), 0) AS pending_amt,
         COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending_cnt
       FROM withdrawals`
    ).first<{ pending_amt: number; pending_cnt: number }>();

    const devStats = await env.DB.prepare(
      `SELECT
         COUNT(*) AS total_devices,
         SUM(CASE WHEN COALESCE(account_count, 0) > 1 THEN 1 ELSE 0 END) AS clusters,
         SUM(CASE WHEN COALESCE(meta_json, '') LIKE '%"is_banned":true%' THEN 1 ELSE 0 END) AS banned_devices
       FROM devices`
    ).first<{ total_devices: number; clusters: number; banned_devices: number }>();

    const shakeStats = await env.DB.prepare(
      `SELECT COUNT(*) AS shakes_count, COALESCE(SUM(reward_amount), 0) AS shakes_total
       FROM shake_logs`
    ).first<{ shakes_count: number; shakes_total: number }>();

    const txt =
      data === 'adm:stats_fin'
        ? `💰 <b>Financial Breakdown</b>\n\n<blockquote>` +
          `🏦 <b>Active Wallet Liability:</b> ₹${Number(uStats?.wallet_liability ?? 0).toFixed(2)}\n` +
          `📈 <b>Lifetime Credited:</b> ₹${Number(uStats?.total_earned ?? 0).toFixed(2)}\n` +
          `🎁 <b>Gift Tree Drops (${shakeStats?.shakes_count ?? 0}):</b> ₹${Number(shakeStats?.shakes_total ?? 0).toFixed(2)}\n` +
          `✅ <b>Total Paid Out:</b> ₹${Number(uStats?.total_paid ?? 0).toFixed(2)}\n` +
          `⏳ <b>Pending Payouts (${wdStats?.pending_cnt ?? 0}):</b> ₹${Number(wdStats?.pending_amt ?? 0).toFixed(2)}` +
          `</blockquote>`
        : data === 'adm:stats_ver'
          ? `🛡️ <b>Verification Stats</b>\n\n<blockquote>` +
            `👥 <b>Total Users:</b> ${Number(uStats?.total ?? 0)}\n` +
            `📢 <b>Channel Verified:</b> ${Number(uStats?.ch_ok ?? 0)}\n` +
            `🔐 <b>Device Verified:</b> ${Number(uStats?.dev_ok ?? 0)}\n` +
            `📱 <b>Unique Devices:</b> ${Number(devStats?.total_devices ?? 0)}\n` +
            `⚠️ <b>Clusters (&gt;1 acc):</b> ${Number(devStats?.clusters ?? 0)}\n` +
            `🚫 <b>Banned Devices:</b> ${Number(devStats?.banned_devices ?? 0)}` +
            `</blockquote>`
          : `📊 <b>Bot Detailed Stats</b>\n\n<blockquote>` +
            `👥 <b>Users:</b> ${Number(uStats?.total ?? 0)} (Banned: ${Number(uStats?.banned ?? 0)})\n` +
            `🛡️ <b>Fully Verified:</b> ${Number(uStats?.dev_ok ?? 0)}\n` +
            `🎄 <b>Tree Shakes Dropped:</b> ${Number(shakeStats?.shakes_count ?? 0)} (₹${Number(shakeStats?.shakes_total ?? 0).toFixed(2)})\n` +
            `💰 <b>Wallet Liability:</b> ₹${Number(uStats?.wallet_liability ?? 0).toFixed(2)}\n` +
            `⏳ <b>Pending Queue:</b> ${wdStats?.pending_cnt ?? 0} (₹${Number(wdStats?.pending_amt ?? 0).toFixed(2)})` +
            `</blockquote>`;

    await renderScreen(env, chatId, msgId, txt, [
      [
        { text: '🔄 Refresh', callback_data: 'adm:stats', style: 'primary' },
        { text: '💰 Financial', callback_data: 'adm:stats_fin', style: 'success' },
        { text: '🛡️ Verification', callback_data: 'adm:stats_ver', style: 'primary' },
      ],
      [
        { text: '🩺 Recheck D1 Schema', callback_data: 'adm:schema_recheck', style: 'success' },
        { text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' },
      ],
    ]);
    return true;
  }

  // Optional Admin D1 Schema Recheck (forces PRAGMA inspection + backfill + seed)
  if (data === 'adm:schema_recheck') {
    const report = await ensureSchema(env.DB, {
      force: true,
      logsGroupId: getDefaultLogsGroupId(env),
      ownerId: getOwnerId(env),
    });
    await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'D1 schema verified & healed!');
    await renderScreen(
      env,
      chatId,
      msgId,
      `🩺 <b>𝐃𝟏 𝐒𝐜𝐡𝐞𝐦𝐚 𝐑𝐞𝐜𝐡𝐞𝐜𝐤 𝐂𝐨𝐦𝐩𝐥𝐞𝐭𝐞</b>\n\n` +
        `<blockquote>` +
        `⚙️ <b>Settings Mode:</b> <code>${report.settingsMode}</code>\n` +
        `➕ <b>Added Columns:</b> ${report.addedColumns.length > 0 ? `<code>${escapeHtml(report.addedColumns.join(', '))}</code>` : 'None (already healthy)'}\n` +
        `🔄 <b>Backfilled:</b> ${report.backfilled.length > 0 ? `<code>${escapeHtml(report.backfilled.join(', '))}</code>` : 'None needed'}` +
        `</blockquote>`,
      [
        [
          { text: '📊 Back to Stats', callback_data: 'adm:stats', style: 'primary' },
          { text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' },
        ],
      ]
    );
    return true;
  }

  // 6. Force Join Set (Health Badges + Live Test Button)
  if (data === 'adm:channels' || data === 'adm:ch_toggle_strict' || data === 'adm:ch_test') {
    if (data === 'adm:ch_toggle_strict') {
      const current = await getSettings(env.DB, env);
      await updateSetting(env.DB, 'strict_force_join', !current.strict_force_join);
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Toggled Strict Check');
    } else if (data === 'adm:ch_test') {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Testing all Force Channels...');
    } else {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    }

    const settings = await getSettings(env.DB, env);
    let list = await getAllForceChannels(env.DB, env);

    let testSummary = '';
    if (data === 'adm:ch_test') {
      if (list.length === 0) {
        testSummary = '\n\n<i>ℹ️ No channels configured to test.</i>';
      } else {
        const results: string[] = [];
        for (const ch of list) {
          const health = await inspectForceChannelHealth(env.BOT_TOKEN, ch);
          await updateForceChannelHealth(env.DB, ch.channel_id, {
            chat_id: health.chatId,
            username: health.username,
            title: health.title,
            invite_link: health.inviteLink,
            status: health.status,
            last_error: health.healthy ? null : health.reason,
          });
          const icon =
            health.status === 'ok'
              ? '✅ OK'
              : health.status === 'missing_bot_admin'
                ? '⚠️ Missing Bot Admin'
                : health.status === 'needs_chat_id'
                  ? '❌ Needs Chat ID'
                  : '❌ Error';
          results.push(
            `${icon} — <b>${escapeHtml(health.title || ch.channel_id)}</b>\n  <code>${escapeHtml(health.chatId || ch.channel_id)}</code>\n  <i>${escapeHtml(health.reason)}</i>`
          );
        }
        testSummary = `\n\n🧪 <b>Live Test Report:</b>\n<blockquote>${results.join('\n\n')}</blockquote>`;
        list = await getAllForceChannels(env.DB, env);
      }
    }

    const chLines = list
      .map((c) => {
        const st = String(c.status || 'unknown');
        const badge =
          st === 'ok'
            ? '✅ OK'
            : st === 'missing_bot_admin'
              ? '⚠️ Missing Bot Admin'
              : st === 'needs_chat_id'
                ? '❌ Needs Chat ID'
                : st === 'error'
                  ? '❌ Error'
                  : '⏳ Untested';
        const ref = c.chat_id || (c.username ? `@${c.username}` : c.channel_id);
        return `• ${badge} | <b>${escapeHtml(c.title || ref)}</b>\n  ID: <code>${escapeHtml(ref)}</code>${c.invite_link ? `\n  Link: <code>${escapeHtml(c.invite_link)}</code>` : ''}`;
      })
      .join('\n');

    await renderScreen(
      env,
      chatId,
      msgId,
      `📢 <b>Force Join Set</b>\n\n` +
        `🔒 <b>Strict Verification:</b> ${settings.strict_force_join ? 'ON' : 'OFF'}\n\n` +
        `<blockquote>${chLines || 'No channels configured in D1.'}</blockquote>` +
        testSummary,
      [
        [
          { text: '➕ Add Channel', callback_data: 'adm:ch_add', style: 'success' },
          { text: '➖ Remove Channel', callback_data: 'adm:ch_rem', style: 'danger' },
        ],
        [
          { text: '🧪 Test Force Channels', callback_data: 'adm:ch_test', style: 'primary' },
        ],
        [
          {
            text: `🔒 Strict Check: ${settings.strict_force_join ? 'ON' : 'OFF'}`,
            callback_data: 'adm:ch_toggle_strict',
            style: 'primary',
          },
        ],
        [{ text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' }],
      ]
    );
    return true;
  }

  if (data === 'adm:ch_add') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:add_channel');
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      `📢 <b>Add Force-Join Channel</b>\n\n` +
        `Send ANY format below (or forward a post from the channel):\n` +
        `• <code>@username</code>\n` +
        `• <code>https://t.me/channelname</code>\n` +
        `• <code>-1001234567890</code>\n` +
        `• <code>-1001234567890 | https://t.me/+invitehash</code>\n` +
        `• <code>https://t.me/+invitehash</code> <i>(asks for -100... chat ID next)</i>`
    );
    return true;
  }

  if (data === 'adm:ch_rem') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:rem_channel');
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      '➖ Reply with channel ID (<code>-100...</code>), <code>@username</code>, or invite link to remove:'
    );
    return true;
  }

  // 7. Logs Manage
  if (
    data === 'adm:logs' ||
    data === 'adm:logs_pause' ||
    data === 'adm:logs_resume' ||
    data === 'adm:logs_test'
  ) {
    if (data === 'adm:logs_pause') {
      await updateSetting(env.DB, 'logs_enabled', false);
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Logs Paused');
    } else if (data === 'adm:logs_resume') {
      await updateSetting(env.DB, 'logs_enabled', true);
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Logs Resumed');
    } else if (data === 'adm:logs_test') {
      await sendPublicLog(
        env.DB,
        env,
        `🧪 <b>𝐓𝐞𝐬𝐭 𝐋𝐨𝐠 𝐏𝐢𝐧𝐠</b>\n<blockquote>🆔 <b>Triggered By UID:</b> <code>${userId}</code>\n📌 <b>Status:</b> Nominal</blockquote>`
      );
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Test log sent!');
    } else {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    }

    const settings = await getSettings(env.DB, env);
    const logsBotRole = (await getRawSetting(env.DB, 'logs_bot_status')) || 'unknown';
    const channels = await getActiveForceChannels(env.DB, env);
    const chStatuses: string[] = [];
    for (const ch of channels.slice(0, 4)) {
      const role = (await getRawSetting(env.DB, `fc_status:${ch.channel_id}`)) || 'unchecked';
      chStatuses.push(`• <code>${escapeHtml(ch.channel_id)}</code>: <b>${escapeHtml(role)}</b>`);
    }

    await renderScreen(
      env,
      chatId,
      msgId,
      `📜 <b>𝐋𝐨𝐠𝐬 𝐌𝐚𝐧𝐚𝐠𝐞𝐦𝐞𝐧𝐭</b>\n\n` +
        `<blockquote>` +
        `📡 <b>Logging:</b> ${settings.logs_enabled ? '🟢 Active' : '⏸️ Paused'}\n` +
        `💬 <b>Target Group ID:</b> <code>${escapeHtml(settings.logs_channel_id)}</code>\n` +
        `🤖 <b>Logs Bot Role:</b> <b>${escapeHtml(logsBotRole)}</b>` +
        `</blockquote>` +
        (chStatuses.length > 0 ? `\n\n<b>Force Channel Bot Status:</b>\n${chStatuses.join('\n')}` : ''),
      [
        [
          { text: '🧪 Test Logging', callback_data: 'adm:logs_test', style: 'primary' },
          { text: '⏸️ Pause', callback_data: 'adm:logs_pause', style: 'danger' },
          { text: '▶️ Resume', callback_data: 'adm:logs_resume', style: 'success' },
        ],
        [{ text: '🆔 Set Channel ID', callback_data: 'adm:logs_set_id', style: 'primary' }],
        [
          { text: '« Back', callback_data: 'adm:main', style: 'primary' },
          { text: '✖ Close', callback_data: 'adm:close', style: 'primary' },
        ],
      ]
    );
    return true;
  }

  if (data === 'adm:logs_set_id') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:set_logs_channel');
    await sendMessage(env.BOT_TOKEN, chatId, '🆔 Reply with new Logs Group Chat ID (e.g. <code>-5448192668</code>):');
    return true;
  }

  // 8a. Christmas Tree Shake Settings (100% Inline)
  if (
    data === 'adm:shakes' ||
    data === 'adm:toggle_season' ||
    data === 'adm:toggle_maint' ||
    data.startsWith('adm:daily_quick:')
  ) {
    if (data === 'adm:toggle_season') {
      const cur = await getSettings(env.DB, env);
      await updateSetting(env.DB, 'tree_season_active', !cur.tree_season_active);
      await answerCallbackQuery(
        env.BOT_TOKEN,
        cb.id,
        `Season Active: ${!cur.tree_season_active ? 'ON' : 'OFF'}`
      );
    } else if (data === 'adm:toggle_maint') {
      const cur = await getSettings(env.DB, env);
      await updateSetting(env.DB, 'maintenance', !cur.maintenance);
      await answerCallbackQuery(
        env.BOT_TOKEN,
        cb.id,
        `Maintenance Mode: ${!cur.maintenance ? 'ON' : 'OFF'}`
      );
    } else if (data.startsWith('adm:daily_quick:')) {
      const qty = Math.min(3, Math.max(1, Math.trunc(Number(data.split(':')[2] || 1))));
      await updateSetting(env.DB, 'daily_bonus_shakes', qty);
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, `Daily Shakes set to ${qty}`);
    } else {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    }

    const s = await getSettings(env.DB, env);
    await renderScreen(
      env,
      chatId,
      msgId,
      `🎄 <b>Christmas Tree Shake Settings</b>\n\n` +
        `<blockquote>` +
        `🏷️ <b>Brand Name:</b> ${escapeHtml(s.bot_brand_name)}\n` +
        `💵 <b>Min Shake Reward:</b> <b>₹${s.min_shake_reward}</b> <i>(guaranteed floor)</i>\n` +
        `💎 <b>Max Shake Reward:</b> <b>₹${s.max_shake_reward}</b>\n` +
        `🎅 <b>Daily Bonus Shakes:</b> <b>${s.daily_bonus_shakes}</b>/day <i>(1–3)</i>\n` +
        `🤝 <b>Per-Refer Shakes:</b> <b>+${s.refer_shakes}</b> shake${s.refer_shakes === 1 ? '' : 's'}\n` +
        `🟢 <b>Season Active:</b> ${s.tree_season_active ? 'ON (Live)' : 'OFF (Paused)'}\n` +
        `🛠️ <b>Maintenance:</b> ${s.maintenance ? 'ON (Locked)' : 'OFF'}` +
        `</blockquote>`,
      [
        [
          { text: `Edit Min (₹${s.min_shake_reward})`, callback_data: 'adm:shake_ask:min', style: 'success' },
          { text: `Edit Max (₹${s.max_shake_reward})`, callback_data: 'adm:shake_ask:max', style: 'success' },
        ],
        [
          { text: 'Daily: 1', callback_data: 'adm:daily_quick:1', style: s.daily_bonus_shakes === 1 ? 'success' : 'primary' },
          { text: 'Daily: 2', callback_data: 'adm:daily_quick:2', style: s.daily_bonus_shakes === 2 ? 'success' : 'primary' },
          { text: 'Daily: 3', callback_data: 'adm:daily_quick:3', style: s.daily_bonus_shakes === 3 ? 'success' : 'primary' },
        ],
        [
          { text: `Per-Refer (+${s.refer_shakes})`, callback_data: 'adm:shake_ask:refer', style: 'primary' },
          { text: 'Edit Brand Name', callback_data: 'adm:shake_ask:brand', style: 'primary' },
        ],
        [
          {
            text: s.tree_season_active ? '🎄 Season: ON' : '⏸️ Season: OFF',
            callback_data: 'adm:toggle_season',
            style: s.tree_season_active ? 'success' : 'danger',
          },
          {
            text: s.maintenance ? '🛠️ Maint: ON' : '✅ Maint: OFF',
            callback_data: 'adm:toggle_maint',
            style: s.maintenance ? 'danger' : 'primary',
          },
        ],
        [
          { text: '« Back', callback_data: 'adm:main', style: 'primary' },
          { text: '✖ Close', callback_data: 'adm:close', style: 'primary' },
        ],
      ]
    );
    return true;
  }

  if (data.startsWith('adm:shake_ask:')) {
    const kind = data.split(':')[2];
    const cfg: Record<string, { action: string; prompt: string }> = {
      min: {
        action: 'adm:shake_min',
        prompt: '💵 Reply with new <b>Min Shake Reward</b> (₹, e.g. <code>3</code>). Server strictly guarantees every reward >= this value:',
      },
      max: {
        action: 'adm:shake_max',
        prompt: '💎 Reply with new <b>Max Shake Reward</b> (₹, e.g. <code>5</code>). Must be >= Min Shake Reward:',
      },
      daily: {
        action: 'adm:shake_daily',
        prompt: '🎅 Reply with <b>Daily Bonus Shakes</b> (<code>1</code>, <code>2</code>, or <code>3</code>):',
      },
      refer: {
        action: 'adm:shake_refer',
        prompt: '🤝 Reply with <b>Per-Refer Shakes</b> (integer, e.g. <code>1</code>):',
      },
      brand: {
        action: 'adm:brand_name',
        prompt: "🏷️ Reply with the new <b>Bot / Mini App Brand Name</b> (e.g. <code>Santa's Snow Vault</code>):",
      },
    };
    const chosen = cfg[kind];
    if (!chosen) return true;
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, chosen.action);
    await sendMessage(env.BOT_TOKEN, chatId, `${chosen.prompt}\n\n<i>Send <code>cancel</code> to abort.</i>`);
    return true;
  }

  // 8b. Leaderboard Settings (100% Inline)
  if (
    data === 'adm:lb' ||
    data.startsWith('adm:lb_preset:') ||
    data === 'adm:lb_pay_confirm' ||
    data === 'adm:lb_pay_run'
  ) {
    let notice = '';
    if (data.startsWith('adm:lb_preset:')) {
      const hours = Math.max(1, Number(data.split(':')[2] || 72));
      const newEnd = Math.floor(Date.now() / 1000) + hours * 3600;
      await updateSetting(env.DB, 'leaderboard_end_at', newEnd);
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, `Timer set to +${hours}h`);
      notice = `\n✅ <b>Updated:</b> Timer set to <code>+${hours}h</code> from now.`;
    } else if (data === 'adm:lb_pay_confirm') {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id);
      const top10 = await getTopReferrers(env.DB, env, 10);
      const lines = top10.length > 0
        ? top10.map((w) => `#${w.rank} <code>${w.user_id}</code> (${w.referral_count} ref) → <b>+₹${w.prize}</b>`).join('\n')
        : '<i>No eligible inviters found.</i>';
      await renderScreen(
        env,
        chatId,
        msgId,
        `🏆 <b>Confirm Top 10 Prize Payout</b>\n\n<blockquote>${lines}</blockquote>\n\n<i>Credits users.balance atomically and prevents duplicate payouts for this round.</i>`,
        [
          [
            { text: '✅ Pay Top 10 Now', callback_data: 'adm:lb_pay_run', style: 'success' },
            { text: '⬅️ Cancel', callback_data: 'adm:lb', style: 'danger' },
          ],
        ]
      );
      return true;
    } else if (data === 'adm:lb_pay_run') {
      const paid = await payoutLeaderboardPrizes(env.DB, env);
      if (!paid.ok || !paid.winners) {
        await answerCallbackQuery(env.BOT_TOKEN, cb.id, paid.error || 'Payout failed', true);
        notice = `\n⚠️ <b>${escapeHtml(paid.error || 'Payout skipped')}</b>`;
      } else {
        await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Top 10 prizes credited!');
        for (const w of paid.winners) {
          await sendMessage(
            env.BOT_TOKEN,
            w.user_id,
            `🏆 <b>Congratulations! You Placed #${w.rank} on the Snow Vault Board!</b>\n\n` +
              `<blockquote>🎁 <b>Prize Credited:</b> <b>+₹${w.prize.toFixed(2)}</b>\n👥 <b>Verified Invites:</b> ${w.referral_count}</blockquote>`
          );
        }
        await sendPublicLog(
          env.DB,
          env,
          `🏆 <b>Top 10 Leaderboard Prizes Paid</b>\n<blockquote>` +
            paid.winners.map((w) => `#${w.rank} UID <code>${w.user_id}</code>: +₹${w.prize}`).join('\n') +
            `</blockquote>`
        );
        notice = `\n✅ <b>Paid ${paid.winners.length} winners!</b>`;
      }
    } else {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    }

    const s = await getSettings(env.DB, env);
    const top10 = await getTopReferrers(env.DB, env, 10);
    const nowSec = Math.floor(Date.now() / 1000);
    const endLabel = s.leaderboard_end_at > 0
      ? s.leaderboard_end_at > nowSec
        ? `${new Date(s.leaderboard_end_at * 1000).toISOString().replace('T', ' ').slice(0, 16)} UTC`
        : 'Ended (ready to pay)'
      : 'Not set';
    const topLines = top10.length > 0
      ? top10.map((w) => `#${w.rank} <code>${w.user_id}</code> ${escapeHtml(w.first_name)} — <b>${w.referral_count}</b> ref (₹${w.prize})`).join('\n')
      : '<i>No verified invites yet.</i>';

    await renderScreen(
      env,
      chatId,
      msgId,
      `🏆 <b>Top 10 Leaderboard Settings</b>\n\n` +
        `<blockquote>` +
        `⏳ <b>Ends At:</b> <code>${escapeHtml(endLabel)}</code>\n` +
        `🥇 <b>1st Prize:</b> ₹${s.lb_prize_1}\n` +
        `🥈 <b>2nd Prize:</b> ₹${s.lb_prize_2}\n` +
        `🥉 <b>3rd Prize:</b> ₹${s.lb_prize_3}\n` +
        `🏅 <b>4th–10th Each:</b> ₹${s.lb_prize_4_10}` +
        `</blockquote>\n\n` +
        `<b>Live Top 10 Inviters:</b>\n<blockquote>${topLines}</blockquote>${notice}`,
      [
        [
          { text: '+24h', callback_data: 'adm:lb_preset:24', style: 'primary' },
          { text: '+48h', callback_data: 'adm:lb_preset:48', style: 'primary' },
          { text: '+72h', callback_data: 'adm:lb_preset:72', style: 'primary' },
          { text: '+7d', callback_data: 'adm:lb_preset:168', style: 'primary' },
        ],
        [
          { text: 'Custom End Time', callback_data: 'adm:lb_ask:custom', style: 'primary' },
        ],
        [
          { text: `1st (₹${s.lb_prize_1})`, callback_data: 'adm:lb_ask:p1', style: 'success' },
          { text: `2nd (₹${s.lb_prize_2})`, callback_data: 'adm:lb_ask:p2', style: 'success' },
        ],
        [
          { text: `3rd (₹${s.lb_prize_3})`, callback_data: 'adm:lb_ask:p3', style: 'success' },
          { text: `4–10 (₹${s.lb_prize_4_10})`, callback_data: 'adm:lb_ask:p410', style: 'success' },
        ],
        [
          { text: '💸 Payout Top 10 Prizes', callback_data: 'adm:lb_pay_confirm', style: 'danger' },
        ],
        [
          { text: '« Back', callback_data: 'adm:main', style: 'primary' },
          { text: '✖ Close', callback_data: 'adm:close', style: 'primary' },
        ],
      ]
    );
    return true;
  }

  if (data.startsWith('adm:lb_ask:')) {
    const kind = data.split(':')[2];
    const map: Record<string, { action: string; prompt: string }> = {
      custom: {
        action: 'adm:lb_custom_end',
        prompt: '⏳ Reply with future UTC date/time (<code>2026-12-31 18:00</code>) or Unix seconds:',
      },
      p1: { action: 'adm:lb_prize_1', prompt: '🥇 Reply with new <b>1st Place Prize</b> (₹):' },
      p2: { action: 'adm:lb_prize_2', prompt: '🥈 Reply with new <b>2nd Place Prize</b> (₹):' },
      p3: { action: 'adm:lb_prize_3', prompt: '🥉 Reply with new <b>3rd Place Prize</b> (₹):' },
      p410: { action: 'adm:lb_prize_4_10', prompt: '🏅 Reply with new <b>4th–10th Place Prize Each</b> (₹):' },
    };
    const chosen = map[kind];
    if (!chosen) return true;
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, chosen.action);
    await sendMessage(env.BOT_TOKEN, chatId, `${chosen.prompt}\n\n<i>Send <code>cancel</code> to abort.</i>`);
    return true;
  }

  // 8. Set Rates (Legacy payout & optional signup bonus)
  if (data === 'adm:rates') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    const s = await getSettings(env.DB, env);
    await renderScreen(
      env,
      chatId,
      msgId,
      `⚙️ <b>Payout &amp; Optional Bonus Rates</b>\n\n` +
        `<blockquote>` +
        `🎁 <b>Optional Signup Cash:</b> ₹${s.signup_bonus}\n` +
        `🏦 <b>Min Withdraw:</b> ₹${s.min_withdraw}\n` +
        `🎄 <b>Shake Range:</b> ₹${s.min_shake_reward}–₹${s.max_shake_reward}\n` +
        `🤝 <b>Per-Refer Shakes:</b> +${s.refer_shakes}` +
        `</blockquote>`,
      [
        [
          { text: 'Set Min Withdraw', callback_data: 'adm:rate_set:min_wd', style: 'primary' },
          { text: 'Set Signup Cash', callback_data: 'adm:rate_set:signup', style: 'success' },
        ],
        [
          { text: '🎄 Shake Tree Settings', callback_data: 'adm:shakes', style: 'success' },
          { text: '🔄 Refresh', callback_data: 'adm:rates', style: 'primary' },
        ],
        [{ text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' }],
      ]
    );
    return true;
  }

  if (data.startsWith('adm:rate_set:')) {
    const kind = data.split(':')[2];
    const mapAction =
      kind === 'signup'
        ? 'adm:rate_signup'
        : kind === 'refer'
          ? 'adm:rate_refer'
          : 'adm:rate_min_wd';
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, mapAction);
    await sendMessage(env.BOT_TOKEN, chatId, `✏️ Reply with new numeric value for <b>${kind}</b>:`);
    return true;
  }

  // 9. Device Clusters & Strict Device Shield Controls
  if (
    data.startsWith('adm:clusters:') ||
    data === 'adm:dev_toggle_strict' ||
    data === 'adm:dev_reverify_all'
  ) {
    let noticeLine = '';
    if (data === 'adm:dev_toggle_strict') {
      const current = await getSettings(env.DB, env);
      await updateSetting(env.DB, 'strict_device_mode', !current.strict_device_mode);
      await answerCallbackQuery(
        env.BOT_TOKEN,
        cb.id,
        `Strict Device Mode: ${!current.strict_device_mode ? 'ON' : 'OFF'}`
      );
    } else if (data === 'adm:dev_reverify_all') {
      const ownerId = getOwnerId(env);
      const res = await forceReverifyAllNonOwners(env.DB, ownerId);
      noticeLine = `\n✅ <b>Forced Re-Verify Triggered!</b> Reset <b>${res.resetUsers}</b> non-owner users (Owner <code>${ownerId}</code> stayed verified). Epoch: <code>${res.epoch}</code>`;
      await answerCallbackQuery(
        env.BOT_TOKEN,
        cb.id,
        `♻️ Reset ${res.resetUsers} non-owner users!`
      );
    } else {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    }

    const offset = data.startsWith('adm:clusters:')
      ? Math.max(0, Number(data.split(':')[2] || 0))
      : 0;
    const settings = await getSettings(env.DB, env);
    const rows = await env.DB.prepare(
      `SELECT * FROM devices
       WHERE COALESCE(account_count, 0) > 1
          OR COALESCE(is_flagged, 0) = 1
          OR COALESCE(meta_json, '') LIKE '%"is_banned":true%'
       ORDER BY is_flagged DESC, account_count DESC, COALESCE(last_seen_at, 0) DESC
       LIMIT 5 OFFSET ?`
    )
      .bind(offset * 5)
      .all<DeviceRow>();
    const clusters = (rows.results || []).map((d) => ({
      row: d,
      meta: parseDeviceMeta(d.meta_json, d.first_user_id),
    }));
    const textLines = clusters
      .map(
        ({ row: d, meta }) =>
          `• <code>${d.device_hash.slice(0, 12)}...</code> | Accs: <b>${d.account_count}</b> | ${meta.is_banned ? '🚫 BANNED' : d.is_flagged ? '⚠️ FLAGGED' : 'OK'}\n  UIDs: <code>${escapeHtml(JSON.stringify(meta.linked_uids))}</code>`
      )
      .join('\n\n');

    const kb: StyledInlineKeyboardButton[][] = [
      [
        {
          text: `🛡️ Strict Shield: ${settings.strict_device_mode ? 'ON' : 'OFF'}`,
          callback_data: 'adm:dev_toggle_strict',
          style: settings.strict_device_mode ? 'success' : 'danger',
        },
        {
          text: '♻️ Force Re-Verify All',
          callback_data: 'adm:dev_reverify_all',
          style: 'danger',
        },
      ],
      ...clusters.map(({ row: d, meta }) => [
        {
          text: `${meta.is_banned ? 'Unban' : 'Ban'} ${d.device_hash.slice(0, 8)} (${d.account_count} acc)`,
          callback_data: `adm:dev_toggle:${d.device_hash.slice(0, 16)}:${offset}`,
          style: (meta.is_banned ? 'success' : 'danger') as 'success' | 'danger',
        },
      ]),
    ];

    const nav: StyledInlineKeyboardButton[] = [];
    if (offset > 0) nav.push({ text: '◀️ Prev', callback_data: `adm:clusters:${offset - 1}`, style: 'primary' });
    if (clusters.length === 5) nav.push({ text: 'Next ▶️', callback_data: `adm:clusters:${offset + 1}`, style: 'primary' });
    if (nav.length > 0) kb.push(nav);

    kb.push([
      { text: '🔄 Reset Device Link', callback_data: 'adm:dev_reset_ask', style: 'primary' },
      { text: '« Back', callback_data: 'adm:main', style: 'primary' },
    ]);
    kb.push([{ text: '✖ Close', callback_data: 'adm:close', style: 'primary' }]);

    await renderScreen(
      env,
      chatId,
      msgId,
      `🛡️ <b>𝐃𝐞𝐯𝐢𝐜𝐞 𝐒𝐡𝐢𝐞𝐥𝐝 &amp; 𝐂𝐥𝐮𝐬𝐭𝐞𝐫𝐬</b>\n\n` +
        `<blockquote>⚙️ <b>Strict Clone Block:</b> <b>${settings.strict_device_mode ? 'ON (Blocking duplicates/emulators)' : 'OFF (Flag only)'}</b>\n` +
        `♻️ <b>Re-Verify Epoch:</b> <code>${settings.require_reverify_epoch}</code></blockquote>` +
        noticeLine +
        `\n\n` +
        (textLines || '<i>No flagged or multi-account clusters detected yet.</i>'),
      kb
    );
    return true;
  }

  if (data.startsWith('adm:dev_toggle:')) {
    const parts = data.split(':');
    const prefix = parts[2];
    const returnOffset = Math.max(0, Number(parts[3] || 0));
    const ownerId = getOwnerId(env);
    const dev = await env.DB.prepare('SELECT * FROM devices WHERE device_hash LIKE ? LIMIT 1')
      .bind(`${prefix}%`)
      .first<DeviceRow>();
    if (!dev) {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Device not found', true);
      return true;
    }
    const devMeta = parseDeviceMeta(dev.meta_json, dev.first_user_id);
    if (dev.first_user_id === ownerId || devMeta.linked_uids.includes(ownerId)) {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Owner device is exempt from bans.', true);
      return true;
    }
    const nextBan = !devMeta.is_banned;
    const updatedMetaJson = JSON.stringify({
      ...devMeta,
      is_banned: nextBan,
    });
    await env.DB.prepare(
      'UPDATE devices SET meta_json = ?, is_flagged = 1, last_seen = ?, last_seen_at = unixepoch() WHERE device_hash = ?'
    )
      .bind(updatedMetaJson, new Date().toISOString(), dev.device_hash)
      .run();
    if (nextBan) {
      await env.DB.prepare(
        'UPDATE users SET device_verified = 0, device_verified_at = 0, updated_at = unixepoch() WHERE device_hash = ? AND user_id != ?'
      )
        .bind(dev.device_hash, ownerId)
        .run();
    }
    await answerCallbackQuery(
      env.BOT_TOKEN,
      cb.id,
      nextBan ? '🚫 Device Banned & Unverified' : '✅ Device Unbanned'
    );

    // Refresh inline cluster list cleanly via editMessageText
    const settings = await getSettings(env.DB, env);
    const rows = await env.DB.prepare(
      `SELECT * FROM devices
       WHERE COALESCE(account_count, 0) > 1
          OR COALESCE(is_flagged, 0) = 1
          OR COALESCE(meta_json, '') LIKE '%"is_banned":true%'
       ORDER BY is_flagged DESC, account_count DESC, COALESCE(last_seen_at, 0) DESC
       LIMIT 5 OFFSET ?`
    )
      .bind(returnOffset * 5)
      .all<DeviceRow>();
    const clusters = (rows.results || []).map((d) => ({
      row: d,
      meta: parseDeviceMeta(d.meta_json, d.first_user_id),
    }));
    const textLines = clusters
      .map(
        ({ row: d, meta }) =>
          `• <code>${d.device_hash.slice(0, 12)}...</code> | Accs: <b>${d.account_count}</b> | ${meta.is_banned ? '🚫 BANNED' : d.is_flagged ? '⚠️ FLAGGED' : 'OK'}\n  UIDs: <code>${escapeHtml(JSON.stringify(meta.linked_uids))}</code>`
      )
      .join('\n\n');

    await renderScreen(
      env,
      chatId,
      msgId,
      `🛡️ <b>𝐃𝐞𝐯𝐢𝐜𝐞 𝐒𝐡𝐢𝐞𝐥𝐝 &amp; 𝐂𝐥𝐮𝐬𝐭𝐞𝐫𝐬</b>\n\n` +
        `<blockquote>⚙️ <b>Strict Clone Block:</b> <b>${settings.strict_device_mode ? 'ON' : 'OFF'}</b></blockquote>\n\n` +
        (textLines || '<i>No flagged or multi-account clusters detected yet.</i>'),
      [
        [
          {
            text: `🛡️ Strict Shield: ${settings.strict_device_mode ? 'ON' : 'OFF'}`,
            callback_data: 'adm:dev_toggle_strict',
            style: settings.strict_device_mode ? 'success' : 'danger',
          },
          {
            text: '♻️ Force Re-Verify All',
            callback_data: 'adm:dev_reverify_all',
            style: 'danger',
          },
        ],
        ...clusters.map(({ row: d, meta }) => [
          {
            text: `${meta.is_banned ? 'Unban' : 'Ban'} ${d.device_hash.slice(0, 8)} (${d.account_count} acc)`,
            callback_data: `adm:dev_toggle:${d.device_hash.slice(0, 16)}:${returnOffset}`,
            style: (meta.is_banned ? 'success' : 'danger') as 'success' | 'danger',
          },
        ]),
        [
          { text: '🔄 Reset Device Link', callback_data: 'adm:dev_reset_ask', style: 'primary' },
          { text: '« Back', callback_data: 'adm:main', style: 'primary' },
        ],
        [{ text: '✖ Close', callback_data: 'adm:close', style: 'primary' }],
      ]
    );
    return true;
  }

  if (data === 'adm:dev_reset_ask') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:reset_device');
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      '🔄 Reply with a User ID (`UID`) or Device Hash prefix to unlink/reset:'
    );
    return true;
  }

  // 10. Gift Codes (Create, List Active, One-Tap Inline Disable)
  if (data === 'adm:gifts' || data.startsWith('adm:gift_off:')) {
    if (data.startsWith('adm:gift_off:')) {
      const targetCode = data.slice('adm:gift_off:'.length).toUpperCase();
      await env.DB.prepare('UPDATE gift_codes SET is_active = 0 WHERE code = ?')
        .bind(targetCode)
        .run();
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, `Disabled ${targetCode}`);
    } else {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    }

    const activeGifts = await getActiveGiftCodesSafe(env.DB, 10);
    const nowSec = Math.floor(Date.now() / 1000);
    const listText = activeGifts
      .map((g) => {
        const expStr = g.expires_at > 0
          ? g.expires_at <= nowSec
            ? 'expired'
            : `exp ${Math.ceil((g.expires_at - nowSec) / 3600)}h`
          : 'no exp';
        return `• <code>${escapeHtml(g.code)}</code> — ₹${g.amount} (${g.used_count}/${g.max_uses}, ${expStr})`;
      })
      .join('\n');

    const disableRows: StyledInlineKeyboardButton[][] = activeGifts.slice(0, 5).map((g) => [
      {
        text: `🚫 Disable ${g.code} (${g.used_count}/${g.max_uses})`,
        callback_data: `adm:gift_off:${g.code}`,
        style: 'danger' as const,
      },
    ]);

    await renderScreen(
      env,
      chatId,
      msgId,
      `🎁 <b>Gift Codes Vault</b>\n\n<blockquote>${listText || 'No active gift codes.'}</blockquote>\n<i>Users can redeem from BOTH Bot &amp; Mini App (atomic single-claim).</i>`,
      [
        [
          { text: '➕ Create Code', callback_data: 'adm:gift_create', style: 'success' },
          { text: '🚫 Disable by Name', callback_data: 'adm:gift_disable', style: 'danger' },
        ],
        ...disableRows,
        [{ text: '⬅️ Back', callback_data: 'adm:main', style: 'primary' }],
      ]
    );
    return true;
  }

  if (data === 'adm:gift_create') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:create_gift');
    await sendMessage(
      env.BOT_TOKEN,
      chatId,
      '🎁 Reply with <code>CODE AMOUNT MAX_CLAIMS [EXPIRY_HOURS]</code>\nExample: <code>SNOW25 10 50 24</code> (or omit hours for no expiry):'
    );
    return true;
  }

  if (data === 'adm:gift_disable') {
    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    await setPendingAction(env.DB, userId, 'adm:disable_gift');
    await sendMessage(env.BOT_TOKEN, chatId, '🚫 Reply with the Gift Code to disable:');
    return true;
  }

  // 11. Safe Hard Reset & Backup Export (Strictly OWNER_ID only)
  if (
    data === 'adm:reset_menu' ||
    data === 'adm:reset_export' ||
    data === 'adm:reset_confirm' ||
    data === 'adm:reset_execute'
  ) {
    if (userId !== getOwnerId(env)) {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Owner only action.', true);
      return true;
    }

    if (data === 'adm:reset_export') {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Exporting backup summary...');
      const snap = await exportResetBackupSummary(env.DB, env);
      const jsonText = JSON.stringify(snap, null, 2);
      await sendMessage(
        env.BOT_TOKEN,
        chatId,
        `📦 <b>Pre-Reset D1 Backup Summary</b>\n\n` +
          `<pre>${escapeHtml(jsonText.slice(0, 3500))}</pre>\n\n` +
          `<i>For a full SQL dump, run locally:</i>\n` +
          `<code>npx wrangler d1 export loot_factory_db --remote --output=backup-before-reset.sql</code>`
      );
      return true;
    }

    if (data === 'adm:reset_confirm') {
      await answerCallbackQuery(env.BOT_TOKEN, cb.id);
      await renderScreen(
        env,
        chatId,
        msgId,
        `⚠️ <b>FINAL WARNING: Wipe ALL Old Data?</b>\n\n` +
          `This will permanently zero:\n` +
          `• All wallet balances &amp; total earned/withdrawn\n` +
          `• All referral counts &amp; shake credits\n` +
          `• All withdrawal, shake, gift code, broadcast &amp; penalty logs\n` +
          `• Leaderboard entries (resets to fresh Top 10: ₹100/₹70/₹50/₹20)\n\n` +
          `<i>Your owner account (<code>${getOwnerId(env)}</code>) stays verified &amp; exempt.</i>`,
        [
          [
            { text: '🧹 YES, HARD RESET TO 0', callback_data: 'adm:reset_execute', style: 'danger' },
          ],
          [
            { text: '⬅️ Cancel & Go Back', callback_data: 'adm:reset_menu', style: 'primary' },
          ],
        ]
      );
      return true;
    }

    if (data === 'adm:reset_execute') {
      const result = await hardResetAllSeasonData(env.DB, env);
      await answerCallbackQuery(env.BOT_TOKEN, cb.id, 'Hard reset complete!');
      await sendPublicLog(
        env.DB,
        env,
        `🧹 <b>Season Hard Reset Completed</b>\n<blockquote>🆔 <b>By Owner:</b> <code>${userId}</code>\n🔄 <b>New Season Epoch:</b> <code>${result.newSeasonEpoch}</code>\n🏆 <b>Leaderboard:</b> 100/70/50/20 (+72h timer)</blockquote>`
      );
      await renderScreen(
        env,
        chatId,
        msgId,
        `✅ <b>Hard Reset Complete!</b>\n\n` +
          `<blockquote>` +
          `🔄 <b>New Season Epoch:</b> <code>${result.newSeasonEpoch}</code>\n` +
          `🏆 <b>Top 10 Slabs:</b> ₹100 / ₹70 / ₹50 / ₹20 (4th–10th)\n` +
          `⏱ <b>Leave Penalty:</b> ₹1 within 30h (floor ₹0)\n` +
          `🛡️ <b>Owner Exempt:</b> Preserved` +
          `</blockquote>\n\n` +
          `<i>All Mini App clients automatically flush stale state on next open.</i>`,
        [[{ text: '« Back to Admin Vault', callback_data: 'adm:main', style: 'primary' }]]
      );
      return true;
    }

    await answerCallbackQuery(env.BOT_TOKEN, cb.id);
    const snap = await exportResetBackupSummary(env.DB, env);
    await renderScreen(
      env,
      chatId,
      msgId,
      `🧹 <b>Hard Reset &amp; Backup Center</b>\n\n` +
        `<i>Safely export a backup snapshot before wiping all legacy season data to 0.</i>\n\n` +
        `<blockquote>` +
        `👥 <b>Users:</b> ${snap.users_count}\n` +
        `💰 <b>Total Wallets:</b> ₹${snap.total_wallet_balance}\n` +
        `🤝 <b>Total Referrals:</b> ${snap.total_referrals}\n` +
        `💸 <b>Withdrawals:</b> ${snap.withdrawals_count} (₹${snap.withdrawals_total})\n` +
        `🎄 <b>Shake Logs:</b> ${snap.shake_logs_count}\n` +
        `🎟️ <b>Gift Codes:</b> ${snap.gift_codes_count}\n` +
        `⚠️ <b>Penalties Logged:</b> ${snap.penalties_count}` +
        `</blockquote>`,
      [
        [
          { text: '📦 Export Backup Summary', callback_data: 'adm:reset_export', style: 'primary' },
        ],
        [
          { text: '🧹 Wipe All Old Data (Confirm)', callback_data: 'adm:reset_confirm', style: 'danger' },
        ],
        [
          { text: '« Back', callback_data: 'adm:main', style: 'primary' },
        ],
      ]
    );
    return true;
  }

  return false;
}
