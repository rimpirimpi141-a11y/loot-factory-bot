import {
  claimDailyBonusShakes,
  createWithdrawalRequest,
  ensureOwnerUnflagged,
  ensureUser,
  getActiveForceChannels,
  getLiveReferralCount,
  getOwnerId,
  getRecentReferralPenalties,
  getRecentShakeLogs,
  getRecentWithdrawals,
  getSettings,
  getTopReferrers,
  getUser,
  isUserDeviceVerificationValid,
  redeemGiftCode,
  shakeChristmasTree,
  tryCreditVerificationRewards,
} from '../db';
import {
  checkChannelMembership,
  escapeHtml,
  maskUpi,
  resolveChannelJoinUrl,
  sendMessage,
  sendPublicLog,
} from '../telegram';
import { Env, ForceChannelRow } from '../types';
import { getBotUsername } from './user';
import { jsonWithCors, resolveMiniAppUserId } from './verify';

function formatChannelForClient(
  ch: ForceChannelRow,
  joined: boolean,
  reason?: string
) {
  return {
    channel_id: ch.channel_id,
    title: ch.title || (ch.username ? `@${ch.username}` : ch.channel_id),
    invite_link: resolveChannelJoinUrl(ch),
    joined,
    ...(reason && !joined ? { reason } : {}),
  };
}

async function ensureMemberAndSync(
  env: Env,
  userId: number,
  context: string,
  options?: { useCacheSeconds?: number }
) {
  const channels = await getActiveForceChannels(env.DB, env);
  const check = await checkChannelMembership(
    env.BOT_TOKEN,
    channels,
    userId,
    env.DB,
    options
  );
  const missingIds = new Set(check.missing.map((m) => m.channel_id));
  const diagById = new Map(check.diagnostics.map((d) => [d.channel_id, d]));
  const nextVal = check.allJoined ? 1 : 0;

  await env.DB.prepare(
    'UPDATE users SET channel_verified = ?, updated_at = unixepoch() WHERE user_id = ? AND COALESCE(channel_verified, 0) != ?'
  )
    .bind(nextVal, userId, nextVal)
    .run();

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
        `🆔 <b>UID:</b> <code>${userId}</code>\n` +
        `${errLines}` +
        `</blockquote>`
    );
  }

  return {
    allJoined: check.allJoined,
    hasSystemError: check.hasSystemError,
    channels: channels.map((c) => {
      const diag = diagById.get(c.channel_id);
      return formatChannelForClient(c, !missingIds.has(c.channel_id), diag?.isConfigOrApiError ? 'Verification unavailable — check channel or retry.' : undefined);
    }),
    missingCount: check.missing.length,
  };
}

/**
 * POST /api/miniapp/state
 * Authenticated bootstrap endpoint for the Santa's Snow Vault Mini App.
 * Performs live initData HMAC-SHA256 auth, Force Channel sync, Device Shield check,
 * and returns economy settings, shake history, and synced withdrawal records.
 */
