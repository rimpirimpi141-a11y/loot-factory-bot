export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  BOT_TOKEN: string;
  BOT_NAME?: string;
  OWNER_ID?: string;
  LOGS_GROUP_ID?: string;
  FORCE_CHANNELS?: string;
  VERIFY_APP_URL?: string;
  WEBHOOK_SECRET?: string;
  ALLOW_DEV_UID_FALLBACK?: string;
}

export const LOCKED_OWNER_ID = 8838351233;
export const LOCKED_LOGS_GROUP_ID = '-5448192668';

/**
 * Telegram Bot API 9.4 Button Color Styles
 * Supported on both Reply KeyboardButton and InlineKeyboardButton:
 * - "primary" -> Accent blue action button
 * - "success" -> Emerald green positive/reward button
 * - "danger"  -> Crimson red admin/destructive/alert button
 */
export type BotApi94ButtonStyle = 'primary' | 'success' | 'danger';

export interface StyledKeyboardButton {
  text: string;
  style?: BotApi94ButtonStyle;
  web_app?: { url: string };
}

export interface StyledInlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: { url: string };
  style?: BotApi94ButtonStyle;
}

export type ReplyMarkup =
  | {
      keyboard: StyledKeyboardButton[][];
      resize_keyboard?: boolean;
      one_time_keyboard?: boolean;
      is_persistent?: boolean;
      input_field_placeholder?: string;
    }
  | {
      inline_keyboard: StyledInlineKeyboardButton[][];
    }
  | {
      remove_keyboard: true;
    };

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
}

export interface TelegramChatInviteLink {
  invite_link: string;
  name?: string;
  creates_join_request?: boolean;
  is_revoked?: boolean;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  forward_from_chat?: TelegramChat;
  forward_origin?: {
    type?: string;
    chat?: TelegramChat;
  };
  web_app_data?: {
    data: string;
    button_text: string;
  };
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramChatMember {
  status: 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked';
  user?: TelegramUser;
  is_member?: boolean;
  can_post_messages?: boolean;
  can_edit_messages?: boolean;
  can_delete_messages?: boolean;
  can_manage_chat?: boolean;
}

export interface TelegramChatMemberUpdated {
  chat: TelegramChat;
  from?: TelegramUser;
  date: number;
  invite_link?: TelegramChatInviteLink;
  old_chat_member?: TelegramChatMember;
  new_chat_member?: TelegramChatMember;
}

export interface TelegramChatJoinRequest {
  chat: TelegramChat;
  from: TelegramUser;
  user_chat_id?: number;
  date: number;
  bio?: string;
  invite_link?: TelegramChatInviteLink;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
  my_chat_member?: TelegramChatMemberUpdated;
  chat_member?: TelegramChatMemberUpdated;
  chat_join_request?: TelegramChatJoinRequest;
}

export type DeviceVerifyStatus =
  | 'verified'
  | 'flagged_clone'
  | 'banned_device'
  | 'invalid_init_data';

export interface BotSettings {
  welcome_bonus: number;
  signup_bonus: number;
  refer_bonus: number;
  min_withdraw: number;
  daily_bonus: number;
  min_shake_reward: number;
  max_shake_reward: number;
  daily_bonus_shakes: number;
  refer_shakes: number;
  tree_season_active: boolean;
  bot_brand_name: string;
  maintenance: boolean;
  verify_required: boolean;
  strict_device_mode: boolean;
  require_reverify_epoch: number;
  logs_enabled: boolean;
  logs_channel_id: string;
  strict_force_join: boolean;
  season_epoch: number;
  leaderboard_end_at: number;
  lb_prize_1: number;
  lb_prize_2: number;
  lb_prize_3: number;
  lb_prize_4_10: number;
  lb_last_paid_epoch: number;
  penalty_amount: number;
  penalty_window_hours: number;
  daily_gift_channel_url: string;
}

export interface LeaderboardEntry {
  rank: number;
  user_id: number;
  first_name: string;
  username: string | null;
  referral_count: number;
  prize: number;
}

export interface ReferralPenaltyRow {
  id: number;
  referred_user_id: number;
  referrer_user_id: number;
  penalty_amount: number;
  joined_at: number;
  left_at: number;
  channel_id: string | null;
  created_at: number;
}

export interface UserRow {
  user_id: number;
  username: string | null;
  first_name: string | null;
  referred_by: number | null;
  balance: number;
  total_earned: number;
  total_withdrawn: number;
  referral_count: number;
  upi_id: string | null;
  channel_verified: number;
  device_verified: number;
  device_verified_at: number;
  signup_credited: number;
  refer_credited: number;
  device_hash: string | null;
  is_banned: number;
  pending_action: string | null;
  last_bonus_at: number;
  shakes_balance: number;
  total_shakes_used: number;
  last_daily_shake_at: number;
  joined_at: number;
  created_at: number;
  last_seen_at: number;
  updated_at: number;
}

export interface ShakeLogRow {
  id: number;
  user_id: number;
  reward_amount: number;
  source: string;
  created_at: number;
}

export interface DeviceRow {
  device_hash: string;
  first_user_id: number | null;
  account_count: number;
  is_flagged: number;
  last_seen: string | null;
  meta_json: string | null;
  last_seen_at: number | null;
  signals_json: string | null;
}

export interface DeviceMeta {
  linked_uids: number[];
  is_banned: boolean;
  emulator_reasons?: string[];
  owner_exempt?: boolean;
}

export type ForceChannelHealthStatus =
  | 'ok'
  | 'missing_bot_admin'
  | 'needs_chat_id'
  | 'error'
  | 'unknown';

export interface ForceChannelRow {
  channel_id: string;
  chat_id?: string | null;
  username?: string | null;
  title: string | null;
  invite_link: string | null;
  status?: ForceChannelHealthStatus | string | null;
  last_error?: string | null;
  checked_at?: number | null;
  is_active: number;
}

export interface WithdrawalRow {
  id: number;
  user_id: number;
  amount: number;
  upi_id: string;
  status: 'pending' | 'paid' | 'rejected';
  processed_by: number | null;
  note: string | null;
  created_at: number;
  updated_at: number;
}

export interface GiftCodeRow {
  code: string;
  amount: number;
  max_uses: number;
  used_count: number;
  expires_at: number;
  is_active: number;
  created_by: number | null;
  created_at: number;
}

export interface BroadcastJobRow {
  id: number;
  admin_id: number;
  message_html: string;
  status: 'running' | 'paused' | 'cancelled' | 'completed';
  last_user_id: number;
  total_users: number;
  sent_count: number;
  blocked_count: number;
  deactivated_count: number;
  failed_count: number;
  next_retry_at: number;
  created_at: number;
  updated_at: number;
}
