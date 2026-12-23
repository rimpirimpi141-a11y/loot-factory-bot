import { getSettings, hasRecordedChannelJoin, recordChannelJoinEvent } from './db';
import {
  Env,
  ForceChannelHealthStatus,
  ForceChannelRow,
  LOCKED_LOGS_GROUP_ID,
  ReplyMarkup,
  StyledInlineKeyboardButton,
  StyledKeyboardButton,
  TelegramChat,
} from './types';

export interface TelegramApiResponse<T = unknown> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: {
    retry_after?: number;
    migrate_to_chat_id?: number;
  };
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Strictly masks UPI IDs for Public Logs Group (-5448192668):
 * Example: "rahulverma@okaxis" -> "ra***@okaxis"
 */
export function maskUpi(upi: string | null | undefined): string {
  const clean = String(upi || '').trim();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return clean.length > 2 ? `${clean.slice(0, 2)}***` : '***';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***${domain}`;
}

/**
 * Strictly masks phone numbers or arbitrary sensitive strings:
 * Example: "9876543212" -> "98******12"
 */
export function maskPhoneOrDetail(val: string | null | undefined): string {
  const s = String(val || '').trim();
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}${'*'.repeat(Math.max(2, s.length - 4))}${s.slice(-2)}`;
}

/**
 * Recursively strips Bot API 9.4 `style` fields from reply_markup as a graceful
 * fallback if an older client proxy or Bot API server rejects `style` metadata.
 */
function stripButtonStyles(markup: ReplyMarkup): ReplyMarkup {
  if ('keyboard' in markup) {
    return {
      ...markup,
      keyboard: markup.keyboard.map((row) =>
        row.map(({ style: _ignored, ...rest }: StyledKeyboardButton) => rest)
      ),
    };
  }
  if ('inline_keyboard' in markup) {
    return {
      inline_keyboard: markup.inline_keyboard.map((row) =>
        row.map(({ style: _ignored, ...rest }: StyledInlineKeyboardButton) => rest)
      ),
    };
  }
  return markup;
}

export async function callTelegram<T = unknown>(
  botToken: string,
  method: string,
  payload: Record<string, unknown>
): Promise<TelegramApiResponse<T>> {
  if (!botToken || !botToken.trim()) {
    return {
      ok: false,
      error_code: 0,
      description: 'missing_bot_token',
    };
  }
  const url = `https://api.telegram.org/bot${botToken}/${method}`;

  const doFetch = async (bodyObj: Record<string, unknown>): Promise<TelegramApiResponse<T>> => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj),
      });
      const text = await res.text();
      if (!text) {
        return {
          ok: false,
          error_code: res.status || 0,
          description: `empty_response_http_${res.status}`,
        };
      }
      try {
        return JSON.parse(text) as TelegramApiResponse<T>;
      } catch {
        return {
          ok: false,
          error_code: res.status || 0,
          description: `invalid_json_http_${res.status}`,
        };
      }
    } catch (err) {
      return {
        ok: false,
        error_code: 0,
        description: err instanceof Error ? err.message : 'network_error',
      };
    }
  };

  let response = await doFetch(payload);

  // Graceful fallback for Bot API 9.4 `style` metadata if an upstream rejects it
  if (
    !response.ok &&
    response.error_code === 400 &&
    payload.reply_markup &&
    typeof response.description === 'string' &&
    /style|button|reply_markup|unknown field/i.test(response.description)
  ) {
    const fallbackPayload = {
      ...payload,
      reply_markup: stripButtonStyles(payload.reply_markup as ReplyMarkup),
    };
    response = await doFetch(fallbackPayload);
  }

  return response;
}

export async function sendMessage(
  botToken: string,
  chatId: number | string,
  text: string,
  options?: {
    reply_markup?: ReplyMarkup;
    disable_web_page_preview?: boolean;
    parse_mode?: 'HTML' | 'MarkdownV2';
  }
) {
  return callTelegram<{ message_id: number }>(botToken, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: options?.parse_mode ?? 'HTML',
    disable_web_page_preview: options?.disable_web_page_preview ?? true,
    ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
  });
}