export async function handlePostMiniAppState(
  request: Request,
  env: Env
): Promise<Response> {
  try {
    const body = (await request.json()) as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
    };

    const auth = await resolveMiniAppUserId(
      env,
      body.initData || '',
      body.user_id ?? body.uid
    );
    if (!auth.ok) {
      return jsonWithCors(
        request,
        {
          ok: false,
          status: 'invalid_init_data',
          reason: auth.reason,
          error: auth.error,
        },
        auth.statusCode
      );
    }

    const userId = auth.userId;
    const ownerId = getOwnerId(env);
    const isOwner = userId === ownerId;

    const { user: ensuredUser } = await ensureUser(env.DB, { userId });
    if (isOwner) {
      await ensureOwnerUnflagged(env.DB, ownerId);
    }

    const settings = await getSettings(env.DB, env);
    const channelSync = await ensureMemberAndSync(env, userId, 'miniapp/state', {
      useCacheSeconds: 45,
    });

    // If user just finished both channels & device shield, trigger idempotent rewards
    const rewards = await tryCreditVerificationRewards(env.DB, env, userId);
    if (rewards.referShakesCreditedNow && rewards.referrerId) {
      const sw = rewards.referShakesAmount === 1 ? 'Shake' : 'Shakes';
      await sendMessage(
        env.BOT_TOKEN,
        rewards.referrerId,
        `🎄 <b>New Referral Verified! +${rewards.referShakesAmount} ${sw} added to your tree.</b>\n\n` +
          `<blockquote>👤 <b>Verified Friend UID:</b> <code>${userId}</code>\n🎁 <b>Credited:</b> <b>+${rewards.referShakesAmount} ${sw}</b></blockquote>\n` +
          `<i>Open the Christmas Tree Mini App to shake your reward!</i>`
      );
      await sendPublicLog(
        env.DB,
        env,
        `🤝 <b>Verified Referral Shake Credit</b>\n<blockquote>👤 <b>Referrer UID:</b> <code>${rewards.referrerId}</code>\n🆕 <b>New User UID:</b> <code>${userId}</code>\n🎁 <b>Credited:</b> +${rewards.referShakesAmount} Shake</blockquote>`
      );
    }

    const freshUser = (await getUser(env.DB, userId)) || ensuredUser;
    const deviceValid = isUserDeviceVerificationValid(freshUser, settings, ownerId);
    const reverifyRequired =
      !isOwner && freshUser.device_verified === 1 && !deviceValid;

    const nowSec = Math.floor(Date.now() / 1000);
    const cooldown = 86400;
    const lastDaily = Number(freshUser.last_daily_shake_at || 0);
    const elapsed = lastDaily > 0 ? nowSec - lastDaily : cooldown;
    const dailyCooldownSeconds = Math.max(0, cooldown - elapsed);
    const dailyReady = dailyCooldownSeconds === 0;

    const [
      botUsername,
      recentShakes,
      recentWithdrawals,
      recentPenalties,
      leaderboardEntries,
      liveReferralCount,
    ] = await Promise.all([
      getBotUsername(env.BOT_TOKEN),
      getRecentShakeLogs(env.DB, userId, 15),
      getRecentWithdrawals(env.DB, userId, 15),
      getRecentReferralPenalties(env.DB, userId, 15),
      getTopReferrers(env.DB, env, 10),
      getLiveReferralCount(env.DB, userId, freshUser.referral_count),
    ]);

    return jsonWithCors(request, {
      ok: true,
      brand_name: settings.bot_brand_name,
      season_epoch: settings.season_epoch,
      season_active: settings.tree_season_active,
      maintenance: settings.maintenance,
      owner_exempt: isOwner,
      bot_username: botUsername,
      daily_gift_channel_url: settings.daily_gift_channel_url || 'https://t.me/smartmoneyboost2',
      user: {
        user_id: freshUser.user_id,
        first_name: freshUser.first_name || 'Friend',
        username: freshUser.username,
        balance: Number(freshUser.balance || 0),
        total_earned: Number(freshUser.total_earned || 0),
        total_withdrawn: Number(freshUser.total_withdrawn || 0),
        referral_count: liveReferralCount,
        upi_id: freshUser.upi_id,
        shakes_balance: Number(freshUser.shakes_balance || 0),
        total_shakes_used: Number(freshUser.total_shakes_used || 0),
        last_daily_shake_at: lastDaily,
        channel_verified: channelSync.allJoined || isOwner,
        raw_channel_verified: channelSync.allJoined,
        device_verified: deviceValid,
        device_hash: freshUser.device_hash,
        reverify_required: reverifyRequired,
        is_banned: !isOwner && freshUser.is_banned === 1,
      },
      force_channels: channelSync.channels,
      missing_channels_count: channelSync.missingCount,
      settings: {
        min_shake_reward: settings.min_shake_reward,
        max_shake_reward: settings.max_shake_reward,
        daily_bonus_shakes: settings.daily_bonus_shakes,
        refer_shakes: settings.refer_shakes,
        min_withdraw: settings.min_withdraw,
        signup_bonus: settings.signup_bonus,
        strict_device_mode: settings.strict_device_mode,
        leaderboard_end_at: settings.leaderboard_end_at,
        lb_prize_1: settings.lb_prize_1,
        lb_prize_2: settings.lb_prize_2,
        lb_prize_3: settings.lb_prize_3,
        lb_prize_4_10: settings.lb_prize_4_10,
        penalty_amount: settings.penalty_amount,
        penalty_window_hours: settings.penalty_window_hours,
      },
      leaderboard: {
        ends_at: settings.leaderboard_end_at,
        prizes: [settings.lb_prize_1, settings.lb_prize_2, settings.lb_prize_3],
        prize_4_10: settings.lb_prize_4_10,
        entries: leaderboardEntries,
      },
      daily_ready: dailyReady,
      daily_cooldown_seconds: dailyCooldownSeconds,
      recent_shakes: recentShakes,
      recent_withdrawals: recentWithdrawals,
      recent_penalties: recentPenalties,
    });
  } catch (err) {
    console.error('[miniapp-state] error', err instanceof Error ? err.message : String(err));
    return jsonWithCors(
      request,
      {
        ok: false,
        reason: 'server_error',
        error: err instanceof Error ? err.message : 'Unable to load Mini App state.',
      },
      500
    );
  }
}

