import {
  BotSettings,
  ForceChannelRow,
  LOCKED_OWNER_ID,
  LeaderboardEntry,
  ReplyMarkup,
  StyledInlineKeyboardButton,
  StyledKeyboardButton,
  UserRow,
} from './types';
import { escapeHtml } from './telegram';

/**
 * Festive Christmas Seasonal Reply Keyboard (Bot API 9.4 button styles).
 * Every single button carries a clear Christmas emoji.
 * Admin Vault button is appended strictly for OWNER_ID (8838351233) ONLY.
 */
export function buildUserReplyKeyboard(
  userId: number,
  ownerId: number = LOCKED_OWNER_ID
): ReplyMarkup {
  const keyboard: StyledKeyboardButton[][] = [
    [
      { text: '🎄 Shake Tree', style: 'success' },
      { text: '💰 My Vault', style: 'primary' },
    ],
    [
      { text: '🎁 Invite & Shakes', style: 'success' },
      { text: '🎟️ Gift Code', style: 'primary' },
    ],
    [
      { text: '🏆 Top 10 Board', style: 'primary' },
      { text: '💸 Withdraw', style: 'success' },
    ],
    [{ text: '✨ Rules', style: 'primary' }],
  ];

  // Owner Privilege: Append Admin Vault trigger for OWNER_ID (8838351233) only
  if (userId === ownerId) {
    keyboard[3].push({ text: '🛠️ Admin Vault', style: 'danger' });
  }

  return {
    keyboard,
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: '❄️ Shake the tree or pick a holiday vault action...',
  };
}

