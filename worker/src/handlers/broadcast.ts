import { sendMessage, sendPublicLog, sleep } from '../telegram';
import { BroadcastJobRow, Env } from '../types';

const BATCH_SIZE = 25;
const MAX_BATCHES_PER_INVOCATION = 4; // 100 messages per Worker tick before self-chaining

/**
 * Generates an internal auth token derived from BOT_TOKEN so self-chained
 * /internal/broadcast-tick requests cannot be spoofed externally.
 */
export async function computeInternalSecret(botToken: string): Promise<string> {
  const bytes = new TextEncoder().encode(`lf-broadcast::${botToken}`);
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
    .prepare('SELECT COUNT(*) AS cnt FROM users WHERE is_banned = 0')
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
 * Resumable D1 Cursor Broadcast Engine (100% Delivery):
 * - Queries `users WHERE user_id > last_user_id AND is_banned = 0 ORDER BY user_id ASC LIMIT 25`
 * - Persists `last_user_id` cursor + delivery counters in `broadcast_jobs` after EVERY batch
 * - Respects exact Telegram `429 retry_after` backoff
 * - Skips & counts `403` (blocked) and `400` (deactivated/chat not found)
 * - Self-chains to `/internal/broadcast-tick` via `ctx.waitUntil` so 800+ users complete reliably
 */
export async function processBroadcastTick(
  env: Env,
  ctx: ExecutionContext,
  originUrl: string,
  jobId: number
): Promise<void> {
  for (let batchIdx = 0; batchIdx < MAX_BATCHES_PER_INVOCATION; batchIdx++) {
    const job = await env.DB.prepare('SELECT * FROM broadcast_jobs WHERE id = ?')
      .bind(jobId)
      .first<BroadcastJobRow>();

    if (!job || job.status !== 'running') return;

    const nowSec = Math.floor(Date.now() / 1000);
    if (job.next_retry_at > nowSec) {
      const waitMs = Math.min((job.next_retry_at - nowSec) * 1000, 12000);
      await sleep(waitMs);
    }

    const usersResult = await env.DB.prepare(
      `SELECT user_id FROM users
       WHERE user_id > ? AND is_banned = 0
       ORDER BY user_id ASC
       LIMIT ?`
    )
      .bind(job.last_user_id, BATCH_SIZE)
      .all<{ user_id: number }>();

    const batch = usersResult.results || [];

    // Cursor reached end of user table -> mark job completed
    if (batch.length === 0) {
      await env.DB.prepare(
        `UPDATE broadcast_jobs
         SET status = 'completed', updated_at = unixepoch()
         WHERE id = ? AND status = 'running'`
      )
        .bind(job.id)
        .run();

      const finished = await env.DB.prepare('SELECT * FROM broadcast_jobs WHERE id = ?')
        .bind(job.id)
        .first<BroadcastJobRow>();

      if (finished) {
        await sendMessage(
          env.BOT_TOKEN,
          finished.admin_id,
          `✅ <b>𝐁𝐫𝐨𝐚𝐝𝐜𝐚𝐬𝐭 𝐂𝐨𝐦𝐩𝐥𝐞𝐭𝐞𝐝 (#${finished.id})</b>\n\n` +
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
          `📣 <b>𝐁𝐫𝐨𝐚𝐝𝐜𝐚𝐬𝐭 𝐒𝐮𝐦𝐦𝐚𝐫𝐲 (#${finished.id})</b>\n` +
            `<blockquote>` +
            `📨 <b>Delivered:</b> ${finished.sent_count} / ${finished.total_users}\n` +
            `🚫 <b>Blocked:</b> ${finished.blocked_count}\n` +
            `💀 <b>Deactivated:</b> ${finished.deactivated_count}` +
            `</blockquote>`
        );
      }
      return;
    }

    let sent = 0;
    let blocked = 0;
    let deactivated = 0;
    let failed = 0;
    let nextCursor = job.last_user_id;
    let hitLongRateLimit = false;

    for (const u of batch) {
      // Re-check pause/cancel mid-batch every 10 messages
      if ((sent + blocked + deactivated + failed) % 10 === 0) {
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
          return;
        }
      }

      let res = await sendMessage(env.BOT_TOKEN, u.user_id, job.message_html);

      // Exact Telegram 429 retry_after backoff
      if (!res.ok && res.error_code === 429) {
        const retryAfter = Math.max(1, Number(res.parameters?.retry_after ?? 3));
        if (retryAfter <= 15) {
          await sleep(retryAfter * 1000 + 250);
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
          hitLongRateLimit = true;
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

      // Gentle ~35ms spacing (~28 msg/sec, safely within Telegram's 30 msg/sec ceiling)
      await sleep(35);
    }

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
      // Break out and let cron/self-chain pick up after retry_after
      break;
    }
  }

  // Self-chain next invocation via waitUntil if job is still running
  const stillRunning = await env.DB.prepare(
    'SELECT id, status FROM broadcast_jobs WHERE id = ?'
  )
    .bind(jobId)
    .first<{ id: number; status: string }>();

  if (stillRunning && stillRunning.status === 'running') {
    const secret = await computeInternalSecret(env.BOT_TOKEN);
    const tickUrl = `${originUrl.replace(/\/$/, '')}/internal/broadcast-tick`;
    ctx.waitUntil(
      fetch(tickUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Broadcast-Secret': secret,
        },
        body: JSON.stringify({ jobId }),
      }).catch(() => undefined)
    );
  }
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
