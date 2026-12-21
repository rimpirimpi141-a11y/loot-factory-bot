export interface TelegramWebApp {
  initData?: string;
  initDataUnsafe?: {
    user?: {
      id?: number;
      first_name?: string;
      last_name?: string;
      username?: string;
    };
  };
  ready: () => void;
  expand: () => void;
  close: () => void;
  openTelegramLink?: (url: string) => void;
  openLink?: (url: string) => void;
  HapticFeedback?: {
    impactOccurred: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
    notificationOccurred: (type: 'error' | 'success' | 'warning') => void;
  };
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

export type VerifyStatusCode =
  | 'verified'
  | 'flagged_clone'
  | 'banned_device'
  | 'invalid_init_data';

export interface DeviceSignals {
  userAgent: string;
  platform: string;
  vendor: string;
  screen: {
    width: number;
    height: number;
    colorDepth: number;
    pixelRatio: number;
  };
  timezone: string;
  language: string;
  hardwareConcurrency: number;
  deviceMemory: number;
  maxTouchPoints: number;
  webdriver: boolean;
  canvasFingerprint: string;
  webglVendor: string;
  webglRenderer: string;
  audioFingerprint: string;
  persistenceToken: string;
}

export interface ForceChannelClient {
  channel_id: string;
  title: string;
  invite_link: string;
  joined: boolean;
}

export interface ShakeLogClient {
  id: number;
  user_id: number;
  reward_amount: number;
  source: string;
  created_at: number;
}

export interface WithdrawalClient {
  id: number;
  user_id: number;
  amount: number;
  upi_id: string;
  status: 'pending' | 'paid' | 'rejected';
  created_at: number;
  updated_at: number;
}

export interface MiniAppState {
  ok: boolean;
  brand_name: string;
  season_active: boolean;
  maintenance: boolean;
  owner_exempt: boolean;
  bot_username: string;
  user: {
    user_id: number;
    first_name: string;
    username: string | null;
    balance: number;
    total_earned: number;
    total_withdrawn: number;
    referral_count: number;
    upi_id: string | null;
    shakes_balance: number;
    total_shakes_used: number;
    last_daily_shake_at: number;
    channel_verified: boolean;
    raw_channel_verified: boolean;
    device_verified: boolean;
    device_hash: string | null;
    reverify_required: boolean;
    is_banned: boolean;
  };
  force_channels: ForceChannelClient[];
  missing_channels_count: number;
  settings: {
    min_shake_reward: number;
    max_shake_reward: number;
    daily_bonus_shakes: number;
    refer_shakes: number;
    min_withdraw: number;
    signup_bonus: number;
    strict_device_mode: boolean;
  };
  daily_ready: boolean;
  daily_cooldown_seconds: number;
  recent_shakes: ShakeLogClient[];
  recent_withdrawals: WithdrawalClient[];
}
