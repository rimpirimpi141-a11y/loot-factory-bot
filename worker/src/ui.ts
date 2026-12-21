import {
  BotSettings,
  ForceChannelRow,
  LOCKED_OWNER_ID,
  ReplyMarkup,
  StyledInlineKeyboardButton,
  StyledKeyboardButton,
  UserRow,
} from './types';
import { escapeHtml } from './telegram';

/**
 * Familiar Christmas Seasonal Reply Keyboard (Bot API 9.4 button styles).
 * Admin Panel button is appended strictly for OWNER_ID (8838351233) ONLY.
 */
export function buildUserReplyKeyboard(
  userId: number,
  ownerId: number = LOCKED_OWNER_ID
): ReplyMarkup {
  const keyboard: StyledKeyboardButton[][] = [
    [
      { text: 'Balance', style: 'success' },
      { text: 'Bonus / Shake Tree', style: 'success' },
      { text: 'Gift code', style: 'primary' },
    ],
    [
      { text: 'Refer & Earn', style: 'success' },
      { text: 'Wallet / Withdraw', style: 'primary' },
      { text: 'Support / Rules', style: 'primary' },
    ],
    [{ text: 'Verify', style: 'primary' }],
  ];

  // Owner Privilege: Append Admin Panel trigger for OWNER_ID (8838351233) only
  if (userId === ownerId) {
    keyboard[2].push({ text: 'Admin Panel', style: 'danger' });
  }

  return {
    keyboard,
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: '🎄 Shake the tree or pick a festive action...',
  };
}

/**
 * Builds the Force-Join + Christmas Mini App Verification Inline Keyboard.
 * Strictly uses `web_app` so `Telegram.WebApp.initData` is cryptographically signed.
 */
export function buildVerifyGateInlineKeyboard(
  channels: ForceChannelRow[],
  verifyUrl: string,
  channelVerified: boolean,
  deviceVerified: boolean
): { inline_keyboard: StyledInlineKeyboardButton[][] } {
  const rows: StyledInlineKeyboardButton[][] = [];

  for (const ch of channels) {
    const label = ch.title ? `Join ${ch.title}` : `Join ${ch.channel_id}`;
    const joinUrl =
      ch.invite_link ||
      (ch.channel_id.startsWith('@')
        ? `https://t.me/${ch.channel_id.slice(1)}`
        : 'https://t.me');
    rows.push([
      {
        text: `🎄 ${label}`,
        url: joinUrl,
        style: 'primary',
      },
    ]);
  }

  if (!channelVerified && channels.length > 0) {
    rows.push([
      {
        text: '✅ Verify Channel Join',
        callback_data: 'user:check_channels',
        style: 'success',
      },
    ]);
  }

  if (!deviceVerified) {
    rows.push([
      {
        text: '🛡️ Open Device Shield & Tree',
        web_app: { url: verifyUrl },
        style: 'primary',
      },
    ]);
  } else if (channelVerified) {
    rows.push([
      {
        text: '🎄 Open Santa\'s Gift Tree',
        web_app: { url: verifyUrl },
        style: 'success',
      },
    ]);
  }

  rows.push([
    {
      text: '🔄 Refresh Status',
      callback_data: 'user:refresh_status',
      style: 'success',
    },
  ]);

  return { inline_keyboard: rows };
}

export function formatWelcomeCard(
  user: UserRow,
  settings: BotSettings,
  missingCount: number
): string {
  const brand = escapeHtml(settings.bot_brand_name || "Santa's Gift Tree");
  const name = escapeHtml(user.first_name || 'Friend');
  const chBadge = user.channel_verified
    ? '✅ Joined & Verified'
    : `⏳ Pending (${missingCount} channel${missingCount === 1 ? '' : 's'} left)`;
  const devBadge = user.device_verified ? '✅ Shield Cleared' : '🛡️ Mini App Pending';
  const rewardReady =
    user.channel_verified && user.device_verified
      ? '🔓 <b>Unlocked — Shake the Tree Now!</b>'
      : '🔒 <i>Join channels & verify your device to unlock gift shakes</i>';

  return (
    `🎄 <b>${brand}</b> — <i>Christmas Seasonal Edition</i>\n\n` +
    `❄️ <i>“May your holidays sparkle with real gifts, warm joy, and instant cheer.”</i>\n\n` +
    `Merry Christmas <b>${name}</b>! 🎅 Every daily check-in and every friend you invite lets you <b>shake the magic Christmas tree</b> and unwrap guaranteed cash right inside the Mini App.\n\n` +
    `<blockquote>` +
    `🆔 <b>Your UID:</b> <code>${user.user_id}</code>\n` +
    `💰 <b>Wallet Balance:</b> <b>₹${user.balance.toFixed(2)}</b>\n` +
    `🎁 <b>Shakes Ready:</b> <b>${user.shakes_balance}</b>\n` +
    `📢 <b>Channel Gate:</b> ${chBadge}\n` +
    `🛡️ <b>Device Shield:</b> ${devBadge}\n` +
    `✨ <b>Tree Access:</b> ${rewardReady}` +
    `</blockquote>\n\n` +
    `🎅 <b>𝐅𝐞𝐬𝐭𝐢𝐯𝐞 𝐑𝐞𝐰𝐚𝐫𝐝𝐬:</b>\n` +
    `• <b>Every Tree Shake:</b> ₹${settings.min_shake_reward}–₹${settings.max_shake_reward} <i>(₹${settings.min_shake_reward}+ guaranteed!)</i>\n` +
    `• <b>Daily Bonus:</b> +${settings.daily_bonus_shakes} free shake${settings.daily_bonus_shakes === 1 ? '' : 's'}/day\n` +
    `• <b>Per Verified Invite:</b> <b>+${settings.refer_shakes} Shake</b> <i>(open Mini App to shake &amp; claim cash!)</i>\n` +
    `• <b>Min Withdraw:</b> ₹${settings.min_withdraw} <i>(direct UPI)</i>\n\n` +
    `<i>Use the festive buttons below to shake the tree, invite friends, or cash out!</i>`
  );
}

