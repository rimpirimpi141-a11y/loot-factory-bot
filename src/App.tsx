import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Gift,
  Lock,
  Megaphone,
  RefreshCw,
  Share2,
  Ticket,
  TreePine,
  Trophy,
  Vibrate,
  Volume2,
  VolumeX,
  Wallet,
} from 'lucide-react';
import { ChristmasTreeScene } from './components/ChristmasTreeScene';
import { DeviceShieldGate } from './components/DeviceShieldGate';
import { WinterVfxCanvas } from './components/WinterVfxCanvas';
import type { MiniAppLeaderboard, MiniAppState, WinterThemeId } from './types';
import { resolveApiBase } from './utils/deviceShield';
import {
  isAudioMuted,
  playSuccessDing,
  playTapSound,
  setAudioMuted,
} from './utils/holidayAudio';
import {
  loadHapticsEnabled,
  loadSavedTheme,
  saveHapticsEnabled,
  saveTheme,
  triggerHaptic,
  WINTER_THEME_LIST,
  WINTER_THEMES,
} from './utils/themes';

type AppTab = 'tree' | 'codes' | 'board' | 'vault';

const DEFAULT_GIFT_CHANNEL = 'https://t.me/smartmoneyboost2';
const SEASON_EPOCH_STORAGE_KEY = 'ssv_season_epoch';

