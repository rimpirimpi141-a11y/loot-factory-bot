import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
  Trophy,
  Volume2,
  VolumeX,
  Wallet,
} from 'lucide-react';
import { ChristmasTreeScene } from './components/ChristmasTreeScene';
import { DeviceShieldGate } from './components/DeviceShieldGate';
import { Snowfall } from './components/Snowfall';
import type { MiniAppLeaderboard, MiniAppState } from './types';
import { resolveApiBase } from './utils/deviceShield';
import { isAudioMuted, playSuccessDing, setAudioMuted } from './utils/holidayAudio';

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
    return { active: false, days: '00', hours: '00', mins: '00', secs: '00', label: 'Round schedule pending' };
  }
  const rem = endsAtSec - nowSec;
  if (rem <= 0) {
    return { active: false, days: '00', hours: '00', mins: '00', secs: '00', label: 'Round ended · awaiting payout' };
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
  const [muted, setMuted] = useState<boolean>(() => isAudioMuted());
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  // Daily claim
  const [claimingDaily, setClaimingDaily] = useState(false);

  // Gift codes
  const [giftCodeInput, setGiftCodeInput] = useState('');
  const [redeemingCode, setRedeemingCode] = useState(false);

  // Leaderboard refresh
  const [loadingBoard, setLoadingBoard] = useState(false);

  // Referral & Withdraw
  const [copiedRef, setCopiedRef] = useState(false);
  const [upiInput, setUpiInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);

  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setAudioMuted(next);
    if (!next) playSuccessDing();
  };

  // Live 1-second tick for leaderboard countdown & daily cooldown display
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
        // Flush stale seasonal UI keys while strictly preserving device persistenceToken & audio mute
        const preservedKeys = new Set([
          'lf_device_persistence_token',
          'persistenceToken',
          'ssv_audio_muted',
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
          body: JSON.stringify({
            initData: rawInit,
            uid,
            user_id: uid,
          }),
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

  // Initialize Telegram WebApp SDK & bootstrap state
  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    tg?.ready?.();
    tg?.expand?.();

    const rawInit = (tg?.initData || '').trim();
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

    if (!rawInit || !parsedUid) {
      setInTelegram(false);
      setLoading(false);
      return;
    }

    setInTelegram(true);
    setInitData(rawInit);
    setUserId(parsedUid);
    void fetchState(rawInit, parsedUid, false);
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
        error?: string;
        reward_amount?: number;
        shakes_balance?: number;
        total_shakes_used?: number;
        balance?: number;
        total_earned?: number;
        recent_shakes?: MiniAppState['recent_shakes'];
      };

      if (!res.ok || !data.ok) {
        showToast('err', data.error || 'Could not open gift box.');
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error');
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
      showToast('ok', `Gift opened! +₹${won.toFixed(2)} added to your vault.`);
      return { ok: true, reward: won };
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Network error opening gift.');
      return { ok: false };
    }
  }, [initData, showToast, userId]);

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
        added_shakes?: number;
        shakes_balance?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showToast('err', data.error || 'Daily bonus already claimed.');
        return;
      }
      playSuccessDing();
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success');
      setAppState((prev) =>
        prev
          ? {
              ...prev,
              daily_ready: false,
              daily_cooldown_seconds: 86400,
              user: {
                ...prev.user,
                last_daily_shake_at: Math.floor(Date.now() / 1000),
                shakes_balance: Number(data.shakes_balance ?? prev.user.shakes_balance + (data.added_shakes || 1)),
              },
            }
          : prev
      );
      showToast('ok', `+${data.added_shakes || 1} Daily Shake claimed!`);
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
        body: JSON.stringify({
          initData,
          uid: userId,
          user_id: userId,
          code: cleaned,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        amount?: number;
        balance?: number;
        total_earned?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showToast('err', data.error || 'Gift code rejected.');
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error');
        return;
      }
      playSuccessDing();
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success');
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
      showToast('ok', data.message || `Unlocked +₹${Number(data.amount || 0).toFixed(2)}!`);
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
        entries?: MiniAppLeaderboard['entries'];
        my_referrals?: number;
      };
      if (res.ok && data.ok && data.prizes && data.entries) {
        setLeaderboard({
          ends_at: Number(data.ends_at || 0),
          prizes: data.prizes,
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
        balance?: number;
        upi_id?: string;
        recent_withdrawals?: MiniAppState['recent_withdrawals'];
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showToast('err', data.error || 'Withdrawal failed.');
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error');
        return;
      }
      playSuccessDing();
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success');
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
      showToast('ok', data.message || 'Withdrawal request submitted!');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Network error.');
    } finally {
      setWithdrawing(false);
    }
  };

  const referralLink = useMemo(() => {
    const botUser = appState?.bot_username || 'SantasSnowVaultBot';
    const uid = appState?.user.user_id || userId;
    return `https://t.me/${botUser}?start=ref_${uid}`;
  }, [appState?.bot_username, appState?.user.user_id, userId]);

  const handleCopyReferral = () => {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(referralLink).then(() => {
      setCopiedRef(true);
      playSuccessDing();
      showToast('ok', 'Invite link copied!');
      window.setTimeout(() => setCopiedRef(false), 1600);
    });
  };

  const handleShareReferral = () => {
    const msg = `Come shake Santa's Snow Vault with me! Open 3D gift boxes & win instant holiday cash:`;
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

  // Outside-Telegram lock screen (bright snowy light theme)
  if (!loading && !inTelegram) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5 relative overflow-hidden">
        <Snowfall />
        <div className="w-full max-w-[420px] snow-glass rounded-[30px] p-7 text-center relative z-10">
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-gradient-to-b from-[#ffe9ec] to-[#ffd2d7] border border-[#f5b4bc] flex items-center justify-center text-[#c81e32] shadow-sm">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#0f2e28] mb-2">
            Santa&apos;s Snow Vault
          </h1>
          <p className="text-sm text-[#3b5a55] leading-relaxed mb-5">
            Open this Mini App inside the <strong>Santa&apos;s Snow Vault</strong> Telegram bot to verify your device, shake the snow tree, and claim holiday gifts.
          </p>
          <div className="rounded-2xl bg-[#eef6fd] border border-[#cbe0f2] px-4 py-3 text-xs text-[#31556c] leading-relaxed">
            Tap <strong>🎄 Shake Tree</strong> or the Mini App Menu button inside Telegram to launch securely.
          </div>
        </div>
      </div>
    );
  }

  // Loading view
  if (loading && !appState) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5 relative overflow-hidden">
        <Snowfall />
        <div className="snow-glass rounded-[28px] px-7 py-8 text-center max-w-[340px] w-full relative z-10">
          <div className="w-12 h-12 mx-auto mb-3.5 rounded-full border-4 border-[#cbe0f2] border-t-[#c81e32] animate-spin" />
          <div className="font-display text-lg font-bold text-[#0f2e28]">
            Loading Santa&apos;s Snow Vault
          </div>
          <div className="text-xs text-[#45687f] mt-1">Preparing your snowy tree &amp; vault...</div>
        </div>
      </div>
    );
  }

  // Error view
  if (errorMsg && !appState) {
    return (
      <div className="min-h-screen flex items-center justify-center p-5 relative overflow-hidden">
        <Snowfall />
        <div className="snow-glass rounded-[28px] p-6 text-center max-w-[380px] w-full relative z-10">
          <div className="font-display text-xl font-bold text-[#c81e32] mb-2">
            Unable to Open Vault
          </div>
          <p className="text-sm text-[#3b5a55] mb-5 leading-relaxed">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void fetchState(initData, userId, false)}
            className="w-full min-h-[48px] rounded-2xl bg-gradient-to-b from-[#e02d3f] to-[#b81627] text-white font-bold text-sm cursor-pointer active:scale-[0.98]"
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
        <Snowfall />
        <div className="w-full max-w-[440px] snow-glass rounded-[30px] p-5 sm:p-6 relative z-10">
          <div className="text-center mb-5">
            <div className="text-3xl mb-2">📢</div>
            <h1 className="font-display text-2xl font-bold text-[#0f2e28] mb-1.5">
              Join Required Channels
            </h1>
            <p className="text-sm text-[#3b5a55]">
              Step 1 of 2 · Join our festive channels below, then tap Check Membership.
            </p>
          </div>
          <div className="space-y-2.5 mb-5">
            {appState.force_channels.map((ch) => (
              <div
                key={ch.channel_id}
                className="flex items-center justify-between gap-3 rounded-2xl bg-white/90 border border-[#d6e7f5] px-3.5 py-3"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-[#0f2e28] truncate">{ch.title}</div>
                  <div className="text-xs text-[#56768a]">
                    {ch.joined ? 'Joined' : 'Required to continue'}
                  </div>
                </div>
                {ch.joined ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0e6b4a] shrink-0">
                    <Check className="w-4 h-4" />
                    Done
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => openExternalTelegram(ch.invite_link)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#0e6b4a] hover:bg-[#0b563c] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <span>Join</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void fetchState(initData, userId, true)}
            disabled={refreshing}
            className="w-full min-h-[48px] rounded-2xl bg-gradient-to-b from-[#e02d3f] to-[#b81627] text-white font-bold text-sm shadow-lg shadow-red-900/20 cursor-pointer active:scale-[0.98] disabled:opacity-60"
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
        <Snowfall />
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

  // Podium display order: 2nd | 1st | 3rd
  const entries = liveLeaderboard?.entries || [];
  const prizes = liveLeaderboard?.prizes || [30, 20, 10];
  const slot1 = entries.find((e) => e.rank === 1) || null;
  const slot2 = entries.find((e) => e.rank === 2) || null;
  const slot3 = entries.find((e) => e.rank === 3) || null;

  return (
    <div className="min-h-screen relative pb-24">
      <Snowfall />

      {/* Toast Feedback */}
      {toast && (
        <div
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] px-4 py-2.5 rounded-2xl text-xs font-bold shadow-lg border ${
            toast.kind === 'ok'
              ? 'bg-[#e6f9f0] border-[#82d6b0] text-[#094a33]'
              : 'bg-[#ffe8eb] border-[#f5a9b3] text-[#8c1320]'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Compact Sticky Header (<=56px) */}
      <header className="sticky top-0 z-30 snow-glass-strong border-x-0 border-t-0 rounded-none">
        <div className="max-w-[520px] mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xl leading-none" aria-hidden="true">🎄</span>
            <span className="font-display text-[17px] font-bold text-[#0f2e28] truncate">
              {appState.brand_name}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="px-2.5 py-1 rounded-xl bg-[#eef6fd] border border-[#cbe0f2] text-xs font-extrabold text-[#0f2e28] tabular-nums">
              ₹{appState.user.balance.toFixed(2)}
            </div>
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute holiday chime' : 'Mute holiday chime'}
              className="w-9 h-9 rounded-xl bg-white border border-[#cfe2f2] flex items-center justify-center text-[#0f2e28] hover:bg-[#f2f9ff] cursor-pointer active:scale-95"
            >
              {muted ? <VolumeX className="w-4 h-4 text-[#647d8e]" /> : <Volume2 className="w-4 h-4 text-[#c81e32]" />}
            </button>
            <button
              type="button"
              onClick={() => void fetchState(initData, userId, true)}
              aria-label="Refresh vault"
              className="w-9 h-9 rounded-xl bg-white border border-[#cfe2f2] flex items-center justify-center text-[#0f2e28] hover:bg-[#f2f9ff] cursor-pointer active:scale-95"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin text-[#c81e32]' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-[520px] mx-auto px-3.5 sm:px-4 pt-4 relative z-10 space-y-4">
        {pausedForUser && (
          <div className="rounded-2xl bg-[#fff6db] border border-[#f2cb6d] px-4 py-3 text-xs text-[#734a06] font-medium text-center">
            Santa is currently restocking the Snow Vault. You can view your balance and history below.
          </div>
        )}

        {/* TAB 1: TREE */}
        {tab === 'tree' && (
          <>
            <ChristmasTreeScene
              shakesBalance={appState.user.shakes_balance}
              minReward={appState.settings.min_shake_reward}
              maxReward={appState.settings.max_shake_reward}
              disabled={pausedForUser}
              disabledReason="Restocking Soon"
              onOpenGift={handleOpenGiftFromTree}
            />

            {/* Clean inline stats row */}
            <div className="snow-glass rounded-3xl px-4 py-3.5 grid grid-cols-3 divide-x divide-[#d4e7f7] text-center">
              <div>
                <div className="text-[11px] font-medium text-[#54758a]">Shakes Ready</div>
                <div className="font-display text-2xl font-extrabold text-[#c81e32] tabular-nums">
                  {appState.user.shakes_balance}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-[#54758a]">Vault Balance</div>
                <div className="font-display text-2xl font-extrabold text-[#0f2e28] tabular-nums">
                  ₹{appState.user.balance.toFixed(0)}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-medium text-[#54758a]">Invites</div>
                <div className="font-display text-2xl font-extrabold text-[#0e6b4a] tabular-nums">
                  {appState.user.referral_count}
                </div>
              </div>
            </div>

            {/* Daily Bonus Card */}
            <div className="snow-glass rounded-3xl p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-bold text-sm text-[#0f2e28]">Daily Snow Shake</div>
                <div className="text-xs text-[#4a6a7f] mt-0.5 tabular-nums">
                  {liveDailyCooldown === 0
                    ? `Claim +${appState.settings.daily_bonus_shakes} free shake now`
                    : `Next free shake in ${formatCooldown(liveDailyCooldown)}`}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleClaimDaily()}
                disabled={liveDailyCooldown > 0 || claimingDaily || pausedForUser}
                className="min-h-[44px] px-4 rounded-2xl bg-[#0e6b4a] hover:bg-[#0b563c] text-white text-xs font-bold shrink-0 cursor-pointer active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {claimingDaily ? 'Claiming...' : liveDailyCooldown === 0 ? 'Claim Free' : 'Claimed'}
              </button>
            </div>
          </>
        )}

        {/* TAB 2: CODES */}
        {tab === 'codes' && (
          <div className="space-y-4">
            <div className="snow-glass rounded-[28px] p-5">
              <div className="flex items-center gap-2.5 mb-2">
                <div className="w-10 h-10 rounded-2xl bg-[#ffe7ea] border border-[#f5bcc3] flex items-center justify-center text-[#c81e32]">
                  <Ticket className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-xl font-bold text-[#0f2e28]">Redeem Gift Code</h2>
                  <p className="text-xs text-[#4a6a7f]">
                    Instant credit straight to your Snow Vault balance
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
                  className="w-full min-h-[50px] px-4 rounded-2xl bg-white border border-[#c3ddf2] text-[#0f2e28] font-mono text-sm font-semibold tracking-wider placeholder:text-[#8aa6bb] placeholder:font-sans placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-[#c81e32]/30 focus:border-[#c81e32]"
                />
                <button
                  type="submit"
                  disabled={!giftCodeInput.trim() || redeemingCode || pausedForUser}
                  className="w-full min-h-[50px] rounded-2xl bg-gradient-to-b from-[#e02d3f] to-[#b81627] hover:from-[#eb3b4c] hover:to-[#c91c2e] text-white font-bold text-sm shadow-lg shadow-red-900/20 cursor-pointer active:scale-[0.98] disabled:opacity-50"
                >
                  {redeemingCode ? 'Unlocking Gift Code...' : 'Redeem Code Now'}
                </button>
              </form>
            </div>

            {/* Prominent Daily Gift Codes Channel Link */}
            <div className="snow-glass rounded-[28px] p-5 bg-gradient-to-br from-[#ffffff]/95 to-[#e5f4ff]/90">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#e3f5ed] border border-[#a9e2c7] flex items-center justify-center text-[#0e6b4a] shrink-0">
                  <Megaphone className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-lg font-bold text-[#0f2e28]">
                    Daily Gift Codes
                  </h3>
                  <p className="text-xs text-[#3b5a55] leading-relaxed mt-0.5 mb-3.5">
                    Fresh Christmas codes drop every day in our official Telegram channel. Grab them before claim slots fill up!
                  </p>
                  <button
                    type="button"
                    onClick={() => openExternalTelegram(giftChannelUrl)}
                    className="w-full min-h-[46px] rounded-2xl bg-[#0e6b4a] hover:bg-[#0b563c] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98]"
                  >
                    <span>📢 Daily Gift Codes</span>
                    <ExternalLink className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: TOP 3 LEADERBOARD */}
        {tab === 'board' && (
          <div className="space-y-4">
            <div className="snow-glass rounded-[28px] p-5 text-center">
              <div className="flex items-center justify-between mb-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#9c6306]">
                  <Clock className="w-3.5 h-3.5" />
                  <span>{countdown.label}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleRefreshLeaderboard()}
                  disabled={loadingBoard}
                  className="text-xs font-semibold text-[#0e6b4a] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingBoard ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {/* Live Ticking Countdown */}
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
                      className="rounded-2xl bg-[#eef6fd] border border-[#cbe0f2] py-2.5 px-1"
                    >
                      <div className="font-display text-2xl font-extrabold text-[#0f2e28] tabular-nums leading-none">
                        {unit.value}
                      </div>
                      <div className="text-[10.5px] font-semibold text-[#54758a] mt-1">
                        {unit.label}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl bg-[#eef6fd] border border-[#cbe0f2] py-3 px-4 mb-5 text-xs font-semibold text-[#3d6178]">
                  Prize Pool: ₹{prizes[0]} · ₹{prizes[1]} · ₹{prizes[2]}
                </div>
              )}

              {/* 3D Sunlit Podium */}
              <div className="grid grid-cols-3 gap-2 items-end pt-3">
                {/* 2nd Place */}
                <div className="flex flex-col items-center">
                  <div className="text-lg mb-0.5">🥈</div>
                  <div className="text-xs font-bold text-[#0f2e28] truncate max-w-full">
                    {slot2 ? slot2.first_name : 'Open Slot'}
                  </div>
                  <div className="text-[11px] text-[#54758a] tabular-nums mb-1.5">
                    {slot2 ? `${slot2.referral_count} refs` : '0 refs'}
                  </div>
                  <div className="w-full h-24 rounded-t-2xl bg-gradient-to-b from-[#e4eef6] to-[#c4d8e8] border border-white shadow-inner flex flex-col items-center justify-center">
                    <span className="font-display text-lg font-extrabold text-[#244257] tabular-nums">
                      ₹{prizes[1]}
                    </span>
                    <span className="text-[10px] font-bold text-[#4e6d82]">2nd</span>
                  </div>
                </div>

                {/* 1st Place */}
                <div className="flex flex-col items-center">
                  <div className="text-2xl mb-0.5">🥇</div>
                  <div className="text-xs font-extrabold text-[#0f2e28] truncate max-w-full">
                    {slot1 ? slot1.first_name : 'Open Slot'}
                  </div>
                  <div className="text-[11px] font-semibold text-[#9c6306] tabular-nums mb-1.5">
                    {slot1 ? `${slot1.referral_count} refs` : '0 refs'}
                  </div>
                  <div className="w-full h-32 rounded-t-2xl bg-gradient-to-b from-[#ffe58f] to-[#eab308] border border-[#fff7d6] shadow-md flex flex-col items-center justify-center">
                    <span className="font-display text-2xl font-extrabold text-[#4a2e02] tabular-nums">
                      ₹{prizes[0]}
                    </span>
                    <span className="text-[10.5px] font-bold text-[#6e4504]">1st Place</span>
                  </div>
                </div>

                {/* 3rd Place */}
                <div className="flex flex-col items-center">
                  <div className="text-lg mb-0.5">🥉</div>
                  <div className="text-xs font-bold text-[#0f2e28] truncate max-w-full">
                    {slot3 ? slot3.first_name : 'Open Slot'}
                  </div>
                  <div className="text-[11px] text-[#54758a] tabular-nums mb-1.5">
                    {slot3 ? `${slot3.referral_count} refs` : '0 refs'}
                  </div>
                  <div className="w-full h-20 rounded-t-2xl bg-gradient-to-b from-[#f3d1b0] to-[#d99d6a] border border-[#fce8d5] shadow-inner flex flex-col items-center justify-center">
                    <span className="font-display text-lg font-extrabold text-[#4f2c11] tabular-nums">
                      ₹{prizes[2]}
                    </span>
                    <span className="text-[10px] font-bold text-[#6e411d]">3rd</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Your Rank Summary + Invite CTA */}
            <div className="snow-glass rounded-3xl p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-xs text-[#54758a]">Your verified invites</div>
                <div className="font-display text-2xl font-extrabold text-[#0e6b4a] tabular-nums">
                  {liveLeaderboard?.my_referrals ?? appState.user.referral_count}
                </div>
              </div>
              <button
                type="button"
                onClick={handleShareReferral}
                className="min-h-[44px] px-4 rounded-2xl bg-gradient-to-b from-[#e02d3f] to-[#b81627] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer active:scale-95"
              >
                <Share2 className="w-4 h-4" />
                <span>Invite Friends</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 4: VAULT */}
        {tab === 'vault' && (
          <div className="space-y-4">
            {/* Balance Summary */}
            <div className="snow-glass rounded-[28px] p-5">
              <div className="text-xs font-semibold text-[#54758a]">Available Vault Balance</div>
              <div className="font-display text-4xl font-extrabold text-[#0f2e28] tabular-nums mt-0.5 mb-3">
                ₹{appState.user.balance.toFixed(2)}
              </div>
              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[#d4e7f7] text-xs">
                <div>
                  <div className="text-[#54758a]">Earned</div>
                  <div className="font-bold text-[#0e6b4a] tabular-nums">
                    ₹{appState.user.total_earned.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[#54758a]">Withdrawn</div>
                  <div className="font-bold text-[#0f2e28] tabular-nums">
                    ₹{appState.user.total_withdrawn.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[#54758a]">Gifts Opened</div>
                  <div className="font-bold text-[#c81e32] tabular-nums">
                    {appState.user.total_shakes_used}
                  </div>
                </div>
              </div>
            </div>

            {/* Invite & Shakes */}
            <div className="snow-glass rounded-[28px] p-5">
              <div className="font-bold text-sm text-[#0f2e28] mb-1">
                Invite Friends · +{appState.settings.refer_shakes} Shake Each
              </div>
              <div className="text-xs text-[#4a6a7f] mb-3">
                Earn +{appState.settings.refer_shakes} bonus tree shake for every real verified friend who joins.
              </div>
              <div className="bg-[#eef6fd] border border-[#cbe0f2] rounded-xl px-3 py-2 font-mono text-[11.5px] text-[#21455c] break-all mb-3">
                {referralLink}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyReferral}
                  className="min-h-[44px] rounded-2xl bg-white border border-[#c3ddf2] text-[#0f2e28] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                >
                  {copiedRef ? <Check className="w-4 h-4 text-[#0e6b4a]" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedRef ? 'Copied' : 'Copy Link'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleShareReferral}
                  className="min-h-[44px] rounded-2xl bg-[#0e6b4a] hover:bg-[#0b563c] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share</span>
                </button>
              </div>
            </div>

            {/* UPI Withdraw Form */}
            <div className="snow-glass rounded-[28px] p-5">
              <div className="flex items-center justify-between mb-3">
                <div className="font-bold text-sm text-[#0f2e28]">Withdraw to UPI</div>
                <span className="text-xs font-semibold text-[#54758a] tabular-nums">
                  Min ₹{appState.settings.min_withdraw}
                </span>
              </div>
              <form onSubmit={handleWithdraw} className="space-y-3">
                <input
                  type="text"
                  value={upiInput}
                  onChange={(e) => setUpiInput(e.target.value)}
                  placeholder="UPI ID (e.g. name@okaxis)"
                  className="w-full min-h-[46px] px-3.5 rounded-2xl bg-white border border-[#c3ddf2] text-sm text-[#0f2e28] placeholder:text-[#8aa6bb] focus:outline-none focus:ring-2 focus:ring-[#0e6b4a]/30 focus:border-[#0e6b4a]"
                />
                <input
                  type="number"
                  step="0.01"
                  min={appState.settings.min_withdraw}
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder={`Amount (₹${appState.settings.min_withdraw}+)`}
                  className="w-full min-h-[46px] px-3.5 rounded-2xl bg-white border border-[#c3ddf2] text-sm text-[#0f2e28] tabular-nums placeholder:text-[#8aa6bb] focus:outline-none focus:ring-2 focus:ring-[#0e6b4a]/30 focus:border-[#0e6b4a]"
                />
                <button
                  type="submit"
                  disabled={withdrawing}
                  className="w-full min-h-[48px] rounded-2xl bg-gradient-to-b from-[#e02d3f] to-[#b81627] text-white font-bold text-sm shadow-lg shadow-red-900/20 cursor-pointer active:scale-[0.98] disabled:opacity-50"
                >
                  {withdrawing ? 'Submitting Request...' : 'Request UPI Payout'}
                </button>
              </form>
            </div>

            {/* Recent Gift Drops */}
            <div className="snow-glass rounded-[28px] p-5">
              <div className="font-bold text-sm text-[#0f2e28] mb-2.5">Recent Gift Drops</div>
              {appState.recent_shakes.length === 0 ? (
                <div className="text-xs text-[#54758a] py-3">
                  No gifts opened yet. Head to the Tree tab to shake your first gift!
                </div>
              ) : (
                <div className="divide-y divide-[#d9eaf8]">
                  {appState.recent_shakes.slice(0, 6).map((s) => (
                    <div key={s.id} className="flex items-center justify-between py-2.5 text-xs">
                      <div>
                        <div className="font-semibold text-[#0f2e28]">Christmas Gift Drop</div>
                        <div className="text-[11px] text-[#54758a]">{formatTime(s.created_at)}</div>
                      </div>
                      <span className="font-bold text-[#0e6b4a] tabular-nums">
                        +₹{Number(s.reward_amount).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Withdrawal History */}
            <div className="snow-glass rounded-[28px] p-5">
              <div className="font-bold text-sm text-[#0f2e28] mb-2.5">Withdrawal History</div>
              {appState.recent_withdrawals.length === 0 ? (
                <div className="text-xs text-[#54758a] py-3">No withdrawals requested yet.</div>
              ) : (
                <div className="divide-y divide-[#d9eaf8]">
                  {appState.recent_withdrawals.slice(0, 6).map((w) => (
                    <div key={w.id} className="flex items-center justify-between py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0f2e28] truncate">
                          #{w.id} · {w.upi_id}
                        </div>
                        <div className="text-[11px] text-[#54758a]">{formatTime(w.created_at)}</div>
                      </div>
                      <div className="text-right shrink-0 ml-2">
                        <div className="font-bold text-[#0f2e28] tabular-nums">
                          ₹{Number(w.amount).toFixed(2)}
                        </div>
                        <div
                          className={`text-[10.5px] font-bold capitalize ${
                            w.status === 'paid'
                              ? 'text-[#0e6b4a]'
                              : w.status === 'rejected'
                                ? 'text-[#c81e32]'
                                : 'text-[#b87a09]'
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
        )}
      </main>

      {/* Fixed Bottom Navigation — 4 Custom Festive Tabs */}
      <nav
        className="fixed bottom-0 inset-x-0 z-30 snow-glass-strong border-x-0 border-b-0 rounded-none"
        aria-label="Main navigation"
      >
        <div className="max-w-[520px] mx-auto px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-4 gap-1">
          {[
            { id: 'tree' as AppTab, label: 'Tree', Icon: Gift },
            { id: 'codes' as AppTab, label: 'Codes', Icon: Ticket },
            { id: 'board' as AppTab, label: 'Top 3', Icon: Trophy },
            { id: 'vault' as AppTab, label: 'Vault', Icon: Wallet },
          ].map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  if (id === 'board') void handleRefreshLeaderboard();
                }}
                className={`min-h-[48px] rounded-2xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#ffe9ec] text-[#c81e32]'
                    : 'text-[#4e6d82] hover:bg-[#eef6fd] hover:text-[#0f2e28]'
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