/**
 * POST /api/miniapp/claim-daily
 * Atomically claims daily bonus tree shakes (1..3 shakes per 24h).
 */
export async function handlePostClaimDailyShakes(
  request: Request,
  env: Env
): Promise<Response> {
  try {
    const body = (await request.json()) as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
    };

    const auth = await resolveMiniAppUserId(
      env,
      body.initData || '',
      body.user_id ?? body.uid
    );
    if (!auth.ok) {
      return jsonWithCors(
        request,
        { ok: false, reason: auth.reason, error: auth.error },
        auth.statusCode
      );
    }

    const userId = auth.userId;
    const ownerId = getOwnerId(env);
    const isOwner = userId === ownerId;
    const settings = await getSettings(env.DB, env);

    if (!isOwner && (!settings.tree_season_active || settings.maintenance)) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'season_paused', error: 'The Christmas Tree season is paused for maintenance.' },
        403
      );
    }

    const channelSync = await ensureMemberAndSync(env, userId, 'miniapp/claim-daily');
    if (!isOwner && !channelSync.allJoined) {
      return jsonWithCors(
        request,
        {
          ok: false,
          reason: 'channel_required',
          force_channels: channelSync.channels,
          missing_channels_count: channelSync.missingCount,
          error: 'Join all required Force Channels first!',
        },
        403
      );
    }

    const user = await getUser(env.DB, userId);
    if (!user || (!isOwner && !isUserDeviceVerificationValid(user, settings, ownerId))) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'device_required', error: 'Complete Device Shield verification first!' },
        403
      );
    }

    const res = await claimDailyBonusShakes(env.DB, env, userId);
    if (!res.ok) {
      return jsonWithCors(
        request,
        {
          ok: false,
          reason: 'daily_cooldown',
          cooldown_seconds: res.cooldownSeconds ?? 0,
          error: res.error || 'Daily bonus already claimed.',
        },
        400
      );
    }

    await sendPublicLog(
      env.DB,
      env,
      `🎅 <b>Daily Shakes Claimed</b>\n<blockquote>🆔 <b>UID:</b> <code>${userId}</code>\n🎁 <b>Added:</b> +${res.addedShakes} Shake${res.addedShakes === 1 ? '' : 's'}\n🎄 <b>Total Shakes:</b> ${res.shakesBalance}</blockquote>`
    );

    return jsonWithCors(request, {
      ok: true,
      added_shakes: res.addedShakes,
      shakes_balance: res.shakesBalance,
      daily_ready: false,
      daily_cooldown_seconds: res.cooldownSeconds ?? 86400,
    });
  } catch (err) {
    console.error('[miniapp-daily] error', err instanceof Error ? err.message : String(err));
    return jsonWithCors(
      request,
      { ok: false, reason: 'server_error', error: err instanceof Error ? err.message : 'Claim failed.' },
      500
    );
  }
}

/**
 * POST /api/shake-tree
 * Atomically decrements `shakes_balance`, rolls a random reward strictly between
 * `min_shake_reward` and `max_shake_reward`, logs to `shake_logs`, credits `users.balance`,
 * posts a masked log to LOGS_GROUP_ID (no inline buttons), and returns the winning amount.
 */