function formatCooldown(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

function formatCountdown(endsAtSec: number, nowSec: number): {
  active: boolean;
  days: string;
  hours: string;
  mins: string;
  secs: string;
  label: string;
} {
  if (!endsAtSec || endsAtSec <= 0) {
    return {
      active: false,
      days: '00',
      hours: '00',
      mins: '00',
      secs: '00',
      label: 'Round timer pending',
    };
  }
  const rem = endsAtSec - nowSec;
  if (rem <= 0) {
    return {
      active: false,
      days: '00',
      hours: '00',
      mins: '00',
      secs: '00',
      label: 'Round ended · awaiting payout',
    };
  }
  const days = Math.floor(rem / 86400);
  const hours = Math.floor((rem % 86400) / 3600);
  const mins = Math.floor((rem % 3600) / 60);
  const secs = rem % 60;
  return {
    active: true,
    days: String(days).padStart(2, '0'),
    hours: String(hours).padStart(2, '0'),
    mins: String(mins).padStart(2, '0'),
    secs: String(secs).padStart(2, '0'),
    label: 'Time remaining',
  };
}

function formatTime(unixSec: number): string {
  if (!unixSec) return '';
  try {
    return new Date(unixSec * 1000).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function getPrizeForSlot(
  rank: number,
  prizes: [number, number, number],
  prize4To10: number
): number {
  if (rank === 1) return prizes[0];
  if (rank === 2) return prizes[1];
  if (rank === 3) return prizes[2];
  return prize4To10;
}

function openExternalTelegram(url: string): void {
  const tg = window.Telegram?.WebApp;
  if (tg?.openTelegramLink && url.startsWith('https://t.me/')) {
    tg.openTelegramLink(url);
    return;
  }
  if (tg?.openLink) {
    tg.openLink(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function App() {
  const [themeId, setThemeId] = useState<WinterThemeId>(() => loadSavedTheme());
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(() => loadHapticsEnabled());
  const [muted, setMuted] = useState<boolean>(() => isAudioMuted());

  const [initData, setInitData] = useState('');
  const [userId, setUserId] = useState<number>(0);
  const [inTelegram, setInTelegram] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [appState, setAppState] = useState<MiniAppState | null>(null);
  const [leaderboard, setLeaderboard] = useState<MiniAppLeaderboard | null>(null);
  const [tab, setTab] = useState<AppTab>('tree');
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  const [claimingDaily, setClaimingDaily] = useState(false);
  const [giftCodeInput, setGiftCodeInput] = useState('');
  const [redeemingCode, setRedeemingCode] = useState(false);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [upiInput, setUpiInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);

  const toastTimerRef = useRef<number | null>(null);
  const activeTheme = WINTER_THEMES[themeId];

  // Apply vibrant light winter theme token attribute on <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', themeId);
    saveTheme(themeId);
  }, [themeId]);

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const handleSelectTheme = (next: WinterThemeId) => {
    setThemeId(next);
    playTapSound();
    triggerHaptic(hapticsEnabled, 'tap');
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setAudioMuted(next);
    if (!next) playSuccessDing();
    triggerHaptic(hapticsEnabled, 'tap');
  };

  const toggleHaptics = () => {
    const next = !hapticsEnabled;
    setHapticsEnabled(next);
    saveHapticsEnabled(next);
    playTapSound();
    if (next) triggerHaptic(true, 'tap');
  };

  // 1-second timer tick for countdown & daily cooldown
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const flushStaleSeasonCache = useCallback((incomingEpoch: number) => {
    try {
      const prev = Number(localStorage.getItem(SEASON_EPOCH_STORAGE_KEY) || '0');
      if (incomingEpoch > 0 && prev !== incomingEpoch) {
        const preservedKeys = new Set([
          'lf_device_persistence_token',
          'persistenceToken',
          'ssv_audio_muted',
          'ssv_winter_theme',
          'ssv_haptics_enabled',
        ]);
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && !preservedKeys.has(k) && (k.startsWith('lf_') || k.startsWith('ssv_'))) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
        localStorage.setItem(SEASON_EPOCH_STORAGE_KEY, String(incomingEpoch));
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const fetchState = useCallback(
    async (rawInit: string, uid: number, silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setErrorMsg('');

      try {
        const apiBase = resolveApiBase();
        const res = await fetch(`${apiBase}/api/miniapp/state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData: rawInit, uid, user_id: uid }),
        });
        const data = (await res.json().catch(() => ({}))) as MiniAppState & { error?: string };
        if (!res.ok || !data.ok) {
          setErrorMsg(data.error || `Unable to load Santa's Snow Vault (HTTP ${res.status}).`);
          return;
        }
        flushStaleSeasonCache(Number(data.season_epoch || 1));
        setAppState(data);
        setLeaderboard(data.leaderboard);
        if (data.user.upi_id) {
          setUpiInput((prev) => prev || data.user.upi_id || '');
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Network error loading Snow Vault.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [flushStaleSeasonCache]
  );

  // Initialize Telegram WebApp SDK with URL hash/query fallback & brief hydration retry
  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    const maxAttempts = 10; // ~500ms total wait for slower Telegram WebViews

    const extractLaunchContext = () => {
      const tg = window.Telegram?.WebApp;
      if (tg) {
        tg.ready?.();
        tg.expand?.();
      }

      let rawInit = (tg?.initData || '').trim();
      if (!rawInit && window.location.hash) {
        try {
          const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
          const fromHash = (hashParams.get('tgWebAppData') || '').trim();
          if (fromHash) rawInit = fromHash;
        } catch {
          // ignore malformed hash
        }
      }
      if (!rawInit && window.location.search) {
        try {
          const searchParams = new URLSearchParams(window.location.search);
          const fromSearch = (searchParams.get('tgWebAppData') || '').trim();
          if (fromSearch) rawInit = fromSearch;
        } catch {
          // ignore malformed query
        }
      }

      const unsafeUid = Number(tg?.initDataUnsafe?.user?.id || 0);
      let parsedUid = Number.isFinite(unsafeUid) && unsafeUid > 0 ? Math.trunc(unsafeUid) : 0;

      if (!parsedUid && rawInit) {
        try {
          const params = new URLSearchParams(rawInit);
          const uRaw = params.get('user');
          if (uRaw) {
            const u = JSON.parse(uRaw) as { id?: number | string };
            const id = Math.trunc(Number(u?.id || 0));
            if (Number.isSafeInteger(id) && id > 0) parsedUid = id;
          }
        } catch {
          // ignore parse failure
        }
      }

      return { rawInit, parsedUid };
    };

    const tryBoot = () => {
      if (cancelled) return;
      const { rawInit, parsedUid } = extractLaunchContext();
      if (rawInit && parsedUid) {
        setInTelegram(true);
        setInitData(rawInit);
        setUserId(parsedUid);
        void fetchState(rawInit, parsedUid, false);
        return;
      }

      attempt += 1;
      if (attempt < maxAttempts) {
        window.setTimeout(tryBoot, 50);
        return;
      }

      setInTelegram(false);
      setLoading(false);
    };

    tryBoot();
    return () => {
      cancelled = true;
    };
  }, [fetchState]);

  const handleOpenGiftFromTree = useCallback(async (): Promise<{ ok: boolean; reward?: number }> => {
    if (!initData || !userId) return { ok: false };
    try {
      const apiBase = resolveApiBase();
      const res = await fetch(`${apiBase}/api/shake-tree`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData, uid: userId, user_id: userId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reason?: string;
        error?: string;
        force_channels?: MiniAppState['force_channels'];
        missing_channels_count?: number;
        reward_amount?: number;
        shakes_balance?: number;
        total_shakes_used?: number;
        balance?: number;
        total_earned?: number;
        recent_shakes?: MiniAppState['recent_shakes'];
      };

      if (!res.ok || !data.ok) {
        if (data.reason === 'channel_required') {
          setAppState((prev) =>
            prev
              ? {
                  ...prev,
                  user: { ...prev.user, channel_verified: false, raw_channel_verified: false },
                  force_channels: data.force_channels || prev.force_channels,
                  missing_channels_count: Number(
                    data.missing_channels_count ?? prev.missing_channels_count
                  ),
                }
              : prev
          );
        }
        showToast('err', data.error || 'Could not open gift box.');
        triggerHaptic(hapticsEnabled, 'error');
        return { ok: false };
      }

      const won = Number(data.reward_amount ?? 0);
      setAppState((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                balance: Number(data.balance ?? prev.user.balance + won),
                total_earned: Number(data.total_earned ?? prev.user.total_earned + won),
                shakes_balance: Number(data.shakes_balance ?? Math.max(0, prev.user.shakes_balance - 1)),
                total_shakes_used: Number(data.total_shakes_used ?? prev.user.total_shakes_used + 1),
              },
              recent_shakes: data.recent_shakes || prev.recent_shakes,
            }
          : prev
      );
      showToast('ok', `Gift opened: +₹${won.toFixed(2)} added to your vault.`);
      return { ok: true, reward: won };
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Network error opening gift.');
      return { ok: false };
    }
  }, [hapticsEnabled, initData, showToast, userId]);

  const handleClaimDaily = async () => {
    if (!initData || !userId || claimingDaily) return;
    setClaimingDaily(true);
    try {
      const apiBase = resolveApiBase();
      const res = await fetch(`${apiBase}/api/miniapp/claim-daily`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData, uid: userId, user_id: userId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reason?: string;
        force_channels?: MiniAppState['force_channels'];
        missing_channels_count?: number;
        added_shakes?: number;
        shakes_balance?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        if (data.reason === 'channel_required') {
          setAppState((prev) =>
            prev
              ? {
                  ...prev,
                  user: { ...prev.user, channel_verified: false, raw_channel_verified: false },
                  force_channels: data.force_channels || prev.force_channels,
                  missing_channels_count: Number(
                    data.missing_channels_count ?? prev.missing_channels_count
                  ),
                }
              : prev
          );
        }
        showToast('err', data.error || 'Daily bonus already claimed.');
        return;
      }
      playSuccessDing();
      triggerHaptic(hapticsEnabled, 'success');
      setAppState((prev) =>
        prev
          ? {
              ...prev,
              daily_ready: false,
              daily_cooldown_seconds: 86400,
              user: {
                ...prev.user,
                last_daily_shake_at: Math.floor(Date.now() / 1000),
                shakes_balance: Number(
                  data.shakes_balance ?? prev.user.shakes_balance + (data.added_shakes || 1)
                ),
              },
            }
          : prev
      );
      showToast('ok', `+${data.added_shakes || 1} Daily Shake claimed.`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Claim failed.');
    } finally {
      setClaimingDaily(false);
    }
  };

  const handleRedeemCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = giftCodeInput.trim().toUpperCase();
    if (!cleaned || redeemingCode) return;
    setRedeemingCode(true);

    try {
      const apiBase = resolveApiBase();
      const res = await fetch(`${apiBase}/api/miniapp/redeem-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData, uid: userId, user_id: userId, code: cleaned }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reason?: string;
        force_channels?: MiniAppState['force_channels'];
        missing_channels_count?: number;
        amount?: number;
        balance?: number;
        total_earned?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        if (data.reason === 'channel_required') {
          setAppState((prev) =>
            prev
              ? {
                  ...prev,
                  user: { ...prev.user, channel_verified: false, raw_channel_verified: false },
                  force_channels: data.force_channels || prev.force_channels,
                  missing_channels_count: Number(
                    data.missing_channels_count ?? prev.missing_channels_count
                  ),
                }
              : prev
          );
        }
        showToast('err', data.error || 'Gift code rejected.');
        triggerHaptic(hapticsEnabled, 'error');
        return;
      }
      playSuccessDing();
      triggerHaptic(hapticsEnabled, 'success');
      setGiftCodeInput('');
      setAppState((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                balance: Number(data.balance ?? prev.user.balance),
                total_earned: Number(data.total_earned ?? prev.user.total_earned),
              },
            }
          : prev
      );
      showToast('ok', data.message || `Unlocked +₹${Number(data.amount || 0).toFixed(2)}.`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Network error.');
    } finally {
      setRedeemingCode(false);
    }
  };

  const handleRefreshLeaderboard = async () => {
    if (!initData || !userId || loadingBoard) return;
    setLoadingBoard(true);
    try {
      const apiBase = resolveApiBase();
      const res = await fetch(`${apiBase}/api/miniapp/leaderboard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData, uid: userId, user_id: userId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        ends_at?: number;
        prizes?: [number, number, number];
        prize_4_10?: number;
        entries?: MiniAppLeaderboard['entries'];
        my_referrals?: number;
      };
      if (res.ok && data.ok && data.prizes && data.entries) {
        setLeaderboard({
          ends_at: Number(data.ends_at || 0),
          prizes: data.prizes,
          prize_4_10: Number(data.prize_4_10 ?? 20),
          entries: data.entries,
          my_referrals: data.my_referrals,
        });
      }
    } finally {
      setLoadingBoard(false);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appState || withdrawing) return;
    const upi = upiInput.trim();
    const amt = Number(amountInput);
    if (!upi || !Number.isFinite(amt) || amt <= 0) {
      showToast('err', 'Enter a valid UPI ID and withdrawal amount.');
      return;
    }

    setWithdrawing(true);
    try {
      const apiBase = resolveApiBase();
      const res = await fetch(`${apiBase}/api/miniapp/withdraw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          initData,
          uid: userId,
          user_id: userId,
          upi_id: upi,
          amount: amt,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reason?: string;
        force_channels?: MiniAppState['force_channels'];
        missing_channels_count?: number;
        balance?: number;
        upi_id?: string;
        recent_withdrawals?: MiniAppState['recent_withdrawals'];
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        if (data.reason === 'channel_required') {
          setAppState((prev) =>
            prev
              ? {
                  ...prev,
                  user: { ...prev.user, channel_verified: false, raw_channel_verified: false },
                  force_channels: data.force_channels || prev.force_channels,
                  missing_channels_count: Number(
                    data.missing_channels_count ?? prev.missing_channels_count
                  ),
                }
              : prev
          );
        }
        showToast('err', data.error || 'Withdrawal failed.');
        triggerHaptic(hapticsEnabled, 'error');
        return;
      }
      playSuccessDing();
      triggerHaptic(hapticsEnabled, 'success');
      setAmountInput('');
      setAppState((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                balance: Number(data.balance ?? prev.user.balance),
                upi_id: data.upi_id || upi,
              },
              recent_withdrawals: data.recent_withdrawals || prev.recent_withdrawals,
            }
          : prev
      );
      showToast('ok', data.message || 'Withdrawal request submitted.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Network error.');
    } finally {
      setWithdrawing(false);
    }
  };

  const referralLink = useMemo(() => {
    const botUser = appState?.bot_username || 'SantasSnowVaultBot';
    const uid = appState?.user.user_id || userId;
    return `https://t.me/${botUser}?start=${uid}`;
  }, [appState?.bot_username, appState?.user.user_id, userId]);

  const handleCopyReferral = () => {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(referralLink).then(() => {
      setCopiedRef(true);
      playSuccessDing();
      triggerHaptic(hapticsEnabled, 'tap');
      showToast('ok', 'Invite link copied.');
      window.setTimeout(() => setCopiedRef(false), 1600);
    });
  };

  const handleShareReferral = () => {
    playTapSound();
    triggerHaptic(hapticsEnabled, 'tap');
    const msg = `Come shake Santa's Snow Vault with me. Earn shakes and win Top 10 prizes:`;
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(referralLink)}&text=${encodeURIComponent(msg)}`;
    openExternalTelegram(shareUrl);
  };

  const liveDailyCooldown = useMemo(() => {
    if (!appState) return 0;
    const last = appState.user.last_daily_shake_at || 0;
    if (last <= 0) return 0;
    return Math.max(0, 86400 - (nowSec - last));
  }, [appState, nowSec]);

  const liveLeaderboard = leaderboard || appState?.leaderboard;
  const countdown = useMemo(
    () => formatCountdown(liveLeaderboard?.ends_at || 0, nowSec),
    [liveLeaderboard?.ends_at, nowSec]
  );

  // Outside-Telegram lock screen
  if (!loading && !inTelegram) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5 relative overflow-hidden">
        <WinterVfxCanvas flakeCount={32} sparkleColors={activeTheme.sparkleColors} />
        <div className="w-full max-w-[430px] wt-card rounded-[28px] p-7 text-center relative z-20">
          <div
            className="w-16 h-16 mx-auto mb-4 rounded-2xl flex items-center justify-center"
            style={{ backgroundColor: 'var(--wt-accent-soft)', color: 'var(--wt-accent)' }}
          >
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[var(--wt-ink)] mb-2 text-balance">
            Santa&apos;s Snow Vault
          </h1>
          <p className="text-sm text-[var(--wt-ink-muted)] leading-relaxed mb-5">
            Open this Mini App inside the <strong>Santa&apos;s Snow Vault</strong> Telegram bot to verify your device, shake the tree, and compete for Top 10 rewards.
          </p>
          <div className="rounded-2xl bg-white/80 border border-[var(--wt-border)] px-4 py-3 text-xs text-[var(--wt-ink-muted)] leading-relaxed">
            Tap <strong>Shake Tree</strong> or the Mini App Menu button inside Telegram to launch securely.
          </div>
        </div>
      </div>
    );
  }

  // Loading state
  if (loading && !appState) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5 relative overflow-hidden">
        <WinterVfxCanvas flakeCount={28} sparkleColors={activeTheme.sparkleColors} />
        <div className="wt-card rounded-[28px] px-7 py-8 text-center max-w-[340px] w-full relative z-20">
          <div
            className="w-11 h-11 mx-auto mb-3.5 rounded-full border-4 border-[var(--wt-border)] animate-spin"
            style={{ borderTopColor: 'var(--wt-accent)' }}
          />
          <div className="font-display text-lg font-bold text-[var(--wt-ink)]">
            Loading Snow Vault
          </div>
          <div className="text-xs text-[var(--wt-ink-muted)] mt-1">
            Preparing your winter tree and live leaderboard...
          </div>
        </div>
      </div>
    );
  }

  // Error state
  if (errorMsg && !appState) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5 relative overflow-hidden">
        <WinterVfxCanvas flakeCount={26} sparkleColors={activeTheme.sparkleColors} />
        <div className="wt-card rounded-[28px] p-6 text-center max-w-[380px] w-full relative z-20">
          <div className="font-display text-xl font-bold mb-2" style={{ color: 'var(--wt-accent)' }}>
            Unable to Open Vault
          </div>
          <p className="text-sm text-[var(--wt-ink-muted)] mb-5 leading-relaxed">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void fetchState(initData, userId, false)}
            style={{
              background: 'linear-gradient(180deg, var(--wt-accent) 0%, var(--wt-accent-dark) 100%)',
            }}
            className="w-full min-h-[48px] rounded-2xl text-white font-bold text-sm cursor-pointer active:scale-[0.98]"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (!appState) return null;

  const isOwner = appState.owner_exempt;
  const pausedForUser = !isOwner && (!appState.season_active || appState.maintenance);
  const channelBlocked = !isOwner && !appState.user.channel_verified;
  const deviceBlocked = !isOwner && !appState.user.device_verified;
  const giftChannelUrl = appState.daily_gift_channel_url || DEFAULT_GIFT_CHANNEL;

  // Force Channel Gate
  if (channelBlocked) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 relative overflow-hidden">
        <WinterVfxCanvas flakeCount={30} sparkleColors={activeTheme.sparkleColors} />
        <div className="w-full max-w-[440px] wt-card rounded-[28px] p-5 sm:p-6 relative z-20">
          <div className="text-center mb-5">
            <h1 className="font-display text-2xl font-bold text-[var(--wt-ink)] mb-1.5">
              Join Required Channels
            </h1>
            <p className="text-sm text-[var(--wt-ink-muted)]">
              Step 1 of 2 · Join below, then tap Check Membership.
            </p>
          </div>
          <div className="space-y-2.5 mb-5">
            {appState.force_channels.length === 0 ? (
              <div className="rounded-2xl bg-white border border-[var(--wt-border)] px-3.5 py-3 text-center text-xs text-[var(--wt-ink-muted)]">
                Verification is temporarily unavailable. Please tap Check Membership to retry.
              </div>
            ) : (
              appState.force_channels.map((ch) => (
                <div
                  key={ch.channel_id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-white border border-[var(--wt-border)] px-3.5 py-3"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-[var(--wt-ink)] truncate">{ch.title}</div>
                    <div className="text-xs text-[var(--wt-ink-muted)]">
                      {ch.joined ? 'Joined' : ch.reason || 'Required'}
                    </div>
                  </div>
                  {ch.joined ? (
                    <span
                      className="inline-flex items-center gap-1 text-xs font-bold shrink-0"
                      style={{ color: 'var(--wt-secondary)' }}
                    >
                      <Check className="w-4 h-4" />
                      Done
                    </span>
                  ) : ch.invite_link ? (
                    <button
                      type="button"
                      onClick={() => openExternalTelegram(ch.invite_link)}
                      style={{ backgroundColor: 'var(--wt-secondary)' }}
                      className="min-h-[38px] px-3.5 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <span>Join</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <span className="text-[11px] font-semibold text-amber-700 shrink-0">
                      Link Pending
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
          <button
            type="button"
            onClick={() => void fetchState(initData, userId, true)}
            disabled={refreshing}
            style={{
              background: 'linear-gradient(180deg, var(--wt-accent) 0%, var(--wt-accent-dark) 100%)',
            }}
            className="w-full min-h-[48px] rounded-2xl text-white font-bold text-sm shadow-md cursor-pointer active:scale-[0.98] disabled:opacity-60"
          >
            {refreshing ? 'Checking Channels...' : 'Check Membership'}
          </button>
        </div>
      </div>
    );
  }

  // Device Shield Gate
  if (deviceBlocked) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 relative overflow-hidden">
        <WinterVfxCanvas flakeCount={30} sparkleColors={activeTheme.sparkleColors} />
        <DeviceShieldGate
          brandName={appState.brand_name}
          initData={initData}
          userId={appState.user.user_id}
          channelVerified={appState.user.channel_verified}
          reverifyRequired={appState.user.reverify_required}
          onVerified={() => void fetchState(initData, userId, true)}
        />
      </div>
    );
  }

  // Top 10 Leaderboard Data (exact slabs: 100 / 70 / 50 / 20 each for 4–10)
  const entries = liveLeaderboard?.entries || [];
  const prizes: [number, number, number] = liveLeaderboard?.prizes || [100, 70, 50];
  const prize4To10 = Number(liveLeaderboard?.prize_4_10 ?? appState.settings.lb_prize_4_10 ?? 20);
  const penalties = appState.recent_penalties || [];
  const penaltyAmt = Number(appState.settings.penalty_amount ?? 1);
  const penaltyHours = Number(appState.settings.penalty_window_hours ?? 30);

  const slot1 = entries.find((e) => e.rank === 1) || null;
  const slot2 = entries.find((e) => e.rank === 2) || null;
  const slot3 = entries.find((e) => e.rank === 3) || null;
  const top4To10Slots = [4, 5, 6, 7, 8, 9, 10].map((rank) => ({
    rank,
    entry: entries.find((e) => e.rank === rank) || null,
    prize: getPrizeForSlot(rank, prizes, prize4To10),
  }));

  return (
    <div className="min-h-screen relative pb-24">
      {/* Subtle Ambient Background Snowfall */}
      <WinterVfxCanvas
        className="fixed inset-0 w-full h-full pointer-events-none z-0"
        flakeCount={28}
        sparkleColors={activeTheme.sparkleColors}
      />

      {/* Toast Feedback */}
      {toast && (
        <div
          role="status"
          className={`fixed top-14 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] px-4 py-2.5 rounded-2xl text-xs font-bold shadow-lg border ${
            toast.kind === 'ok'
              ? 'bg-[#e6f7f5] border-[#8cd5cb] text-[#094a43]'
              : 'bg-[#ffecef] border-[#f2acb6] text-[#881320]'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Clean Compact Sticky Header (52px) — Top Bar Contract */}
      <header className="sticky top-0 z-30 wt-card-bar border-b">
        <div className="max-w-5xl mx-auto px-4 h-[52px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-white shadow-sm"
              style={{ backgroundColor: 'var(--wt-secondary)' }}
              aria-hidden="true"
            >
              <TreePine className="w-4 h-4" />
            </span>
            <span className="font-display text-[17px] font-bold text-[var(--wt-ink)] whitespace-nowrap shrink-0 truncate">
              {appState.brand_name}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-extrabold text-[var(--wt-ink)] tabular-nums whitespace-nowrap">
              ₹{appState.user.balance.toFixed(2)}
            </span>
            <button
              type="button"
              onClick={() => {
                playTapSound();
                triggerHaptic(hapticsEnabled, 'tap');
                void fetchState(initData, userId, true);
              }}
              aria-label="Refresh vault"
              className="min-w-[38px] min-h-[38px] rounded-xl bg-white border border-[var(--wt-border)] flex items-center justify-center text-[var(--wt-ink)] hover:opacity-90 cursor-pointer active:scale-95"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-3.5 sm:px-5 pt-3.5 relative z-10 space-y-3.5">
        {/* Compact Single-Row Theme / Sound / Haptics Toolbar */}
        <div className="flex items-center justify-between gap-2 overflow-x-auto pb-0.5">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-white/80 border border-[var(--wt-border)] shrink-0">
            {WINTER_THEME_LIST.map((t) => {
              const active = themeId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectTheme(t.id)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-[11.5px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[var(--wt-ink)] text-white shadow-sm'
                      : 'text-[var(--wt-ink-muted)] hover:text-[var(--wt-ink)]'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/60"
                    style={{ backgroundColor: t.swatch }}
                    aria-hidden="true"
                  />
                  <span>{t.label.split(' ')[1] || t.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
              className="min-h-[42px] px-2.5 rounded-xl bg-white/85 border border-[var(--wt-border)] inline-flex items-center gap-1.5 text-[11.5px] font-bold text-[var(--wt-ink)] cursor-pointer active:scale-95 whitespace-nowrap shrink-0"
            >
              {muted ? (
                <>
                  <VolumeX className="w-4 h-4 text-[var(--wt-ink-muted)]" />
                  <span className="hidden sm:inline">Muted</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4" style={{ color: 'var(--wt-accent)' }} />
                  <span className="hidden sm:inline">SFX</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={toggleHaptics}
              aria-label={hapticsEnabled ? 'Disable haptics' : 'Enable haptics'}
              className="min-h-[42px] px-2.5 rounded-xl bg-white/85 border border-[var(--wt-border)] inline-flex items-center gap-1.5 text-[11.5px] font-bold text-[var(--wt-ink)] cursor-pointer active:scale-95 whitespace-nowrap shrink-0"
            >
              <Vibrate
                className="w-4 h-4"
                style={{ color: hapticsEnabled ? 'var(--wt-secondary)' : 'var(--wt-ink-muted)' }}
              />
              <span className="hidden sm:inline">{hapticsEnabled ? 'Pulse' : 'Off'}</span>
            </button>
          </div>
        </div>

        {pausedForUser && (
          <div className="rounded-2xl bg-[#fff5d6] border border-[#f0c768] px-4 py-3 text-xs text-[#704603] font-medium text-center">
            Santa is currently restocking the Snow Vault. You can view your balance and history below.
          </div>
        )}

        {/* TAB 1: TREE (2-col balanced layout on desktop, mobile-first stacked) */}
        {tab === 'tree' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-7">
              <ChristmasTreeScene
                theme={activeTheme}
                hapticsEnabled={hapticsEnabled}
                shakesBalance={appState.user.shakes_balance}
                minReward={appState.settings.min_shake_reward}
                maxReward={appState.settings.max_shake_reward}
                disabled={pausedForUser}
                disabledReason="Restocking Soon"
                onOpenGift={handleOpenGiftFromTree}
              />
            </div>

            <div className="lg:col-span-5 flex flex-col gap-3.5">
              {/* Key Stats Row */}
              <div className="wt-card rounded-3xl px-4 py-4 grid grid-cols-3 divide-x divide-[var(--wt-border)] text-center">
                <div>
                  <div className="text-[11px] font-medium text-[var(--wt-ink-muted)]">Shakes</div>
                  <div
                    className="font-display text-2xl font-extrabold tabular-nums mt-0.5"
                    style={{ color: 'var(--wt-accent)' }}
                  >
                    {appState.user.shakes_balance}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-[var(--wt-ink-muted)]">Balance</div>
                  <div className="font-display text-2xl font-extrabold text-[var(--wt-ink)] tabular-nums mt-0.5">
                    ₹{appState.user.balance.toFixed(0)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-[var(--wt-ink-muted)]">Invites</div>
                  <div
                    className="font-display text-2xl font-extrabold tabular-nums mt-0.5"
                    style={{ color: 'var(--wt-secondary)' }}
                  >
                    {appState.user.referral_count}
                  </div>
                </div>
              </div>

              {/* Daily Free Shake */}
              <div className="wt-card rounded-3xl p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-bold text-sm text-[var(--wt-ink)]">Daily Free Shake</div>
                  <div className="text-xs text-[var(--wt-ink-muted)] mt-0.5 tabular-nums">
                    {liveDailyCooldown === 0
                      ? `Claim +${appState.settings.daily_bonus_shakes} shake now`
                      : `Next shake in ${formatCooldown(liveDailyCooldown)}`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleClaimDaily()}
                  disabled={liveDailyCooldown > 0 || claimingDaily || pausedForUser}
                  style={{ backgroundColor: 'var(--wt-secondary)' }}
                  className="min-h-[44px] px-4 rounded-2xl text-white text-xs font-bold shrink-0 cursor-pointer active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {claimingDaily ? 'Claiming...' : liveDailyCooldown === 0 ? 'Claim Free' : 'Claimed'}
                </button>
              </div>

              {/* Referral Shake & Top 10 Summary */}
              <div className="wt-card rounded-3xl p-4 flex-1 flex flex-col justify-between gap-3">
                <div>
                  <div className="font-bold text-sm text-[var(--wt-ink)]">
                    Invite Friends for Shakes
                  </div>
                  <p className="text-xs text-[var(--wt-ink-muted)] leading-relaxed mt-1">
                    Each verified referral grants <strong>+{appState.settings.refer_shakes} Shake credit</strong> (not raw cash). Shake the tree to unwrap cash and climb the Top 10 board.
                  </p>
                  <div className="mt-3 pt-3 border-t border-[var(--wt-border)] text-xs text-[var(--wt-ink-muted)] space-y-1">
                    <div>
                      Top 10 Pool: <strong>₹{prizes[0]}</strong> / <strong>₹{prizes[1]}</strong> /{' '}
                      <strong>₹{prizes[2]}</strong> / <strong>₹{prize4To10}</strong> (4th–10th)
                    </div>
                    <div>
                      Leave rule: -₹{penaltyAmt} if a referral leaves within {penaltyHours}h (floor ₹0).
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleShareReferral}
                  className="w-full min-h-[44px] rounded-2xl bg-white border border-[var(--wt-border)] text-[var(--wt-ink)] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98]"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share Invite Link</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CODES */}
        {tab === 'codes' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="wt-card rounded-[28px] p-5">
              <div className="flex items-center gap-2.5 mb-2">
                <div
                  className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--wt-accent-soft)', color: 'var(--wt-accent)' }}
                >
                  <Ticket className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold text-[var(--wt-ink)]">
                    Redeem Gift Code
                  </h2>
                  <p className="text-xs text-[var(--wt-ink-muted)]">
                    Instant credit to your vault balance
                  </p>
                </div>
              </div>

              <form onSubmit={handleRedeemCode} className="mt-4 space-y-3">
                <input
                  type="text"
                  value={giftCodeInput}
                  onChange={(e) => setGiftCodeInput(e.target.value.toUpperCase())}
                  placeholder="Enter code (e.g. SNOW50)"
                  autoCapitalize="characters"
                  autoComplete="off"
                  className="w-full min-h-[48px] px-4 rounded-2xl bg-white border border-[var(--wt-border)] text-[var(--wt-ink)] font-mono text-sm font-semibold tracking-wider placeholder:text-[var(--wt-ink-muted)]/60 placeholder:font-sans placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-[var(--wt-accent)]/30"
                />
                <button
                  type="submit"
                  disabled={!giftCodeInput.trim() || redeemingCode || pausedForUser}
                  style={{
                    background: 'linear-gradient(180deg, var(--wt-accent) 0%, var(--wt-accent-dark) 100%)',
                  }}
                  className="w-full min-h-[48px] rounded-2xl text-white font-bold text-sm shadow-md cursor-pointer active:scale-[0.98] disabled:opacity-50"
                >
                  {redeemingCode ? 'Redeeming...' : 'Redeem Code'}
                </button>
              </form>
            </div>

            <div className="wt-card rounded-[28px] p-5 flex flex-col justify-between gap-4">
              <div className="flex items-start gap-3">
                <div
                  className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--wt-secondary-soft)', color: 'var(--wt-secondary)' }}
                >
                  <Megaphone className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-bold text-[var(--wt-ink)]">
                    Daily Gift Codes
                  </h3>
                  <p className="text-xs text-[var(--wt-ink-muted)] leading-relaxed mt-1">
                    Fresh codes drop daily in our Telegram channel. Claim quickly before max slots fill up.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openExternalTelegram(giftChannelUrl)}
                style={{ backgroundColor: 'var(--wt-secondary)' }}
                className="w-full min-h-[46px] rounded-2xl text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] whitespace-nowrap"
              >
                <span>Open Daily Gift Codes</span>
                <ExternalLink className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: TOP 10 LEADERBOARD (100 / 70 / 50 / 20 each for 4–10) */}
        {tab === 'board' && (
          <div className="space-y-4">
            <div className="wt-card rounded-[28px] p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="inline-flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--wt-gold)' }}>
                  <Clock className="w-3.5 h-3.5" />
                  <span>{countdown.label}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRefreshLeaderboard()}
                  disabled={loadingBoard}
                  className="text-xs font-semibold inline-flex items-center gap-1 cursor-pointer min-h-[34px] px-2"
                  style={{ color: 'var(--wt-secondary)' }}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingBoard ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {countdown.active ? (
                <div className="grid grid-cols-4 gap-2 mb-5">
                  {[
                    { label: 'Days', value: countdown.days },
                    { label: 'Hours', value: countdown.hours },
                    { label: 'Mins', value: countdown.mins },
                    { label: 'Secs', value: countdown.secs },
                  ].map((unit) => (
                    <div
                      key={unit.label}
                      className="rounded-2xl bg-white border border-[var(--wt-border)] py-2.5 text-center"
                    >
                      <div className="font-display text-2xl font-extrabold text-[var(--wt-ink)] tabular-nums leading-none">
                        {unit.value}
                      </div>
                      <div className="text-[10.5px] font-semibold text-[var(--wt-ink-muted)] mt-1">
                        {unit.label}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl bg-white border border-[var(--wt-border)] py-3 px-4 mb-5 text-center text-xs font-semibold text-[var(--wt-ink-muted)]">
                  Prize Pool: 1st ₹{prizes[0]} · 2nd ₹{prizes[1]} · 3rd ₹{prizes[2]} · 4th–10th ₹{prize4To10} each
                </div>
              )}

              {/* Top 3 Sunlit Podium */}
              <div className="grid grid-cols-3 gap-2 items-end pt-2">
                <div className="flex flex-col items-center">
                  <div className="text-xs font-bold text-[var(--wt-ink)] truncate max-w-full">
                    {slot2 ? slot2.first_name : 'Open Slot'}
                  </div>
                  <div className="text-[11px] text-[var(--wt-ink-muted)] tabular-nums mb-1.5">
                    {slot2 ? `${slot2.referral_count} refs` : '0 refs'}
                  </div>
                  <div className="w-full h-24 rounded-t-2xl bg-gradient-to-b from-[#e4eef6] to-[#c4d8e8] border border-white flex flex-col items-center justify-center">
                    <span className="font-display text-lg font-extrabold text-[#244257] tabular-nums">
                      ₹{prizes[1]}
                    </span>
                    <span className="text-[11px] font-bold text-[#4e6d82]">2nd</span>
                  </div>
                </div>

                <div className="flex flex-col items-center">
                  <div className="text-xs font-extrabold text-[var(--wt-ink)] truncate max-w-full">
                    {slot1 ? slot1.first_name : 'Open Slot'}
                  </div>
                  <div className="text-[11px] font-semibold tabular-nums mb-1.5" style={{ color: 'var(--wt-gold)' }}>
                    {slot1 ? `${slot1.referral_count} refs` : '0 refs'}
                  </div>
                  <div className="w-full h-32 rounded-t-2xl bg-gradient-to-b from-[#ffe58f] to-[#eab308] border border-[#fff7d6] flex flex-col items-center justify-center">
                    <span className="font-display text-2xl font-extrabold text-[#4a2e02] tabular-nums">
                      ₹{prizes[0]}
                    </span>
                    <span className="text-[11px] font-bold text-[#6e4504]">1st</span>
                  </div>
                </div>

                <div className="flex flex-col items-center">
                  <div className="text-xs font-bold text-[var(--wt-ink)] truncate max-w-full">
                    {slot3 ? slot3.first_name : 'Open Slot'}
                  </div>
                  <div className="text-[11px] text-[var(--wt-ink-muted)] tabular-nums mb-1.5">
                    {slot3 ? `${slot3.referral_count} refs` : '0 refs'}
                  </div>
                  <div className="w-full h-20 rounded-t-2xl bg-gradient-to-b from-[#f3d1b0] to-[#d99d6a] border border-[#fce8d5] flex flex-col items-center justify-center">
                    <span className="font-display text-lg font-extrabold text-[#4f2c11] tabular-nums">
                      ₹{prizes[2]}
                    </span>
                    <span className="text-[11px] font-bold text-[#6e411d]">3rd</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Ranks 4 to 10 (₹20 each) */}
            <div className="wt-card rounded-[28px] p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-bold text-sm text-[var(--wt-ink)]">Ranks 4 to 10</h3>
                <span className="text-xs text-[var(--wt-ink-muted)] tabular-nums">
                  ₹{prize4To10} each
                </span>
              </div>
              <div className="divide-y divide-[var(--wt-border)]">
                {top4To10Slots.map(({ rank, entry, prize }) => (
                  <div key={rank} className="flex items-center justify-between py-2.5 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-7 text-center font-mono font-bold text-[var(--wt-ink-muted)] tabular-nums">
                        #{rank}
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--wt-ink)] truncate">
                          {entry ? entry.first_name : 'Open Slot'}
                        </div>
                        <div className="text-[11px] text-[var(--wt-ink-muted)] tabular-nums">
                          {entry ? `${entry.referral_count} verified refs` : 'Invite friends to claim'}
                        </div>
                      </div>
                    </div>
                    <span className="font-bold tabular-nums shrink-0" style={{ color: 'var(--wt-secondary)' }}>
                      ₹{prize}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Your Standing */}
            <div className="wt-card rounded-3xl p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-xs text-[var(--wt-ink-muted)]">Your verified invites</div>
                <div
                  className="font-display text-2xl font-extrabold tabular-nums"
                  style={{ color: 'var(--wt-secondary)' }}
                >
                  {liveLeaderboard?.my_referrals ?? appState.user.referral_count}
                </div>
              </div>
              <button
                type="button"
                onClick={handleShareReferral}
                style={{
                  background: 'linear-gradient(180deg, var(--wt-accent) 0%, var(--wt-accent-dark) 100%)',
                }}
                className="min-h-[44px] px-4 rounded-2xl text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 whitespace-nowrap"
              >
                <Share2 className="w-4 h-4" />
                <span>Invite Friends</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 4: VAULT */}
        {tab === 'vault' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-4">
              <div className="wt-card rounded-[28px] p-5">
                <div className="text-xs font-semibold text-[var(--wt-ink-muted)]">
                  Available Vault Balance
                </div>
                <div className="font-display text-4xl font-extrabold text-[var(--wt-ink)] tabular-nums mt-0.5 mb-3">
                  ₹{appState.user.balance.toFixed(2)}
                </div>
                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[var(--wt-border)] text-xs">
                  <div>
                    <div className="text-[var(--wt-ink-muted)]">Earned</div>
                    <div className="font-bold tabular-nums" style={{ color: 'var(--wt-secondary)' }}>
                      ₹{appState.user.total_earned.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--wt-ink-muted)]">Withdrawn</div>
                    <div className="font-bold text-[var(--wt-ink)] tabular-nums">
                      ₹{appState.user.total_withdrawn.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[var(--wt-ink-muted)]">Gifts Opened</div>
                    <div className="font-bold tabular-nums" style={{ color: 'var(--wt-accent)' }}>
                      {appState.user.total_shakes_used}
                    </div>
                  </div>
                </div>
              </div>

              <div className="wt-card rounded-[28px] p-5">
                <div className="font-bold text-sm text-[var(--wt-ink)] mb-1">
                  Invite Link · +{appState.settings.refer_shakes} Shake per Referral
                </div>
                <div className="text-xs text-[var(--wt-ink-muted)] mb-3 leading-relaxed">
                  Verified referrals grant Shake credits instead of instant cash. If a referral leaves the required channel within {penaltyHours}h, ₹{penaltyAmt} is deducted once (floor ₹0).
                </div>
                <div className="bg-white border border-[var(--wt-border)] rounded-xl px-3 py-2 font-mono text-[11.5px] text-[var(--wt-ink)] break-all mb-3">
                  {referralLink}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleCopyReferral}
                    className="min-h-[44px] rounded-2xl bg-white border border-[var(--wt-border)] text-[var(--wt-ink)] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                  >
                    {copiedRef ? <Check className="w-4 h-4" style={{ color: 'var(--wt-secondary)' }} /> : <Copy className="w-4 h-4" />}
                    <span>{copiedRef ? 'Copied' : 'Copy Link'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleShareReferral}
                    style={{ backgroundColor: 'var(--wt-secondary)' }}
                    className="min-h-[44px] rounded-2xl text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>Share</span>
                  </button>
                </div>
              </div>

              <div className="wt-card rounded-[28px] p-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="font-bold text-sm text-[var(--wt-ink)]">Withdraw to UPI</div>
                  <span className="text-xs font-semibold text-[var(--wt-ink-muted)] tabular-nums">
                    Min ₹{appState.settings.min_withdraw}
                  </span>
                </div>
                <form onSubmit={handleWithdraw} className="space-y-3">
                  <input
                    type="text"
                    value={upiInput}
                    onChange={(e) => setUpiInput(e.target.value)}
                    placeholder="UPI ID (e.g. name@okaxis)"
                    className="w-full min-h-[46px] px-3.5 rounded-2xl bg-white border border-[var(--wt-border)] text-sm text-[var(--wt-ink)] placeholder:text-[var(--wt-ink-muted)]/60 focus:outline-none focus:ring-2 focus:ring-[var(--wt-secondary)]/30"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min={appState.settings.min_withdraw}
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder={`Amount (₹${appState.settings.min_withdraw}+)`}
                    className="w-full min-h-[46px] px-3.5 rounded-2xl bg-white border border-[var(--wt-border)] text-sm text-[var(--wt-ink)] tabular-nums placeholder:text-[var(--wt-ink-muted)]/60 focus:outline-none focus:ring-2 focus:ring-[var(--wt-secondary)]/30"
                  />
                  <button
                    type="submit"
                    disabled={withdrawing}
                    style={{
                      background: 'linear-gradient(180deg, var(--wt-accent) 0%, var(--wt-accent-dark) 100%)',
                    }}
                    className="w-full min-h-[48px] rounded-2xl text-white font-bold text-sm shadow-md cursor-pointer active:scale-[0.98] disabled:opacity-50"
                  >
                    {withdrawing ? 'Submitting...' : 'Request Payout'}
                  </button>
                </form>
              </div>
            </div>

            <div className="space-y-4">
              <div className="wt-card rounded-[28px] p-5">
                <div className="font-bold text-sm text-[var(--wt-ink)] mb-2.5">Recent Gift Drops</div>
                {appState.recent_shakes.length === 0 ? (
                  <div className="text-xs text-[var(--wt-ink-muted)] py-3">
                    No gifts opened yet this season. Head to the Tree tab to shake your first gift.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--wt-border)]">
                    {appState.recent_shakes.slice(0, 6).map((s) => (
                      <div key={s.id} className="flex items-center justify-between py-2.5 text-xs">
                        <div>
                          <div className="font-semibold text-[var(--wt-ink)]">Gift Box Drop</div>
                          <div className="text-[11px] text-[var(--wt-ink-muted)]">{formatTime(s.created_at)}</div>
                        </div>
                        <span className="font-bold tabular-nums" style={{ color: 'var(--wt-secondary)' }}>
                          +₹{Number(s.reward_amount).toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="wt-card rounded-[28px] p-5">
                <div className="flex items-center justify-between mb-2.5">
                  <div className="font-bold text-sm text-[var(--wt-ink)]">
                    30h Leave Penalty Log
                  </div>
                  <span className="text-[11px] text-[var(--wt-ink-muted)] tabular-nums">
                    -₹{penaltyAmt} / leave
                  </span>
                </div>
                {penalties.length === 0 ? (
                  <div className="text-xs text-[var(--wt-ink-muted)] py-3">
                    No channel-leave penalties recorded.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--wt-border)]">
                    {penalties.slice(0, 6).map((p) => (
                      <div key={p.id} className="flex items-center justify-between py-2.5 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <AlertTriangle className="w-3.5 h-3.5 text-[#c21d2f] shrink-0" />
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--wt-ink)] truncate tabular-nums">
                              UID {p.referred_user_id} left channel
                            </div>
                            <div className="text-[11px] text-[var(--wt-ink-muted)]">
                              {formatTime(p.left_at)}
                            </div>
                          </div>
                        </div>
                        <span className="font-bold text-[#c21d2f] tabular-nums shrink-0 ml-2">
                          -₹{Number(p.penalty_amount).toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="wt-card rounded-[28px] p-5">
                <div className="font-bold text-sm text-[var(--wt-ink)] mb-2.5">Withdrawal History</div>
                {appState.recent_withdrawals.length === 0 ? (
                  <div className="text-xs text-[var(--wt-ink-muted)] py-3">
                    No withdrawals requested yet.
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--wt-border)]">
                    {appState.recent_withdrawals.slice(0, 6).map((w) => (
                      <div key={w.id} className="flex items-center justify-between py-2.5 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--wt-ink)] truncate">
                            #{w.id} · {w.upi_id}
                          </div>
                          <div className="text-[11px] text-[var(--wt-ink-muted)]">{formatTime(w.created_at)}</div>
                        </div>
                        <div className="text-right shrink-0 ml-2">
                          <div className="font-bold text-[var(--wt-ink)] tabular-nums">
                            ₹{Number(w.amount).toFixed(2)}
                          </div>
                          <div
                            className={`text-[10.5px] font-bold capitalize ${
                              w.status === 'paid'
                                ? 'text-[#0f766e]'
                                : w.status === 'rejected'
                                  ? 'text-[#c21d2f]'
                                  : 'text-[#b87306]'
                            }`}
                          >
                            {w.status}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Fixed Bottom Tab Bar (56px, 4 destinations) */}
      <nav
        className="fixed bottom-0 inset-x-0 z-30 wt-card-bar border-t"
        aria-label="Main navigation"
      >
        <div className="max-w-5xl mx-auto px-2 pt-1 pb-[max(0.4rem,env(safe-area-inset-bottom))] grid grid-cols-4 gap-1">
          {[
            { id: 'tree' as AppTab, label: 'Tree', Icon: Gift },
            { id: 'codes' as AppTab, label: 'Codes', Icon: Ticket },
            { id: 'board' as AppTab, label: 'Top 10', Icon: Trophy },
            { id: 'vault' as AppTab, label: 'Vault', Icon: Wallet },
          ].map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  playTapSound();
                  triggerHaptic(hapticsEnabled, 'tap');
                  if (id === 'board') void handleRefreshLeaderboard();
                }}
                style={
                  active
                    ? { backgroundColor: 'var(--wt-accent-soft)', color: 'var(--wt-accent)' }
                    : undefined
                }
                className={`min-h-[48px] rounded-2xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  active ? '' : 'text-[var(--wt-ink-muted)] hover:bg-white/70 hover:text-[var(--wt-ink)]'
                }`}
              >
                <Icon className="w-[18px] h-[18px]" strokeWidth={active ? 2.4 : 2} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export default App;
