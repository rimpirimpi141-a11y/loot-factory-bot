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
 * Builds the Bot API 9.4 Colorful Bottom Reply Keyboard.
 *
 * Bot API 9.4 `style` field on KeyboardButton:
 * - "success" -> Emerald green highlight (Balance, Bonus, Refer)
 * - "primary" -> Electric blue highlight (Gift code, Wallet, Bot stats, Verify)
 * - "danger"  -> Crimson red highlight (Admin Panel for Owner ID 8838351233)
 *
 * `resize_keyboard: true` keeps the bottom panel sleek and toggleable from the input bar.
 */
export function buildUserReplyKeyboard(
  userId: number,
  ownerId: number = LOCKED_OWNER_ID
): ReplyMarkup {
  const keyboard: StyledKeyboardButton[][] = [
    [
      { text: 'Balance', style: 'success' },
      { text: 'Gift code', style: 'primary' },
      { text: 'Bonus', style: 'success' },
    ],
    [
      { text: 'Wallet', style: 'primary' },
      { text: 'Bot stats', style: 'primary' },
      { text: 'Refer', style: 'success' },
    ],
    [{ text: 'Verify', style: 'primary' }],
  ];

  // Owner Privilege: Automatically append the 8th button "Admin Panel" for OWNER_ID (8838351233)
  if (userId === ownerId) {
    keyboard[2].push({ text: 'Admin Panel', style: 'danger' });
  }

  return {
    keyboard,
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: 'Tap a reward action below...',
  };
}

/**
 * Builds the Force-Join + Telegram Mini App Verification Inline Keyboard.
 * Strictly uses `web_app` for Device Verification so `Telegram.WebApp.initData`
 * is cryptographically signed and external browsers are locked out.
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
        text: `📢 ${label}`,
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
        text: '🛡️ Launch Device Shield Mini App',
        web_app: { url: verifyUrl },
        style: 'primary',
      },
    ]);
  }

  rows.push([
    {
      text: '🔄 Sync Verification Status',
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
  const name = escapeHtml(user.first_name || 'Earner');
  const chBadge = user.channel_verified
    ? '✅ Joined & Verified'
    : `⏳ Pending (${missingCount} channel${missingCount === 1 ? '' : 's'} left)`;
  const devBadge = user.device_verified ? '✅ Shield Cleared' : '🛡️ Mini App Pending';
  const rewardReady =
    user.channel_verified && user.device_verified
      ? '🔓 <b>Unlocked — Instant Payouts Active</b>'
      : `🔒 <i>Complete both gates to unlock ₹${settings.signup_bonus} Signup Bonus</i>`;

  return (
    `🏭 <b>𝐋𝐨𝐨𝐭 𝐅𝐚𝐜𝐭𝐨𝐫𝐲</b> — <i>Fastest UPI Rewards Engine</i>\n\n` +
    `Kya haal hai <b>${name}</b>! 🚀 Aaj se har invite, daily drop aur gift code seedha aapke <b>UPI wallet</b> mein count hoga — <i>no fake points, pure ₹ cash.</i>\n\n` +
    `<blockquote>` +
    `🆔 <b>Your UID:</b> <code>${user.user_id}</code>\n` +
    `💰 <b>Wallet Balance:</b> <b>₹${user.balance.toFixed(2)}</b>\n` +
    `📢 <b>Channel Gate:</b> ${chBadge}\n` +
    `🛡️ <b>Device Shield:</b> ${devBadge}\n` +
    `⚡ <b>Account Status:</b> ${rewardReady}` +
    `</blockquote>\n\n` +
    `🔥 <b>𝐋𝐢𝐯𝐞 𝐄𝐜𝐨𝐧𝐨𝐦𝐲 𝐑𝐚𝐭𝐞𝐬:</b>\n` +
    `• <b>Signup Bonus:</b> ₹${settings.signup_bonus} <i>(after 2-step verify)</i>\n` +
    `• <b>Per Verified Refer:</b> ₹${settings.refer_bonus} <i>(instant credit)</i>\n` +
    `• <b>Minimum Withdraw:</b> ₹${settings.min_withdraw} <i>(direct UPI)</i>\n\n` +
    `<i>Neeche keyboard se apna dashboard chalao — Sab kuch 1-tap pe hai!</i>`
  );
}

export function formatBalanceCard(user: UserRow, settings: BotSettings): string {
  const withdrawable = user.balance >= settings.min_withdraw;
  const remaining = Math.max(0, settings.min_withdraw - user.balance);
  const refsNeeded =
    settings.refer_bonus > 0 ? Math.ceil(remaining / settings.refer_bonus) : 0;

  return (
    `💎 <b>𝐋𝐨𝐨𝐭 𝐅𝐚𝐜𝐭𝐨𝐫𝐲 • 𝐁𝐚𝐥𝐚𝐧𝐜𝐞 &amp; 𝐄𝐚𝐫𝐧𝐢𝐧𝐠𝐬</b>\n\n` +
    `<i>Aapke account ka real-time ledger summary:</i>\n\n` +
    `<blockquote>` +
    `🆔 <b>Account UID:</b> <code>${user.user_id}</code>\n` +
    `💵 <b>Withdrawable Balance:</b> <b>₹${user.balance.toFixed(2)}</b>\n` +
    `📈 <b>Lifetime Earned:</b> ₹${user.total_earned.toFixed(2)}\n` +
    `🏦 <b>Total Paid Out:</b> ₹${user.total_withdrawn.toFixed(2)}\n` +
    `👥 <b>Verified Referrals:</b> <b>${user.referral_count}</b>` +
    `</blockquote>\n\n` +
    (withdrawable
      ? `🚀 <b>Target Hit!</b> Aapka balance ₹${settings.min_withdraw} cross kar chuka hai — abhi <b>Wallet</b> dabao aur UPI payout lagao!`
      : `🎯 <i>Sirf <b>₹${remaining.toFixed(2)}</b> aur chahiye</i> (≈ <b>${refsNeeded}</b> verified refer${refsNeeded === 1 ? '' : 's'}) minimum ₹${settings.min_withdraw} unlock karne ke liye!`)
  );
}

export function formatReferCard(
  user: UserRow,
  botUsername: string,
  settings: BotSettings
): string {
  const refLink = `https://t.me/${botUsername}?start=${user.user_id}`;
  return (
    `🚀 <b>𝐑𝐞𝐟𝐞𝐫 &amp; 𝐄𝐚𝐫𝐧 • ₹${settings.refer_bonus} Per Genuine Invite</b>\n\n` +
    `Har friend jo aapke link se aake <b>Channel Join + Device Shield Mini App</b> clear karega:\n` +
    `• Aapko seedha milega: <b>+₹${settings.refer_bonus}</b>\n` +
    `• Friend ko milega: <b>+₹${settings.signup_bonus}</b>\n\n` +
    `<blockquote>` +
    `🔗 <b>Tap to Copy Your Invite Link:</b>\n` +
    `<code>${escapeHtml(refLink)}</code>\n\n` +
    `👥 <b>Verified Referrals:</b> <b>${user.referral_count}</b>\n` +
    `💸 <b>Referral Rate:</b> <b>₹${settings.refer_bonus} / user</b>` +
    `</blockquote>\n\n` +
    `🛡️ <i>Anti-abuse device shield sirf real users ko count karta hai — zero fake deductions, 100% genuine payouts!</i>`
  );
}

/**
 * Builds the 11-module Inline Admin Panel Main Menu using Bot API 9.4 `style` colors.
 */
