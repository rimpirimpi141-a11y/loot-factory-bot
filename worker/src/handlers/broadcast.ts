import { sendMessage, sendPublicLog, sleep } from '../telegram';
import { BroadcastJobRow, Env } from '../types';

const BATCH_SIZE = 25;
const MAX_BATCHES_PER_INVOCATION = 8; // Up to 200 users per invocation before self-chaining/cron resume

/**
 * Generates an internal auth token derived from BOT_TOKEN so self-chained
 * /internal/broadcast-tick requests cannot be spoofed externally.
 */
export async function computeInternalSecret(botToken: string): Promise<string> {
  const bytes = new TextEncoder().encode(`ssv-broadcast::${botToken}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function createBroadcastJob(
  db: D1Database,
  adminId: number,
  messageHtml: string
): Promise<BroadcastJobRow> {
  // Cancel any stale running/paused jobs first so one active cursor runs cleanly
  await db
    .prepare(
      `UPDATE broadcast_jobs
       SET status = 'cancelled', updated_at = unixepoch()
       WHERE status IN ('running', 'paused')`
    )
    .run();

  const countRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM users WHERE COALESCE(is_banned, 0) = 0')
    .first<{ cnt: number }>();
  const totalUsers = Number(countRow?.cnt ?? 0);

  const inserted = await db
    .prepare(
      `INSERT INTO broadcast_jobs (
         admin_id, message_html, status, last_user_id,
         total_users, sent_count, blocked_count, deactivated_count, failed_count,
         next_retry_at, created_at, updated_at
       ) VALUES (?, ?, 'running', 0, ?, 0, 0, 0, 0, 0, unixepoch(), unixepoch())`
    )
    .bind(adminId, messageHtml, totalUsers)
    .run();

  const jobId = Number(inserted.meta?.last_row_id ?? 0);
  const job = await db
    .prepare('SELECT * FROM broadcast_jobs WHERE id = ?')
    .bind(jobId)
    .first<BroadcastJobRow>();

  if (!job) throw new Error('Failed to create broadcast job');
  return job;
}

/**
 * Resumable D1 Cursor Broadcast Engine:
 * - Queries `users WHERE user_id > last_user_id AND COALESCE(is_banned, 0) = 0 ORDER BY user_id ASC LIMIT 25`
 * - Persists `last_user_id` cursor + delivery counters in `broadcast_jobs` after EVERY batch
 * - Respects exact Telegram `429 retry_after` backoff
 * - Skips & counts `403` (blocked) and `400` (deactivated/chat not found)
 * - Self-chains via `/internal/broadcast-tick` (logging failures instead of silently swallowing)
 *   AND recovers automatically via the 1-minute Cron trigger (`scheduled`) or Admin "Send Next Batch".
 */
export async function processBroadcastTick(
  env: Env,
  ctx: ExecutionContext,
  originUrl: string,
  jobId: number
): Promise<{
  status: string;
  sentDelta: number;
  failedDelta: number;
  remainingEstimate: number;
}> {
  let sentDeltaTotal = 0;
  let failedDeltaTotal = 0;
  let lastStatus = 'running';

  for (let batchIdx = 0; batchIdx < MAX_BATCHES_PER_INVOCATION; batchIdx++) {
    const job = await env.DB.prepare('SELECT * FROM broadcast_jobs WHERE id = ?')
      .bind(jobId)
      .first<BroadcastJobRow>();

    if (!job || job.status !== 'running') {
      lastStatus = job?.status || 'missing';
      return { status: lastStatus, sentDelta: sentDeltaTotal, failedDelta: failedDeltaTotal, remainingEstimate: 0 };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (job.next_retry_at > nowSec) {
      const remainingWait = job.next_retry_at - nowSec;
      if (remainingWait > 15) {
        return {
          status: 'rate_limited',
          sentDelta: sentDeltaTotal,
          failedDelta: failedDeltaTotal,
          remainingEstimate: Math.max(0, job.total_users - job.sent_count - job.blocked_count - job.deactivated_count - job.failed_count),
        };
      }
      await sleep(remainingWait * 1000);
    }

    const usersResult = await env.DB.prepare(
      `SELECT user_id FROM users
       WHERE user_id > ? AND COALESCE(is_banned, 0) = 0
       ORDER BY user_id ASC
       LIMIT ?`
    )
      .bind(job.last_user_id, BATCH_SIZE)
      .all<{ user_id: number }>();

    const batch = usersResult.results || [];

    // Cursor reached end of user table -> atomically mark job completed once
    if (batch.length === 0) {
      const mark = await env.DB.prepare(
        `UPDATE broadcast_jobs
         SET status = 'completed', next_retry_at = 0, updated_at = unixepoch()
         WHERE id = ? AND status = 'running'`
      )
        .bind(job.id)
        .run();

      lastStatus = 'completed';

      if ((mark.meta?.changes ?? 0) === 1) {
        const finished = await env.DB.prepare('SELECT * FROM broadcast_jobs WHERE id = ?')
          .bind(job.id)
          .first<BroadcastJobRow>();

        if (finished) {
          await sendMessage(
            env.BOT_TOKEN,
            finished.admin_id,
            `🎄 <b>Broadcast Completed (#${finished.id})</b>\n\n` +
              `<blockquote>` +
              `👥 <b>Target Users:</b> ${finished.total_users}\n` +
              `📨 <b>Delivered:</b> <b>${finished.sent_count}</b>\n` +
              `🚫 <b>Blocked (403):</b> ${finished.blocked_count}\n` +
              `💀 <b>Deactivated (400):</b> ${finished.deactivated_count}\n` +
              `⚠️ <b>Other Failed:</b> ${finished.failed_count}` +
              `</blockquote>`
          );

          await sendPublicLog(
            env.DB,
            env,
            `📣 <b>Broadcast Summary (#${finished.id})</b>\n` +
              `<blockquote>` +
              `📨 <b>Delivered:</b> ${finished.sent_count} / ${finished.total_users}\n` +
              `🚫 <b>Blocked:</b> ${finished.blocked_count}\n` +
              `💀 <b>Deactivated:</b> ${finished.deactivated_count}\n` +
              `⚠️ <b>Failed:</b> ${finished.failed_count}` +
              `</blockquote>`
          );
        }
      }
      return { status: 'completed', sentDelta: sentDeltaTotal, failedDelta: failedDeltaTotal, remainingEstimate: 0 };
    }

    let sent = 0;
    let blocked = 0;
    let deactivated = 0;
    let failed = 0;
    let nextCursor = job.last_user_id;
    let hitLongRateLimit = false;

    for (let i = 0; i < batch.length; i++) {
      const u = batch[i];

      // Re-check pause/cancel mid-batch every 5 messages so admin stops take effect promptly
      if (i > 0 && i % 5 === 0) {
        const check = await env.DB.prepare(
          'SELECT status FROM broadcast_jobs WHERE id = ?'
        )
          .bind(job.id)
          .first<{ status: string }>();
        if (!check || check.status !== 'running') {
          await env.DB.prepare(
            `UPDATE broadcast_jobs
             SET last_user_id = ?,
                 sent_count = sent_count + ?,
                 blocked_count = blocked_count + ?,
                 deactivated_count = deactivated_count + ?,
                 failed_count = failed_count + ?,
                 updated_at = unixepoch()
             WHERE id = ?`
          )
            .bind(nextCursor, sent, blocked, deactivated, failed, job.id)
            .run();
          sentDeltaTotal += sent;
          failedDeltaTotal += blocked + deactivated + failed;
          return { status: check?.status || 'paused', sentDelta: sentDeltaTotal, failedDelta: failedDeltaTotal, remainingEstimate: 0 };
        }
      }

      let res = await sendMessage(env.BOT_TOKEN, u.user_id, job.message_html);

      // Exact Telegram 429 retry_after backoff
      if (!res.ok && res.error_code === 429) {
        const retryAfter = Math.max(1, Number(res.parameters?.retry_after ?? 3));
        if (retryAfter <= 12) {
          await sleep(retryAfter * 1000 + 300);
          res = await sendMessage(env.BOT_TOKEN, u.user_id, job.message_html);
        } else {
          // Persist cursor BEFORE this user and schedule retry_after timestamp
          await env.DB.prepare(
            `UPDATE broadcast_jobs
             SET last_user_id = ?,
                 sent_count = sent_count + ?,
                 blocked_count = blocked_count + ?,
                 deactivated_count = deactivated_count + ?,
                 failed_count = failed_count + ?,
                 next_retry_at = ?,
                 updated_at = unixepoch()
             WHERE id = ?`
          )
            .bind(
              nextCursor,
              sent,
              blocked,
              deactivated,
              failed,
              Math.floor(Date.now() / 1000) + retryAfter,
              job.id
            )
            .run();
          sentDeltaTotal += sent;
          failedDeltaTotal += blocked + deactivated + failed;
          hitLongRateLimit = true;
          lastStatus = 'rate_limited';
          break;
        }
      }

      nextCursor = u.user_id;

      if (res.ok) {
        sent++;
      } else if (res.error_code === 403) {
        blocked++;
      } else if (res.error_code === 400) {
        deactivated++;
      } else {
        failed++;
      }

      // Safe spacing (~25 msg/sec, comfortably below Telegram's 30 msg/sec global cap)
      await sleep(40);
    }

    sentDeltaTotal += sent;
    failedDeltaTotal += blocked + deactivated + failed;

    if (!hitLongRateLimit) {
      await env.DB.prepare(
        `UPDATE broadcast_jobs
         SET last_user_id = ?,
             sent_count = sent_count + ?,
             blocked_count = blocked_count + ?,
             deactivated_count = deactivated_count + ?,
             failed_count = failed_count + ?,
             next_retry_at = 0,
             updated_at = unixepoch()
         WHERE id = ?`
      )
        .bind(nextCursor, sent, blocked, deactivated, failed, job.id)
        .run();
    } else {
      break;
    }
  }

  // Self-chain next invocation via waitUntil if job is still running
  const stillRunning = await env.DB.prepare(
    `SELECT id, status, total_users, sent_count, blocked_count, deactivated_count, failed_count, next_retry_at
     FROM broadcast_jobs WHERE id = ?`
  )
    .bind(jobId)
    .first<BroadcastJobRow>();

  const remainingEstimate = stillRunning
    ? Math.max(
        0,
        stillRunning.total_users -
          stillRunning.sent_count -
          stillRunning.blocked_count -
          stillRunning.deactivated_count -
          stillRunning.failed_count
      )
    : 0;

  if (stillRunning && stillRunning.status === 'running' && stillRunning.next_retry_at <= Math.floor(Date.now() / 1000)) {
    try {
      const parsedOrigin = new URL(originUrl).origin;
      const secret = await computeInternalSecret(env.BOT_TOKEN);
      const tickUrl = `${parsedOrigin}/internal/broadcast-tick`;
      ctx.waitUntil(
        fetch(tickUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Broadcast-Secret': secret,
          },
          body: JSON.stringify({ jobId }),
        })
          .then((r) => {
            if (!r.ok) {
              console.warn('[broadcast-chain] HTTP', r.status, 'for job', jobId);
            }
          })
          .catch((err) => {
            console.warn('[broadcast-chain] fetch error (cron will resume):', err instanceof Error ? err.message : String(err));
          })
      );
    } catch (err) {
      console.warn('[broadcast-chain] invalid origin URL:', err instanceof Error ? err.message : String(err));
    }
  }

  return {
    status: stillRunning?.status || lastStatus,
    sentDelta: sentDeltaTotal,
    failedDelta: failedDeltaTotal,
    remainingEstimate,
  };
}

export async function resumeAnyRunningBroadcast(
  env: Env,
  ctx: ExecutionContext,
  originUrl: string
): Promise<void> {
  const running = await env.DB.prepare(
    `SELECT id FROM broadcast_jobs
     WHERE status = 'running' AND next_retry_at <= unixepoch()
     ORDER BY id DESC LIMIT 1`
  ).first<{ id: number }>();

  if (running) {
    await processBroadcastTick(env, ctx, originUrl, running.id);
  }
}
