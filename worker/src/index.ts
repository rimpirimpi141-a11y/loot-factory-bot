import { ensureSchema, getDefaultLogsGroupId, getOwnerId, isAdmin } from './db';
import {
  handleAdminCallback,
  handleAdminTextInput,
  openAdminPanel,
} from './handlers/admin';
import {
  computeInternalSecret,
  processBroadcastTick,
  resumeAnyRunningBroadcast,
} from './handlers/broadcast';
import {
  handleChatJoinRequestUpdate,
  handleChatMemberUpdate,
  handleMyChatMemberUpdate,
} from './handlers/chatMember';
import {
  handlePostClaimDailyShakes,
  handlePostMiniAppLeaderboard,
  handlePostMiniAppRedeemCode,
  handlePostMiniAppState,
  handlePostMiniAppWithdraw,
  handlePostShakeTree,
} from './handlers/miniapp';
import {
  handleStartCommand,
  handleUserCallback,
  handleUserTextAction,
} from './handlers/user';
import {
  handleGetVerify,
  handleOptionsVerify,
  handlePostVerifyDevice,
  handlePostVerifyStatus,
  jsonWithCors,
} from './handlers/verify';
import { Env, TelegramUpdate } from './types';

const CORS_POST_PATHS = new Set([
  '/api/verify-device',
  '/api/verify-status',
  '/api/miniapp/state',
  '/api/miniapp/claim-daily',
  '/api/shake-tree',
  '/api/miniapp/redeem-code',
  '/api/miniapp/leaderboard',
  '/api/miniapp/withdraw',
]);