export function buildAdminMainInlineKeyboard(): {
  inline_keyboard: StyledInlineKeyboardButton[][];
} {
  return {
    inline_keyboard: [
      [
        {
          text: '1. Pending Payouts',
          callback_data: 'adm:payouts:0',
          style: 'danger',
        },
        {
          text: '2. User List',
          callback_data: 'adm:users:0',
          style: 'primary',
        },
      ],
      [
        {
          text: '3. Manage Admin',
          callback_data: 'adm:admins',
          style: 'primary',
        },
        {
          text: '4. Broadcast',
          callback_data: 'adm:broadcast',
          style: 'danger',
        },
      ],
      [
        {
          text: '5. Bot Detailed Stats',
          callback_data: 'adm:stats',
          style: 'success',
        },
        {
          text: '6. Force Join Set',
          callback_data: 'adm:channels',
          style: 'primary',
        },
      ],
      [
        {
          text: '7. Logs Manage',
          callback_data: 'adm:logs',
          style: 'primary',
        },
        {
          text: '8. Set Rates',
          callback_data: 'adm:rates',
          style: 'success',
        },
      ],
      [
        {
          text: '9. Device Clusters',
          callback_data: 'adm:clusters:0',
          style: 'danger',
        },
        {
          text: '10. Gift Codes',
          callback_data: 'adm:gifts',
          style: 'success',
        },
      ],
      [
        {
          text: '11. Back to User Menu',
          callback_data: 'adm:exit_to_user',
          style: 'primary',
        },
      ],
    ],
  };
}