export function formatBalanceCard(user: UserRow, settings: BotSettings): string {
  const brand = escapeHtml(settings.bot_brand_name || "Santa's Gift Tree");
  const withdrawable = user.balance >= settings.min_withdraw;
  const remaining = Math.max(0, settings.min_withdraw - user.balance);
  const shakesNeeded =
    settings.min_shake_reward > 0
      ? Math.ceil(remaining / settings.min_shake_reward)
      : 0;

  return (
    `🎄 <b>${brand} • Balance &amp; Gift Ledger</b>\n\n` +
    `<i>“Every little gift under the tree adds up to a brighter season.”</i>\n\n` +
    `<blockquote>` +
    `🆔 <b>Account UID:</b> <code>${user.user_id}</code>\n` +
    `💵 <b>Withdrawable Balance:</b> <b>₹${user.balance.toFixed(2)}</b>\n` +
    `🎁 <b>Shakes Available:</b> <b>${user.shakes_balance}</b>\n` +
    `🎅 <b>Gifts Unwrapped:</b> <b>${user.total_shakes_used}</b>\n` +
    `📈 <b>Lifetime Earned:</b> ₹${user.total_earned.toFixed(2)}\n` +
    `🏦 <b>Total Paid Out:</b> ₹${user.total_withdrawn.toFixed(2)}\n` +
    `👥 <b>Verified Referrals:</b> <b>${user.referral_count}</b>` +
    `</blockquote>\n\n` +
    (withdrawable
      ? `🎉 <b>Wish Granted!</b> You've crossed ₹${settings.min_withdraw} — tap <b>Wallet / Withdraw</b> (in bot or Mini App) to request your UPI payout!`
      : `🎯 <i>Only <b>₹${remaining.toFixed(2)}</b> more to withdraw</i> (~<b>${shakesNeeded}</b> tree shake${shakesNeeded === 1 ? '' : 's'} at ₹${settings.min_shake_reward}+ guaranteed each)!`)
  );
}

export function formatReferCard(
  user: UserRow,
  botUsername: string,
  settings: BotSettings
): string {
  const refLink = `https://t.me/${botUsername}?start=${user.user_id}`;
  const shakeWord = settings.refer_shakes === 1 ? 'Shake' : 'Shakes';
  return (
    `🎅 <b>Share the Magic • +${settings.refer_shakes} ${shakeWord} Per Friend</b>\n\n` +
    `<i>“Happiness multiplies every time you share a gift.”</i>\n\n` +
    `Invite friends with your personal link. Whenever a valid friend joins our channels &amp; passes Device Shield:\n` +
    `• You earn: <b>+${settings.refer_shakes} Tree ${shakeWord}</b> <i>(NOT instant cash in bot!)</i>\n` +
    `• Open the <b>Christmas Tree Mini App</b> to shake the tree and unwrap <b>₹${settings.min_shake_reward}–₹${settings.max_shake_reward}</b> per gift!\n\n` +
    `<blockquote>` +
    `🔗 <b>Tap to Copy Your Invite Link:</b>\n` +
    `<code>${escapeHtml(refLink)}</code>\n\n` +
    `👥 <b>Verified Friends:</b> <b>${user.referral_count}</b>\n` +
    `🎁 <b>Shakes Ready Now:</b> <b>${user.shakes_balance}</b>` +
    `</blockquote>\n\n` +
    `🛡️ <i>Device Shield keeps every holiday reward fair — 1 real device per account.</i>`
  );
}

/**
 * Strictly Inline Keyboard Admin Panel Menu (Bot API 9.4 color styles).
 * Never overwrites the user's bottom reply keyboard and never lives in the Mini App.
 */
export function buildAdminMainInlineKeyboard(): {
  inline_keyboard: StyledInlineKeyboardButton[][];
} {
  return {
    inline_keyboard: [
      [
        {
          text: '🎄 Shake Tree Settings',
          callback_data: 'adm:shakes',
          style: 'success',
        },
        {
          text: '💸 Pending Payouts',
          callback_data: 'adm:payouts:0',
          style: 'danger',
        },
      ],
      [
        {
          text: '👥 User List',
          callback_data: 'adm:users:0',
          style: 'primary',
        },
        {
          text: '👮 Manage Admin',
          callback_data: 'adm:admins',
          style: 'primary',
        },
      ],
      [
        {
          text: '📣 Broadcast',
          callback_data: 'adm:broadcast',
          style: 'danger',
        },
        {
          text: '📊 Detailed Stats',
          callback_data: 'adm:stats',
          style: 'success',
        },
      ],
      [
        {
          text: '📢 Force Channels',
          callback_data: 'adm:channels',
          style: 'primary',
        },
        {
          text: '📜 Logs Manage',
          callback_data: 'adm:logs',
          style: 'primary',
        },
      ],
      [
        {
          text: '🛡️ Device Shield',
          callback_data: 'adm:clusters:0',
          style: 'danger',
        },
        {
          text: '🎁 Gift Codes',
          callback_data: 'adm:gifts',
          style: 'success',
        },
      ],
      [
        {
          text: '⚙️ Payout & Signup Rates',
          callback_data: 'adm:rates',
          style: 'primary',
        },
        {
          text: '✖ Close Panel',
          callback_data: 'adm:close',
          style: 'primary',
        },
      ],
    ],
  };
}