async function runApiRoute(
  request: Request,
  env: Env,
  routeName: string,
  handler: () => Promise<Response>
): Promise<Response> {
  try {
    await ensureSchema(env.DB, {
      logsGroupId: getDefaultLogsGroupId(env),
      ownerId: getOwnerId(env),
    });
    return await handler();
  } catch (err) {
    console.error(`[api-error] ${routeName}:`, err instanceof Error ? err.message : String(err));
    return jsonWithCors(
      request,
      {
        ok: false,
        reason: 'server_error',
        error: 'Temporary server error. Please try again in a moment.',
      },
      500
    );
  }
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return Response.json({ ok: false, error: 'Invalid request URL' }, { status: 400 });
    }
    const { pathname } = url;

    try {
      // 1. Health Endpoint (always handled by Worker, triggers memoized schema check)
      if (request.method === 'GET' && pathname === '/health') {
        const schema = await ensureSchema(env.DB, {
          logsGroupId: getDefaultLogsGroupId(env),
          ownerId: getOwnerId(env),
        });
        return Response.json({
          ok: true,
          service: env.BOT_NAME || "Santa's Snow Vault",
          ownerId: getOwnerId(env),
          schemaReady: schema.ok,
          routes: [
            '/webhook',
            '/verify',
            '/api/verify-status',
            '/api/verify-device',
            '/api/miniapp/state',
            '/api/miniapp/claim-daily',
            '/api/shake-tree',
            '/api/miniapp/redeem-code',
            '/api/miniapp/leaderboard',
            '/api/miniapp/withdraw',
            '/internal/broadcast-tick',
          ],
        });
      }

      // 2. Device Fingerprinting Verification Web / Mini App
      if (request.method === 'GET' && pathname === '/verify') {
        return handleGetVerify(request);
      }

      // 3. CORS Preflight for cross-origin Mini App -> Worker calls
      if (request.method === 'OPTIONS' && CORS_POST_PATHS.has(pathname)) {
        return handleOptionsVerify(request);
      }

      // 4. Authenticated Mini App Verification Status Check
      if (request.method === 'POST' && pathname === '/api/verify-status') {
        return runApiRoute(request, env, pathname, () => handlePostVerifyStatus(request, env));
      }

      // 5. Server-side Device Verification & Strict Cluster Tracking API
      if (request.method === 'POST' && pathname === '/api/verify-device') {
        return runApiRoute(request, env, pathname, () => handlePostVerifyDevice(request, env));
      }

      // 5b. Christmas Mini App APIs (State, Daily Bonus Shakes, Shake Tree, Codes, Leaderboard, Withdraw)
      if (request.method === 'POST' && pathname === '/api/miniapp/state') {
        return runApiRoute(request, env, pathname, () => handlePostMiniAppState(request, env));
      }

      if (request.method === 'POST' && pathname === '/api/miniapp/claim-daily') {
        return runApiRoute(request, env, pathname, () => handlePostClaimDailyShakes(request, env));
      }

      if (request.method === 'POST' && pathname === '/api/shake-tree') {
        return runApiRoute(request, env, pathname, () => handlePostShakeTree(request, env));
      }

      if (request.method === 'POST' && pathname === '/api/miniapp/redeem-code') {
        return runApiRoute(request, env, pathname, () => handlePostMiniAppRedeemCode(request, env));
      }

      if (request.method === 'POST' && pathname === '/api/miniapp/leaderboard') {
        return runApiRoute(request, env, pathname, () => handlePostMiniAppLeaderboard(request, env));
      }

      if (request.method === 'POST' && pathname === '/api/miniapp/withdraw') {
        return runApiRoute(request, env, pathname, () => handlePostMiniAppWithdraw(request, env));
      }

      // 5c. Internal Self-Chaining Broadcast Cursor Tick
      if (request.method === 'POST' && pathname === '/internal/broadcast-tick') {
        const provided = request.headers.get('X-Broadcast-Secret') || '';
        const expected = await computeInternalSecret(env.BOT_TOKEN);
        if (provided !== expected) {
          return new Response('Unauthorized', { status: 401 });
        }
        await ensureSchema(env.DB, {
          logsGroupId: getDefaultLogsGroupId(env),
          ownerId: getOwnerId(env),
        });
        const body = (await request.json().catch(() => ({}))) as { jobId?: number };
        if (body.jobId) {
          ctx.waitUntil(processBroadcastTick(env, ctx, url.origin, Number(body.jobId)));
        }
        return Response.json({ ok: true });
      }

      // 6. Telegram Bot Webhook Endpoint (message, callback_query, my_chat_member, chat_member, chat_join_request)
      if (request.method === 'POST' && pathname === '/webhook') {
        if (env.WEBHOOK_SECRET) {
          const headerSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
          if (headerSecret !== env.WEBHOOK_SECRET) {
            return new Response('Forbidden', { status: 403 });
          }
        }

        try {
          await ensureSchema(env.DB, {
            logsGroupId: getDefaultLogsGroupId(env),
            ownerId: getOwnerId(env),
          });

          const rawText = await request.text();
          if (!rawText) return Response.json({ ok: true });
          const update = JSON.parse(rawText) as TelegramUpdate;

          if (update.my_chat_member) {
            await handleMyChatMemberUpdate(env, update.my_chat_member);
          } else if (update.chat_join_request) {
            await handleChatJoinRequestUpdate(env, update.chat_join_request);
          } else if (update.chat_member) {
            await handleChatMemberUpdate(env, update.chat_member);
          } else if (update.message) {
            const msg = update.message;
            if (msg.chat?.type === 'private') {
              const text = (msg.text || '').trim();

              if (text.startsWith('/start')) {
                const arg = text.split(/\s+/)[1];
                await handleStartCommand(env, msg, url.origin, arg);
              } else if (text === '/admin' || text === 'Admin Panel' || text === '🛠️ Admin Vault') {
                if (msg.from) {
                  await openAdminPanel(env, msg.chat.id, msg.from.id);
                }
              } else {
                const handledByAdmin =
                  msg.from && (await isAdmin(env.DB, env, msg.from.id))
                    ? await handleAdminTextInput(env, ctx, msg, url.origin)
                    : false;

                if (!handledByAdmin) {
                  await handleUserTextAction(env, msg, url.origin);
                }
              }
            }
          } else if (update.callback_query) {
            const cb = update.callback_query;
            const handledAdmin = await handleAdminCallback(env, ctx, cb, url.origin);
            if (!handledAdmin) {
              await handleUserCallback(env, cb, url.origin);
            }
          }

          return Response.json({ ok: true });
        } catch (err) {
          // Always return HTTP 200 so Telegram never queues endless retry storms
          console.error('[webhook-error]', err instanceof Error ? err.message : String(err));
          return Response.json({ ok: true });
        }
      }

      // 7. Serve static Vite Mini App assets (e.g. /, /assets/*) when ASSETS binding is present
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      if (request.method === 'GET' && pathname === '/') {
        return Response.json({
          ok: true,
          service: env.BOT_NAME || "Santa's Snow Vault",
          ownerId: getOwnerId(env),
          routes: [
            '/webhook',
            '/verify',
            '/api/verify-status',
            '/api/verify-device',
            '/api/miniapp/state',
            '/api/miniapp/claim-daily',
            '/api/shake-tree',
            '/api/miniapp/redeem-code',
            '/api/miniapp/leaderboard',
            '/api/miniapp/withdraw',
          ],
        });
      }

      return new Response('Not Found', { status: 404 });
    } catch (err) {
      console.error('[worker-fetch-error]', pathname, err instanceof Error ? err.message : String(err));
      if (pathname.startsWith('/api/')) {
        return jsonWithCors(
          request,
          { ok: false, reason: 'server_error', error: 'Unexpected server error.' },
          500
        );
      }
      if (pathname === '/webhook') {
        return Response.json({ ok: true });
      }
      return Response.json({ ok: false, error: 'Internal Server Error' }, { status: 500 });
    }
  },

  /**
   * Cron Dead-Man's-Switch Recovery:
   * Automatically resumes any `running` broadcast_jobs cursor if a long 429 retry_after
   * pause elapsed or an isolate restarted mid-delivery.
   */
  async scheduled(
    _event: ScheduledEvent,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    try {
      await ensureSchema(env.DB, {
        logsGroupId: getDefaultLogsGroupId(env),
        ownerId: getOwnerId(env),
      });
      const fallbackOrigin = env.VERIFY_APP_URL
        ? new URL(env.VERIFY_APP_URL).origin
        : 'https://loot-factory-bot.workers.dev';
      ctx.waitUntil(resumeAnyRunningBroadcast(env, ctx, fallbackOrigin));
    } catch (err) {
      console.error('[scheduled-error]', err instanceof Error ? err.message : String(err));
    }
  },
};