export async function editMessageText(
  botToken: string,
  chatId: number | string,
  messageId: number,
  text: string,
  options?: {
    reply_markup?: { inline_keyboard: StyledInlineKeyboardButton[][] };
    disable_web_page_preview?: boolean;
  }
) {
  return callTelegram(botToken, 'editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: options?.disable_web_page_preview ?? true,
    ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
  });
}

export async function deleteMessage(
  botToken: string,
  chatId: number | string,
  messageId: number
) {
  return callTelegram(botToken, 'deleteMessage', {
    chat_id: chatId,
    message_id: messageId,
  });
}

export async function answerCallbackQuery(
  botToken: string,
  callbackQueryId: string,
  text?: string,
  showAlert = false
) {
  return callTelegram(botToken, 'answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    ...(text ? { text } : {}),
    show_alert: showAlert,
  });
}

export interface ParsedForceChannelInput {
  ok: boolean;
  error?: string;
  chatId: string | null;
  username: string | null;
  inviteLink: string | null;
  isPrivateInviteOnly: boolean;
  canonicalKey: string;
}

const RESERVED_TG_PATHS = new Set([
  'share',
  'addstickers',
  'addemoji',
  'proxy',
  'socks',
  'setlanguage',
  'iv',
  'login',
  's',
  'c',
  'boost',
  'msg',
]);