/**
 * Builds the Force-Join + Snow Vault Mini App Verification Inline Keyboard.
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
        text: `❄️ ${label}`,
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
        text: '🛡️ Verify Device & Enter Vault',
        web_app: { url: verifyUrl },
        style: 'primary',
      },
    ]);
  } else if (channelVerified) {
    rows.push([
      {
        text: "🎄 Open Santa's Snow Vault",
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
  const brand = escapeHtml(settings.bot_brand_name || "Santa's Snow Vault");
  const name = escapeHtml(user.first_name || 'Friend');
  const chBadge = user.channel_verified
    ? '✅ Joined & Verified'
    : `⏳ Pending (${missingCount} channel${missingCount === 1 ? '' : 's'} left)`;
  const devBadge = user.device_verified ? '✅ Shield Cleared' : '🛡️ Mini App Pending';
  const rewardReady =
    user.channel_verified && user.device_verified
      ? '🔓 <b>Unlocked — Shake the Tree Now!</b>'
      : '🔒 <i>Join channels &amp; clear Device Shield to unlock gift drops</i>';

  return (
    `🎄 <b>${brand}</b> — <i>Winter Wonderland Edition</i>\n\n` +
    `❄️ <i>“Under falling snow and glowing lights, every shake unwraps a real holiday gift.”</i>\n\n` +
    `Merry Christmas <b>${name}</b>! 🎅 Welcome to the bright snowy vault where daily check-ins, secret gift codes, and friend invites turn into real cash.\n\n` +
    `<blockquote>` +
    `🆔 <b>Your UID:</b> <code>${user.user_id}</code>\n` +
    `💰 <b>Vault Balance:</b> <b>₹${user.balance.toFixed(2)}</b>\n` +
    `🎁 <b>Shakes Ready:</b> <b>${user.shakes_balance}</b>\n` +
    `📢 <b>Channel Gate:</b> ${chBadge}\n` +
    `🛡️ <b>Device Shield:</b> ${devBadge}\n` +
    `✨ <b>Vault Access:</b> ${rewardReady}` +
    `</blockquote>\n\n` +
    `🎅 <b>Season Highlights:</b>\n` +
    `• <b>Every Tree Shake:</b> ₹${settings.min_shake_reward}–₹${settings.max_shake_reward} <i>(₹${settings.min_shake_reward}+ guaranteed!)</i>\n` +
    `• <b>Daily Bonus:</b> +${settings.daily_bonus_shakes} free shake${settings.daily_bonus_shakes === 1 ? '' : 's'}/day\n` +
    `• <b>Per Verified Invite:</b> <b>+${settings.refer_shakes} Shake</b> <i>(shake &amp; claim in Mini App)</i>\n` +
    `• <b>Top 10 Board Prizes:</b> ₹${settings.lb_prize_1} / ₹${settings.lb_prize_2} / ₹${settings.lb_prize_3} / ₹${settings.lb_prize_4_10} (4th–10th)\n` +
    `• <b>Min Withdraw:</b> ₹${settings.min_withdraw} <i>(direct UPI)</i>\n\n` +
    `<i>Tap any festive button below to shake the tree, grab codes, climb the Top 10 board, or cash out!</i>`
  );
}

export function formatBalanceCard(user: UserRow, settings: BotSettings): string {
  const brand = escapeHtml(settings.bot_brand_name || "Santa's Snow Vault");
  const withdrawable = user.balance >= settings.min_withdraw;
  const remaining = Math.max(0, settings.min_withdraw - user.balance);
  const shakesNeeded =
    settings.min_shake_reward > 0
      ? Math.ceil(remaining / settings.min_shake_reward)
      : 0;

  return (
    `💰 <b>${brand} • My Vault Ledger</b>\n\n` +
    `<i>“Every snowball gift tucked inside your vault brings payday closer.”</i>\n\n` +
    `<blockquote>` +
    `🆔 <b>Account UID:</b> <code>${user.user_id}</code>\n` +
    `💵 <b>Withdrawable Balance:</b> <b>₹${user.balance.toFixed(2)}</b>\n` +
    `🎁 <b>Shakes Available:</b> <b>${user.shakes_balance}</b>\n` +
    `🎄 <b>Gifts Unwrapped:</b> <b>${user.total_shakes_used}</b>\n` +
    `📈 <b>Lifetime Earned:</b> ₹${user.total_earned.toFixed(2)}\n` +
    `🏦 <b>Total Paid Out:</b> ₹${user.total_withdrawn.toFixed(2)}\n` +
    `👥 <b>Verified Invites:</b> <b>${user.referral_count}</b>` +
    `</blockquote>\n\n` +
    (withdrawable
      ? `🎉 <b>Vault Ready!</b> You've crossed ₹${settings.min_withdraw} — tap <b>💸 Withdraw</b> to request your UPI payout!`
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
    `🎁 <b>Invite &amp; Shakes • +${settings.refer_shakes} ${shakeWord} Per Friend</b>\n\n` +
    `<i>“Share the snow, climb the Top 3 board, and shake extra gifts.”</i>\n\n` +
    `When a real friend joins via your link, joins our channels &amp; passes Device Shield:\n` +
    `• You earn: <b>+${settings.refer_shakes} Tree ${shakeWord}</b> <i>(shake in the Mini App!)</i>\n` +
    `• Every shake drops <b>₹${settings.min_shake_reward}–₹${settings.max_shake_reward}</b> guaranteed cash\n` +
    `• Top 10 inviters win <b>₹${settings.lb_prize_1} / ₹${settings.lb_prize_2} / ₹${settings.lb_prize_3} / ₹${settings.lb_prize_4_10} (4th–10th)</b>!\n` +
    `• <i>Note: If a referral leaves the channel within ${settings.penalty_window_hours}h, ₹${settings.penalty_amount} is deducted once (floor ₹0).</i>\n\n` +
    `<blockquote>` +
    `🔗 <b>Tap to Copy Your Invite Link:</b>\n` +
    `<code>${escapeHtml(refLink)}</code>\n\n` +
    `👥 <b>Verified Friends:</b> <b>${user.referral_count}</b>\n` +
    `🎁 <b>Shakes Ready Now:</b> <b>${user.shakes_balance}</b>` +
    `</blockquote>\n\n` +
    `🛡️ <i>Device Shield keeps every holiday race fair — 1 real phone per account.</i>`
  );
}

export function formatLeaderboardCard(
  entries: LeaderboardEntry[],
  settings: BotSettings
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  let timerLine = '<i>Round timer not set yet — check back soon!</i>';
  if (settings.leaderboard_end_at > 0) {
    const rem = settings.leaderboard_end_at - nowSec;
    if (rem <= 0) {
      timerLine = '🏁 <b>Round Ended!</b> <i>Awaiting prize payout.</i>';
    } else {
      const days = Math.floor(rem / 86400);
      const hrs = Math.floor((rem % 86400) / 3600);
      const mins = Math.floor((rem % 3600) / 60);
      timerLine = `⏳ <b>Ends in:</b> <b>${days}d ${hrs}h ${mins}m</b>`;
    }
  }

  const medals = ['🥇', '🥈', '🥉'];
  const boardLines =
    entries.length > 0
      ? entries
          .map((e, i) => {
            const label = e.username
              ? `@${escapeHtml(e.username)}`
              : escapeHtml(e.first_name || `UID ${e.user_id}`);
            return `${medals[i] || `#${e.rank}`} <b>${label}</b> — <b>${e.referral_count}</b> invites <i>(Prize: ₹${e.prize})</i>`;
          })
          .join('\n')
      : '<i>No verified invites yet this season. Be the first on the podium!</i>';

  return (
    `🏆 <b>${escapeHtml(settings.bot_brand_name)} • Top 10 Leaderboard</b>\n\n` +
    `${timerLine}\n` +
    `<i>1st ₹${settings.lb_prize_1} · 2nd ₹${settings.lb_prize_2} · 3rd ₹${settings.lb_prize_3} · 4th–10th ₹${settings.lb_prize_4_10} each</i>\n\n` +
    `<blockquote>${boardLines}</blockquote>\n\n` +
    `<i>Share your invite link to claim a Top 10 spot before the countdown hits zero!</i>`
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
          text: '🏆 Leaderboard Settings',
          callback_data: 'adm:lb',
          style: 'success',
        },
      ],
      [
        {
          text: '💸 Pending Payouts',
          callback_data: 'adm:payouts:0',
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
          text: '📣 Broadcast',
          callback_data: 'adm:broadcast',
          style: 'danger',
        },
        {
          text: '📊 Detailed Stats',
          callback_data: 'adm:stats',
          style: 'primary',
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
          text: '⚙️ Payout & Signup Rates',
          callback_data: 'adm:rates',
          style: 'primary',
        },
      ],
      [
        {
          text: '🧹 Hard Reset & Backup',
          callback_data: 'adm:reset_menu',
          style: 'danger',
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
