import { getSettings } from './db';
import {
  Env,
  ForceChannelRow,
  LOCKED_LOGS_GROUP_ID,
  ReplyMarkup,
  StyledInlineKeyboardButton,
  StyledKeyboardButton,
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
  const url = `https://api.telegram.org/bot${botToken}/${method}`;

  const doFetch = async (bodyObj: Record<string, unknown>): Promise<TelegramApiResponse<T>> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj),
    });
    return (await res.json()) as TelegramApiResponse<T>;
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

export async function checkChannelMembership(
  botToken: string,
  channels: ForceChannelRow[],
  userId: number
): Promise<{
  allJoined: boolean;
  missing: ForceChannelRow[];
}> {
  if (channels.length === 0) {
    return { allJoined: true, missing: [] };
  }

  const missing: ForceChannelRow[] = [];
  for (const ch of channels) {
    const res = await callTelegram<{ status: string }>(botToken, 'getChatMember', {
      chat_id: ch.channel_id,
      user_id: userId,
    });
    const status = res.result?.status;
    const isMember =
      res.ok &&
      (status === 'member' ||
        status === 'administrator' ||
        status === 'creator' ||
        status === 'restricted');
    if (!isMember) {
      missing.push(ch);
    }
  }

  return {
    allJoined: missing.length === 0,
    missing,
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
    if (!Number.isFinite(authDate) || authDate <= 0 || nowSec - authDate > 86400) {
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