function normalizeInviteUrl(raw: string): string | null {
  const trimmed = raw.trim();
  const privateMatch = trimmed.match(
    /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:\+|joinchat\/)([A-Za-z0-9_-]{4,})(?:[/?#].*)?$/i
  );
  if (privateMatch) {
    const isJoinChat = /\/joinchat\//i.test(trimmed);
    const hash = privateMatch[1];
    return isJoinChat
      ? `https://t.me/joinchat/${hash}`
      : `https://t.me/+${hash}`;
  }
  return null;
}

/**
 * Universally parses Force Channel inputs in ANY format or pipe-separated order:
 * - Numeric chat ID: `-1001234567890` (or `-123456789`)
 * - `@username`
 * - Public link: `https://t.me/channelname`
 * - Private invite link: `https://t.me/+hash` or `https://t.me/joinchat/hash`
 * - Combined: `-1001234567890 | https://t.me/+hash` or `https://t.me/+hash | -1001234567890`
 */
export function parseForceChannelInput(rawInput: string): ParsedForceChannelInput {
  const tokens = String(rawInput || '')
    .split(/[\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return {
      ok: false,
      error: 'Enter a channel ID (-100...), @username, https://t.me/name, or private invite link.',
      chatId: null,
      username: null,
      inviteLink: null,
      isPrivateInviteOnly: false,
      canonicalKey: '',
    };
  }

  let chatId: string | null = null;
  let username: string | null = null;
  let inviteLink: string | null = null;
  const unrecognized: string[] = [];

  for (const token of tokens) {
    if (/^-\d{5,}$/.test(token)) {
      chatId = token;
      continue;
    }

    const priv = normalizeInviteUrl(token);
    if (priv) {
      inviteLink = priv;
      continue;
    }

    const atMatch = token.match(/^@([A-Za-z][A-Za-z0-9_]{3,})$/);
    if (atMatch) {
      username = atMatch[1];
      continue;
    }

    const pubMatch = token.match(
      /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{3,})(?:[/?#].*)?$/i
    );
    if (pubMatch) {
      const slug = pubMatch[1];
      if (!RESERVED_TG_PATHS.has(slug.toLowerCase())) {
        username = slug;
        if (!inviteLink) {
          inviteLink = `https://t.me/${slug}`;
        }
        continue;
      }
    }

    unrecognized.push(token);
  }

  if (!chatId && !username && !inviteLink) {
    return {
      ok: false,
      error: `Unrecognized channel format (${unrecognized.join(', ')}). Use -100..., @username, https://t.me/name, or https://t.me/+hash.`,
      chatId: null,
      username: null,
      inviteLink: null,
      isPrivateInviteOnly: false,
      canonicalKey: '',
    };
  }

  if (!inviteLink && username) {
    inviteLink = `https://t.me/${username}`;
  }

  const isPrivateInviteOnly = Boolean(inviteLink && !chatId && !username);
  const canonicalKey = chatId || (username ? `@${username}` : inviteLink || '');

  return {
    ok: true,
    chatId,
    username,
    inviteLink,
    isPrivateInviteOnly,
    canonicalKey,
  };
}

export function isResolvableChatRef(ref: string | null | undefined): boolean {
  const s = String(ref || '').trim();
  return /^-\d{5,}$/.test(s) || /^@[A-Za-z][A-Za-z0-9_]{3,}$/.test(s);
}

export function resolveChannelLookupRef(ch: ForceChannelRow): string | null {
  if (ch.chat_id && isResolvableChatRef(ch.chat_id)) return ch.chat_id.trim();
  if (ch.username && /^[A-Za-z][A-Za-z0-9_]{3,}$/.test(ch.username.trim())) {
    return `@${ch.username.trim()}`;
  }
  if (isResolvableChatRef(ch.channel_id)) return ch.channel_id.trim();
  const parsed = parseForceChannelInput(ch.channel_id);
  if (parsed.ok) {
    if (parsed.chatId) return parsed.chatId;
    if (parsed.username) return `@${parsed.username}`;
  }
  return null;
}

export function resolveChannelJoinUrl(ch: ForceChannelRow): string {
  const rawInvite = (ch.invite_link || '').trim();
  if (rawInvite && /^https?:\/\/(?:t\.me|telegram\.me)\//i.test(rawInvite)) {
    return rawInvite;
  }
  const uname = (ch.username || '').trim().replace(/^@/, '');
  if (uname) return `https://t.me/${uname}`;
  if (ch.channel_id.startsWith('@')) return `https://t.me/${ch.channel_id.slice(1)}`;
  if (/^https?:\/\/(?:t\.me|telegram\.me)\//i.test(ch.channel_id)) return ch.channel_id;
  return '';
}

export function getChannelMatchKeys(ch: ForceChannelRow): string[] {
  const keys = new Set<string>();
  const add = (val: string | null | undefined) => {
    const clean = String(val || '').trim().toLowerCase();
    if (clean) keys.add(clean);
  };
  add(ch.channel_id);
  add(ch.chat_id);
  if (ch.username) {
    const u = ch.username.replace(/^@/, '');
    add(u);
    add(`@${u}`);
  }
  const lookup = resolveChannelLookupRef(ch);
  add(lookup);
  return Array.from(keys);
}

let cachedBotId: number | null = null;
export async function getBotId(botToken: string): Promise<number | null> {
  if (cachedBotId) return cachedBotId;
  const me = await callTelegram<{ id?: number }>(botToken, 'getMe', {});
  if (me.ok && me.result?.id) {
    cachedBotId = Number(me.result.id);
    return cachedBotId;
  }
  return null;
}

export interface ChannelHealthResult {
  healthy: boolean;
  status: ForceChannelHealthStatus;
  chatId: string | null;
  username: string | null;
  title: string | null;
  inviteLink: string | null;
  botMemberStatus: string | null;
  reason: string;
}

/**
 * Validates channel reachability via `getChat` and verifies the bot is actually
 * an `administrator` or `creator` so Force Channel checks cannot silently break.
 */
export async function inspectForceChannelHealth(
  botToken: string,
  ch: ForceChannelRow
): Promise<ChannelHealthResult> {
  const lookupRef = resolveChannelLookupRef(ch);
  const existingInvite = ch.invite_link || null;

  if (!lookupRef) {
    return {
      healthy: false,
      status: 'needs_chat_id',
      chatId: null,
      username: ch.username || null,
      title: ch.title || 'Private Channel',
      inviteLink: existingInvite,
      botMemberStatus: null,
      reason: 'Private invite link needs numeric -100... chat_id (or add bot as admin / approve a join request).',
    };
  }

  const chatRes = await callTelegram<TelegramChat & { invite_link?: string }>(
    botToken,
    'getChat',
    { chat_id: lookupRef }
  );

  if (!chatRes.ok || !chatRes.result?.id) {
    const desc = chatRes.description || `HTTP/API error ${chatRes.error_code ?? 0}`;
    const isAdminOrAccess =
      /not found|kicked|forbidden|bot is not a member|chat not found|have no rights/i.test(desc);
    return {
      healthy: false,
      status: isAdminOrAccess ? 'missing_bot_admin' : 'error',
      chatId: ch.chat_id || (lookupRef.startsWith('-') ? lookupRef : null),
      username: ch.username || (lookupRef.startsWith('@') ? lookupRef.slice(1) : null),
      title: ch.title || lookupRef,
      inviteLink: existingInvite,
      botMemberStatus: null,
      reason: desc,
    };
  }

  const chat = chatRes.result;
  const resolvedChatId = String(chat.id);
  const resolvedUsername = chat.username || ch.username || null;
  const resolvedTitle = chat.title || (resolvedUsername ? `@${resolvedUsername}` : ch.title || resolvedChatId);
  const resolvedInvite =
    existingInvite ||
    chat.invite_link ||
    (resolvedUsername ? `https://t.me/${resolvedUsername}` : null);

  const botId = await getBotId(botToken);
  if (!botId) {
    return {
      healthy: false,
      status: 'error',
      chatId: resolvedChatId,
      username: resolvedUsername,
      title: resolvedTitle,
      inviteLink: resolvedInvite,
      botMemberStatus: null,
      reason: 'Could not determine bot ID via getMe.',
    };
  }

  const memberRes = await callTelegram<{ status: string }>(botToken, 'getChatMember', {
    chat_id: resolvedChatId,
    user_id: botId,
  });

  if (!memberRes.ok || !memberRes.result?.status) {
    return {
      healthy: false,
      status: 'missing_bot_admin',
      chatId: resolvedChatId,
      username: resolvedUsername,
      title: resolvedTitle,
      inviteLink: resolvedInvite,
      botMemberStatus: null,
      reason: memberRes.description || 'Bot cannot inspect members in this channel.',
    };
  }

  const botStatus = memberRes.result.status;
  const isBotAdmin = botStatus === 'administrator' || botStatus === 'creator';

  if (!isBotAdmin) {
    return {
      healthy: false,
      status: 'missing_bot_admin',
      chatId: resolvedChatId,
      username: resolvedUsername,
      title: resolvedTitle,
      inviteLink: resolvedInvite,
      botMemberStatus: botStatus,
      reason: `Bot role is "${botStatus}" — promote bot to Admin to enable strict checks.`,
    };
  }

  return {
    healthy: true,
    status: 'ok',
    chatId: resolvedChatId,
    username: resolvedUsername,
    title: resolvedTitle,
    inviteLink: resolvedInvite,
    botMemberStatus: botStatus,
    reason: 'OK — bot is admin and ready for strict verification.',
  };
}

export interface ChannelCheckDiagnostic {
  channel_id: string;
  chat_id: string | null;
  title: string;
  join_url: string;
  ok: boolean;
  method: 'getChatMember' | 'd1_fallback' | 'missing_chat_id' | 'failed';
  status: string;
  reason: string;
  isConfigOrApiError: boolean;
}

export async function checkChannelMembership(
  botToken: string,
  channels: ForceChannelRow[],
  userId: number,
  db?: D1Database,
  options?: { useCacheSeconds?: number }
): Promise<{
  allJoined: boolean;
  missing: ForceChannelRow[];
  diagnostics: ChannelCheckDiagnostic[];
  hasSystemError: boolean;
}> {
  if (channels.length === 0) {
    return { allJoined: true, missing: [], diagnostics: [], hasSystemError: false };
  }

  const missing: ForceChannelRow[] = [];
  const diagnostics: ChannelCheckDiagnostic[] = [];
  let hasSystemError = false;
  const cacheSeconds =
    options?.useCacheSeconds && options.useCacheSeconds > 0
      ? Math.trunc(options.useCacheSeconds)
      : 0;

  for (const ch of channels) {
    const title = ch.title || ch.channel_id;
    const joinUrl = resolveChannelJoinUrl(ch);
    const lookupRef = resolveChannelLookupRef(ch);
    const matchKeys = getChannelMatchKeys(ch);

    if (!lookupRef) {
      hasSystemError = true;
      missing.push(ch);
      diagnostics.push({
        channel_id: ch.channel_id,
        chat_id: null,
        title,
        join_url: joinUrl,
        ok: false,
        method: 'missing_chat_id',
        status: 'needs_chat_id',
        reason: 'Private invite link lacks numeric -100... chat_id — cannot verify membership.',
        isConfigOrApiError: true,
      });
      continue;
    }

    // Optional short-TTL cache hit (only when caller explicitly allows it) to cut getChatMember spikes
    if (db && cacheSeconds > 0) {
      try {
        const cached = await hasRecordedChannelJoin(db, matchKeys, userId, cacheSeconds);
        if (cached.matched) {
          diagnostics.push({
            channel_id: ch.channel_id,
            chat_id: ch.chat_id || (lookupRef.startsWith('-') ? lookupRef : null),
            title,
            join_url: joinUrl,
            ok: true,
            method: 'd1_fallback',
            status: cached.status || 'joined',
            reason: `Cached join verified (<${cacheSeconds}s)`,
            isConfigOrApiError: false,
          });
          continue;
        }
      } catch {
        // Fall through to live Telegram getChatMember
      }
    }

    const res = await callTelegram<{ status: string; is_member?: boolean }>(
      botToken,
      'getChatMember',
      {
        chat_id: lookupRef,
        user_id: userId,
      }
    );

    if (res.ok && res.result?.status) {
      const status = res.result.status;
      const isMember =
        status === 'creator' ||
        status === 'administrator' ||
        status === 'member' ||
        (status === 'restricted' && res.result.is_member === true);

      if (db) {
        try {
          if (isMember) {
            await recordChannelJoinEvent(db, matchKeys, userId, 'joined', 'getChatMember');
          } else if (status === 'left' || status === 'kicked') {
            await recordChannelJoinEvent(db, matchKeys, userId, status, 'getChatMember');
          }
        } catch {
          // Non-fatal cache sync
        }
      }

      if (isMember) {
        diagnostics.push({
          channel_id: ch.channel_id,
          chat_id: ch.chat_id || (lookupRef.startsWith('-') ? lookupRef : null),
          title,
          join_url: joinUrl,
          ok: true,
          method: 'getChatMember',
          status,
          reason: 'Verified via getChatMember',
          isConfigOrApiError: false,
        });
        continue;
      }

      missing.push(ch);
      diagnostics.push({
        channel_id: ch.channel_id,
        chat_id: ch.chat_id || (lookupRef.startsWith('-') ? lookupRef : null),
        title,
        join_url: joinUrl,
        ok: false,
        method: 'getChatMember',
        status,
        reason:
          status === 'restricted'
            ? 'User is restricted and not a member.'
            : `Not joined (status: ${status})`,
        isConfigOrApiError: false,
      });
      continue;
    }

    // Primary API check failed/restricted — ONLY use D1 fallback if a real join/approval event exists!
    const apiErrorDesc = res.description || `api_error_${res.error_code ?? 0}`;
    if (db) {
      try {
        const fallback = await hasRecordedChannelJoin(db, matchKeys, userId);
        if (fallback.matched) {
          diagnostics.push({
            channel_id: ch.channel_id,
            chat_id: ch.chat_id || (lookupRef.startsWith('-') ? lookupRef : null),
            title,
            join_url: joinUrl,
            ok: true,
            method: 'd1_fallback',
            status: fallback.status || 'approved',
            reason: `Verified via recorded ${fallback.source || 'D1'} event`,
            isConfigOrApiError: false,
          });
          continue;
        }
      } catch {
        // Still fail closed below
      }
    }

    // STRICT: NEVER silently pass on error!
    hasSystemError = true;
    missing.push(ch);
    diagnostics.push({
      channel_id: ch.channel_id,
      chat_id: ch.chat_id || (lookupRef.startsWith('-') ? lookupRef : null),
      title,
      join_url: joinUrl,
      ok: false,
      method: 'failed',
      status: 'error',
      reason: apiErrorDesc,
      isConfigOrApiError: true,
    });
  }

  return {
    allJoined: missing.length === 0,
    missing,
    diagnostics,
    hasSystemError,
  };
}

/**
 * Sends a masked operational log to LOGS_GROUP_ID (-5448192668).
 * Strict rules:
 * - Respects `logs_enabled` in D1 `settings`
 * - Zero inline buttons (`reply_markup` never attached)
 * - Strictly masked PII only
 */
export async function sendPublicLog(
  db: D1Database,
  env: Env,
  htmlBody: string
): Promise<void> {
  try {
    const settings = await getSettings(db, env);
    if (!settings.logs_enabled) return;

    const targetGroup = settings.logs_channel_id || env.LOGS_GROUP_ID || LOCKED_LOGS_GROUP_ID;
    await sendMessage(env.BOT_TOKEN, targetGroup, htmlBody, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      // Explicitly NO reply_markup — Public Logs Group forbids extra inline buttons
    });
  } catch {
    // Never let logging failures break core bot flows
  }
}

/**
 * Constant-time string comparison for HMAC hex signatures.
 */
function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verifies Telegram WebApp `initData` HMAC-SHA256 signature using Web Crypto API.
 * Returns exact diagnostic `reason` on failure (without leaking secrets).
 */
export async function verifyTelegramInitData(
  initData: string,
  botToken: string
): Promise<{ valid: boolean; userId?: number; reason?: string }> {
  if (!botToken || !botToken.trim()) {
    return { valid: false, reason: 'missing_bot_token' };
  }
  const cleanInitData = String(initData || '').trim();
  if (!cleanInitData) {
    return { valid: false, reason: 'missing_init_data' };
  }

  try {
    const params = new URLSearchParams(cleanInitData);
    const hash = (params.get('hash') || '').trim().toLowerCase();
    if (!hash) return { valid: false, reason: 'missing_hash' };

    const entries: string[] = [];
    params.forEach((value, key) => {
      if (key !== 'hash') {
        entries.push(`${key}=${value}`);
      }
    });
    entries.sort();
    const dataCheckString = entries.join('\n');

    const encoder = new TextEncoder();
    const webAppKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode('WebAppData'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const secretKeyBytes = await crypto.subtle.sign(
      'HMAC',
      webAppKey,
      encoder.encode(botToken)
    );
    const hmacKey = await crypto.subtle.importKey(
      'raw',
      secretKeyBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const signature = await crypto.subtle.sign(
      'HMAC',
      hmacKey,
      encoder.encode(dataCheckString)
    );

    const hex = Array.from(new Uint8Array(signature))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    if (!timingSafeEqualHex(hex, hash)) {
      return { valid: false, reason: 'hmac_mismatch' };
    }

    const authDate = Number(params.get('auth_date') || 0);
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !Number.isFinite(authDate) ||
      authDate <= 0 ||
      nowSec - authDate > 86400 ||
      authDate - nowSec > 300
    ) {
      return { valid: false, reason: 'auth_date_expired' };
    }

    const userRaw = params.get('user');
    if (!userRaw) {
      return { valid: false, reason: 'missing_user_payload' };
    }

    let parsedUser: { id?: number | string };
    try {
      parsedUser = JSON.parse(userRaw) as { id?: number | string };
    } catch {
      return { valid: false, reason: 'invalid_user_json' };
    }

    const uid = Math.trunc(Number(parsedUser?.id));
    if (!Number.isSafeInteger(uid) || uid <= 0) {
      return { valid: false, reason: 'invalid_user_id' };
    }

    return { valid: true, userId: uid };
  } catch {
    return { valid: false, reason: 'crypto_error' };
  }
}