export async function handlePostShakeTree(
  request: Request,
  env: Env
): Promise<Response> {
  try {
    const body = (await request.json()) as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
    };

    const auth = await resolveMiniAppUserId(
      env,
      body.initData || '',
      body.user_id ?? body.uid
    );
    if (!auth.ok) {
      return jsonWithCors(
        request,
        { ok: false, reason: auth.reason, error: auth.error },
        auth.statusCode
      );
    }

    const userId = auth.userId;
    const ownerId = getOwnerId(env);
    const isOwner = userId === ownerId;
    const settings = await getSettings(env.DB, env);

    if (!isOwner && (!settings.tree_season_active || settings.maintenance)) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'season_paused', error: 'Santa is restocking the tree — back soon!' },
        403
      );
    }

    const channelSync = await ensureMemberAndSync(env, userId, 'shake-tree');
    if (!isOwner && !channelSync.allJoined) {
      return jsonWithCors(
        request,
        {
          ok: false,
          reason: 'channel_required',
          force_channels: channelSync.channels,
          missing_channels_count: channelSync.missingCount,
          error: 'Join all required Force Channels before shaking the tree.',
        },
        403
      );
    }

    const user = await getUser(env.DB, userId);
    if (!user || (!isOwner && !isUserDeviceVerificationValid(user, settings, ownerId))) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'device_required', error: 'Verify your device with Device Shield before shaking the tree.' },
        403
      );
    }

    const res = await shakeChristmasTree(env.DB, env, userId, 'tree_shake');
    if (!res.ok) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'no_shakes', error: res.error || 'No shakes available.' },
        400
      );
    }

    const reward = Number(res.rewardAmount ?? settings.min_shake_reward);
    const recentShakes = await getRecentShakeLogs(env.DB, userId, 15);

    await sendPublicLog(
      env.DB,
      env,
      `🎄 <b>Gift Tree Shake Drop (#${res.logId || 0})</b>\n` +
        `<blockquote>` +
        `🆔 <b>UID:</b> <code>${userId}</code>\n` +
        `🎁 <b>Reward:</b> <b>+₹${reward.toFixed(2)}</b>\n` +
        `✨ <b>Shakes Left:</b> ${res.shakesBalance ?? 0}` +
        `</blockquote>`
    );

    return jsonWithCors(request, {
      ok: true,
      log_id: res.logId ?? 0,
      reward_amount: reward,
      shakes_balance: res.shakesBalance ?? 0,
      total_shakes_used: res.totalShakesUsed ?? 0,
      balance: res.balance ?? 0,
      total_earned: res.totalEarned ?? 0,
      min_shake_reward: res.minReward ?? settings.min_shake_reward,
      max_shake_reward: res.maxReward ?? settings.max_shake_reward,
      recent_shakes: recentShakes,
    });
  } catch (err) {
    console.error('[shake-tree] error', err instanceof Error ? err.message : String(err));
    return jsonWithCors(
      request,
      { ok: false, reason: 'server_error', error: err instanceof Error ? err.message : 'Shake failed.' },
      500
    );
  }
}

/**
 * POST /api/miniapp/withdraw
 * Directly reads/writes the exact same D1 `withdrawals` & `users.balance` tables as the bot.
 */
export async function handlePostMiniAppWithdraw(
  request: Request,
  env: Env
): Promise<Response> {
  try {
    const body = (await request.json()) as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
      upi_id?: string;
      amount?: number | string;
    };

    const auth = await resolveMiniAppUserId(
      env,
      body.initData || '',
      body.user_id ?? body.uid
    );
    if (!auth.ok) {
      return jsonWithCors(
        request,
        { ok: false, reason: auth.reason, error: auth.error },
        auth.statusCode
      );
    }

    const userId = auth.userId;
    const ownerId = getOwnerId(env);
    const isOwner = userId === ownerId;
    const settings = await getSettings(env.DB, env);

    const upiId = String(body.upi_id || '').trim();
    const amount = Math.round(Number(body.amount) * 100) / 100;

    if (!/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}$/.test(upiId)) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'invalid_upi', error: 'Enter a valid UPI ID (e.g. name@okaxis).' },
        400
      );
    }

    if (!Number.isFinite(amount) || amount < settings.min_withdraw) {
      return jsonWithCors(
        request,
        {
          ok: false,
          reason: 'below_min_withdraw',
          error: `Minimum withdrawal is ₹${settings.min_withdraw}.`,
        },
        400
      );
    }

    const channelSync = await ensureMemberAndSync(env, userId, 'miniapp/withdraw');
    if (!isOwner && !channelSync.allJoined) {
      return jsonWithCors(
        request,
        {
          ok: false,
          reason: 'channel_required',
          force_channels: channelSync.channels,
          missing_channels_count: channelSync.missingCount,
          error: 'Please stay joined in all required Force Channels to withdraw.',
        },
        403
      );
    }

    const user = await getUser(env.DB, userId);
    if (!user || (!isOwner && !isUserDeviceVerificationValid(user, settings, ownerId))) {
      return jsonWithCors(
        request,
        {
          ok: false,
          reason: 'device_required',
          error: 'Device Shield verification is required before withdrawing.',
        },
        403
      );
    }

    // Persist latest UPI ID so bot & Mini App remain synced
    await env.DB.prepare(
      'UPDATE users SET upi_id = ?, updated_at = unixepoch() WHERE user_id = ?'
    )
      .bind(upiId, userId)
      .run();

    const wd = await createWithdrawalRequest(env.DB, userId, amount, upiId);
    if (!wd.ok) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'insufficient_balance', error: wd.error || 'Insufficient balance.' },
        400
      );
    }

    const updated = await getUser(env.DB, userId);
    const recentWithdrawals = await getRecentWithdrawals(env.DB, userId, 15);

    await sendMessage(
      env.BOT_TOKEN,
      userId,
      `🎅 <b>Withdrawal Queued (#${wd.withdrawalId})</b>\n\n` +
        `<i>Your festive payout request is now in the review queue!</i>\n\n` +
        `<blockquote>` +
        `🆔 <b>UID:</b> <code>${userId}</code>\n` +
        `💵 <b>Amount:</b> <b>₹${amount.toFixed(2)}</b>\n` +
        `📲 <b>UPI ID:</b> <code>${escapeHtml(upiId)}</code>\n` +
        `⏳ <b>Status:</b> Pending Review` +
        `</blockquote>`
    );

    await sendPublicLog(
      env.DB,
      env,
      `💸 <b>Withdrawal Request (#${wd.withdrawalId})</b>\n` +
        `<blockquote>` +
        `🆔 <b>UID:</b> <code>${userId}</code>\n` +
        `💵 <b>Amount:</b> ₹${amount.toFixed(2)}\n` +
        `📲 <b>UPI:</b> <code>${escapeHtml(maskUpi(upiId))}</code>\n` +
        `📌 <b>Status:</b> Pending (Mini App)` +
        `</blockquote>`
    );

    return jsonWithCors(request, {
      ok: true,
      withdrawal_id: wd.withdrawalId,
      balance: Number(updated?.balance ?? Math.max(0, user.balance - amount)),
      upi_id: upiId,
      recent_withdrawals: recentWithdrawals,
      message: `Withdrawal #${wd.withdrawalId} for ₹${amount.toFixed(2)} submitted!`,
    });
  } catch (err) {
    console.error('[miniapp-withdraw] error', err instanceof Error ? err.message : String(err));
    return jsonWithCors(
      request,
      { ok: false, reason: 'server_error', error: err instanceof Error ? err.message : 'Withdrawal failed.' },
      500
    );
  }
}

/**
 * POST /api/miniapp/redeem-code
 * Atomic gift code redemption from the Mini App (shares exact D1 table & rules with bot).
 */
export async function handlePostMiniAppRedeemCode(
  request: Request,
  env: Env
): Promise<Response> {
  try {
    const body = (await request.json()) as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
      code?: string;
    };

    const auth = await resolveMiniAppUserId(
      env,
      body.initData || '',
      body.user_id ?? body.uid
    );
    if (!auth.ok) {
      return jsonWithCors(
        request,
        { ok: false, reason: auth.reason, error: auth.error },
        auth.statusCode
      );
    }

    const userId = auth.userId;
    const ownerId = getOwnerId(env);
    const isOwner = userId === ownerId;
    const settings = await getSettings(env.DB, env);

    if (!isOwner && (!settings.tree_season_active || settings.maintenance)) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'season_paused', error: 'The Snow Vault is paused for restocking.' },
        403
      );
    }

    const channelSync = await ensureMemberAndSync(env, userId, 'miniapp/redeem-code');
    if (!isOwner && !channelSync.allJoined) {
      return jsonWithCors(
        request,
        {
          ok: false,
          reason: 'channel_required',
          force_channels: channelSync.channels,
          missing_channels_count: channelSync.missingCount,
          error: 'Join all required Force Channels first!',
        },
        403
      );
    }

    const user = await getUser(env.DB, userId);
    if (!user || (!isOwner && !isUserDeviceVerificationValid(user, settings, ownerId))) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'device_required', error: 'Complete Device Shield verification first!' },
        403
      );
    }

    const rawCode = String(body.code || '').trim().toUpperCase();
    const res = await redeemGiftCode(env.DB, userId, rawCode);
    if (!res.ok) {
      return jsonWithCors(
        request,
        { ok: false, reason: 'gift_rejected', error: res.error || 'Gift code rejected.' },
        400
      );
    }

    await sendPublicLog(
      env.DB,
      env,
      `🎟️ <b>Gift Code Redeemed (Mini App)</b>\n<blockquote>🆔 <b>UID:</b> <code>${userId}</code>\n🏷️ <b>Code:</b> <code>${escapeHtml(rawCode)}</code>\n💰 <b>Amount:</b> +₹${Number(res.amount).toFixed(2)}</blockquote>`
    );

    const updated = await getUser(env.DB, userId);
    return jsonWithCors(request, {
      ok: true,
      code: rawCode,
      amount: Number(res.amount ?? 0),
      balance: Number(updated?.balance ?? res.balance ?? user.balance),
      total_earned: Number(updated?.total_earned ?? user.total_earned),
      message: `Gift code ${rawCode} unlocked! +₹${Number(res.amount).toFixed(2)} added to your vault.`,
    });
  } catch (err) {
    console.error('[miniapp-redeem] error', err instanceof Error ? err.message : String(err));
    return jsonWithCors(
      request,
      { ok: false, reason: 'server_error', error: err instanceof Error ? err.message : 'Redemption failed.' },
      500
    );
  }
}

/**
 * POST /api/miniapp/leaderboard
 * Returns live Top 3 inviters, prize pool, and countdown end timestamp.
 */
export async function handlePostMiniAppLeaderboard(
  request: Request,
  env: Env
): Promise<Response> {
  try {
    const body = (await request.json()) as {
      initData?: string;
      uid?: number | string;
      user_id?: number | string;
    };

    const auth = await resolveMiniAppUserId(
      env,
      body.initData || '',
      body.user_id ?? body.uid
    );
    if (!auth.ok) {
      return jsonWithCors(
        request,
        { ok: false, reason: auth.reason, error: auth.error },
        auth.statusCode
      );
    }

    const [settings, entries, user] = await Promise.all([
      getSettings(env.DB, env),
      getTopReferrers(env.DB, env, 10),
      getUser(env.DB, auth.userId),
    ]);
    const liveReferralCount = await getLiveReferralCount(
      env.DB,
      auth.userId,
      user?.referral_count ?? 0
    );

    return jsonWithCors(request, {
      ok: true,
      ends_at: settings.leaderboard_end_at,
      prizes: [settings.lb_prize_1, settings.lb_prize_2, settings.lb_prize_3],
      prize_4_10: settings.lb_prize_4_10,
      entries,
      my_referrals: liveReferralCount,
    });
  } catch (err) {
    console.error('[miniapp-leaderboard] error', err instanceof Error ? err.message : String(err));
    return jsonWithCors(
      request,
      { ok: false, reason: 'server_error', error: 'Unable to load leaderboard.' },
      500
    );
  }
}
