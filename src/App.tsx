import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Gift,
  Lock,
  RefreshCw,
  Share2,
  Snowflake,
  Trees,
  Users,
  Wallet,
} from 'lucide-react';
import { ChristmasTreeScene, type TreeStage } from './components/ChristmasTreeScene';
import { DeviceShieldGate } from './components/DeviceShieldGate';
import { Snowfall } from './components/Snowfall';
import type { MiniAppState } from './types';
import { resolveApiBase } from './utils/deviceShield';

type TabKey = 'home' | 'refer' | 'wallet';

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatDate(unixSec: number): string {
  if (!unixSec) return 'Just now';
  try {
    return new Date(unixSec * 1000).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Recent';
  }
}

export default function App() {
  const [initData, setInitData] = useState<string>('');
  const [bootChecked, setBootChecked] = useState<boolean>(false);
  const [loadingState, setLoadingState] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');
  const [appState, setAppState] = useState<MiniAppState | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>('home');

  // Tree Shake interaction state
  const [treeStage, setTreeStage] = useState<TreeStage>('idle');
  const [droppedReward, setDroppedReward] = useState<number | null>(null);
  const [pendingBalance, setPendingBalance] = useState<number | null>(null);
  const [shakeBusy, setShakeBusy] = useState(false);
  const [actionToast, setActionToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [dailyBusy, setDailyBusy] = useState(false);

  // Refer & Earn copy state
  const [copiedLink, setCopiedLink] = useState(false);

  // Wallet withdrawal form state
  const [upiInput, setUpiInput] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [withdrawNotice, setWithdrawNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setActionToast({ kind, text });
    window.setTimeout(() => {
      setActionToast((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  }, []);

  const fetchMiniAppState = useCallback(async (rawInitData: string, explicitUid?: number) => {
    setLoadingState(true);
    setLoadError('');
    try {
      const apiBase = resolveApiBase();
      const res = await fetch(`${apiBase}/api/miniapp/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          initData: rawInitData,
          uid: explicitUid,
          user_id: explicitUid,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<MiniAppState> & {
        error?: string;
        reason?: string;
      };
      if (!res.ok || !data.ok || !data.user || !data.settings) {
        const msg = data.error || `Failed to load (${res.status})`;
        setLoadError(`HTTP ${res.status}: ${msg}`);
        setAppState(null);
        return;
      }
      setAppState(data as MiniAppState);
      if (data.user.upi_id) {
        setUpiInput((prev) => prev || data.user!.upi_id || '');
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach server.');
    } finally {
      setLoadingState(false);
    }
  }, []);

  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    const rawInitData = typeof tg?.initData === 'string' ? tg.initData.trim() : '';

    if (!rawInitData) {
      setInitData('');
      setBootChecked(true);
      return;
    }

    tg?.ready();
    tg?.expand();
    setInitData(rawInitData);
    setBootChecked(true);

    const params = new URLSearchParams(window.location.search);
    const tgUid = tg?.initDataUnsafe?.user?.id
      ? Math.trunc(Number(tg.initDataUnsafe.user.id))
      : undefined;
    const urlUidRaw = (params.get('uid') || '').replace(/[^0-9]/g, '');
    const resolvedUid = tgUid || (urlUidRaw ? Math.trunc(Number(urlUidRaw)) : undefined);

    void fetchMiniAppState(rawInitData, resolvedUid);
  }, [fetchMiniAppState]);

  const handleOpenExternalChannel = (url: string) => {
    const tg = window.Telegram?.WebApp;
    if (tg?.openTelegramLink && url.startsWith('https://t.me')) {
      tg.openTelegramLink(url);
      return;
    }
    if (tg?.openLink) {
      tg.openLink(url);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleClaimDaily = async () => {
    if (!appState || !initData || dailyBusy || !appState.daily_ready) return;
    setDailyBusy(true);
    try {
      const apiBase = resolveApiBase();
      const res = await fetch(`${apiBase}/api/miniapp/claim-daily`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          initData,
          uid: appState.user.user_id,
          user_id: appState.user.user_id,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        added_shakes?: number;
        shakes_balance?: number;
        daily_cooldown_seconds?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showToast('err', data.error || 'Could not claim daily bonus shakes.');
        return;
      }
      setAppState((prev) =>
        prev
          ? {
              ...prev,
              daily_ready: false,
              daily_cooldown_seconds: data.daily_cooldown_seconds ?? 86400,
              user: {
                ...prev.user,
                shakes_balance: data.shakes_balance ?? prev.user.shakes_balance + (data.added_shakes ?? 1),
              },
            }
          : prev
      );
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success');
      showToast('ok', `Added +${data.added_shakes ?? 1} free daily shake!`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Network error.');
    } finally {
      setDailyBusy(false);
    }
  };

  const handleShakeTree = async () => {
    if (!appState || !initData || shakeBusy || appState.user.shakes_balance <= 0) return;
    setShakeBusy(true);
    setTreeStage('shaking');
    setDroppedReward(null);
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred('heavy');

    try {
      const apiBase = resolveApiBase();
      const shakeCall = fetch(`${apiBase}/api/shake-tree`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          initData,
          uid: appState.user.user_id,
          user_id: appState.user.user_id,
        }),
      });
      // Let the vigorous tree shake play visibly for at least ~900ms
      const [res] = await Promise.all([
        shakeCall,
        new Promise((resolve) => window.setTimeout(resolve, 920)),
      ]);
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reward_amount?: number;
        shakes_balance?: number;
        total_shakes_used?: number;
        balance?: number;
        total_earned?: number;
        recent_shakes?: MiniAppState['recent_shakes'];
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setTreeStage('idle');
        showToast('err', data.error || 'Could not shake the tree.');
        return;
      }

      setDroppedReward(Number(data.reward_amount ?? appState.settings.min_shake_reward));
      setPendingBalance(Number(data.balance ?? appState.user.balance));
      setAppState((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                shakes_balance: Number(data.shakes_balance ?? Math.max(0, prev.user.shakes_balance - 1)),
                total_shakes_used: Number(data.total_shakes_used ?? prev.user.total_shakes_used + 1),
                total_earned: Number(data.total_earned ?? prev.user.total_earned),
              },
              recent_shakes: data.recent_shakes ?? prev.recent_shakes,
            }
          : prev
      );
      setTreeStage('dropped');
    } catch (err) {
      setTreeStage('idle');
      showToast('err', err instanceof Error ? err.message : 'Network error.');
    } finally {
      setShakeBusy(false);
    }
  };

  const handleOpenDroppedGift = () => {
    setTreeStage('opened');
    window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success');
    if (pendingBalance !== null) {
      setAppState((prev) =>
        prev ? { ...prev, user: { ...prev.user, balance: pendingBalance } } : prev
      );
      setPendingBalance(null);
    }
  };

  const handleResetTreeStage = () => {
    setTreeStage('idle');
    setDroppedReward(null);
  };

  const handleCopyInvite = () => {
    if (!appState || !navigator.clipboard) return;
    const link = `https://t.me/${appState.bot_username}?start=${appState.user.user_id}`;
    navigator.clipboard.writeText(link).then(() => {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
      showToast('ok', 'Invite link copied!');
    });
  };

  const handleShareInvite = () => {
    if (!appState) return;
    const link = `https://t.me/${appState.bot_username}?start=${appState.user.user_id}`;
    const shareText = encodeURIComponent(
      `🎄 Shake ${appState.brand_name} and unwrap ₹${appState.settings.min_shake_reward}–₹${appState.settings.max_shake_reward} per gift! Join with my link:`
    );
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${shareText}`;
    handleOpenExternalChannel(shareUrl);
  };

  const handleSubmitWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appState || !initData || withdrawBusy) return;
    setWithdrawNotice(null);

    const upi = upiInput.trim();
    const amount = Number(amountInput);
    if (!/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}$/.test(upi)) {
      setWithdrawNotice({ kind: 'err', text: 'Enter a valid UPI ID (e.g. name@okaxis).' });
      return;
    }
    if (!Number.isFinite(amount) || amount < appState.settings.min_withdraw) {
      setWithdrawNotice({
        kind: 'err',
        text: `Minimum withdrawal is ₹${appState.settings.min_withdraw}.`,
      });
      return;
    }
    if (amount > appState.user.balance) {
      setWithdrawNotice({ kind: 'err', text: 'Amount exceeds your available balance.' });
      return;
    }

    setWithdrawBusy(true);
    try {
      const apiBase = resolveApiBase();
      const res = await fetch(`${apiBase}/api/miniapp/withdraw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          initData,
          uid: appState.user.user_id,
          user_id: appState.user.user_id,
          upi_id: upi,
          amount,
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
        setWithdrawNotice({ kind: 'err', text: data.error || 'Withdrawal failed.' });
        return;
      }

      setAppState((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                balance: Number(data.balance ?? Math.max(0, prev.user.balance - amount)),
                upi_id: data.upi_id ?? upi,
              },
              recent_withdrawals: data.recent_withdrawals ?? prev.recent_withdrawals,
            }
          : prev
      );
      setAmountInput('');
      setWithdrawNotice({ kind: 'ok', text: data.message || 'Withdrawal submitted!' });
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success');
    } catch (err) {
      setWithdrawNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Network error.',
      });
    } finally {
      setWithdrawBusy(false);
    }
  };

  // 1. Outside Telegram Locked Gate
  if (bootChecked && !initData) {
    return (
      <div className="min-h-screen xmas-bg flex items-center justify-center px-4 py-8 relative overflow-hidden">
        <Snowfall />
        <main className="w-full max-w-[440px] xmas-glass border border-amber-200/15 rounded-3xl p-6 text-center relative z-10">
          <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-red-600/20 border border-red-400/35 flex items-center justify-center text-amber-300">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#FAF7F2] mb-2 text-balance">
            Open Inside Santa&apos;s Gift Tree
          </h1>
          <p className="text-sm text-emerald-100/75 leading-relaxed mb-5">
            Direct browser access is locked. Launch this Mini App from the official Telegram bot to verify your device and shake gifts safely.
          </p>
          <div className="text-left text-xs text-emerald-100/85 bg-[#04100d]/70 border border-emerald-200/12 rounded-2xl p-4 space-y-2 leading-relaxed">
            <div>1. Open the Telegram bot and send <code className="text-amber-300">/start</code>.</div>
            <div>2. Join all required holiday channels.</div>
            <div>3. Tap <strong className="text-[#FAF7F2]">Bonus / Shake Tree</strong> to open inside Telegram.</div>
          </div>
        </main>
      </div>
    );
  }

  // 2. Loading Bootstrap State
  if (!bootChecked || (loadingState && !appState)) {
    return (
      <div className="min-h-screen xmas-bg flex items-center justify-center px-4 relative overflow-hidden">
        <Snowfall />
        <div className="text-center relative z-10">
          <div className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-emerald-900/60 border border-amber-300/30 flex items-center justify-center text-amber-300">
            <Snowflake className="w-6 h-6 animate-spin" />
          </div>
          <p className="font-display text-lg text-[#FAF7F2]">Warming up the fireplace...</p>
          <p className="text-xs text-emerald-200/65 mt-1">Syncing your holiday tree &amp; wallet</p>
        </div>
      </div>
    );
  }

  // 3. Fatal Auth / Network Load Error
  if (loadError && !appState) {
    return (
      <div className="min-h-screen xmas-bg flex items-center justify-center px-4 py-8 relative overflow-hidden">
        <Snowfall />
        <main className="w-full max-w-[440px] xmas-glass border border-rose-400/25 rounded-3xl p-6 text-center relative z-10">
          <div className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-center text-rose-300">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="font-display text-xl font-bold text-[#FAF7F2] mb-2">
            Session Verification Required
          </h1>
          <p className="text-xs text-rose-200 leading-relaxed mb-5 break-words">{loadError}</p>
          <button
            type="button"
            onClick={() => void fetchMiniAppState(initData)}
            className="w-full min-h-[48px] rounded-2xl bg-amber-400 text-[#1d1202] font-semibold text-sm hover:bg-amber-300 transition-colors cursor-pointer"
          >
            Try Again
          </button>
        </main>
      </div>
    );
  }

  if (!appState) return null;

  // 4. Season Paused / Maintenance Gate (Owner exempt)
  if (!appState.owner_exempt && (!appState.season_active || appState.maintenance)) {
    return (
      <div className="min-h-screen xmas-bg flex items-center justify-center px-4 py-8 relative overflow-hidden">
        <Snowfall />
        <main className="w-full max-w-[440px] xmas-glass border border-amber-200/15 rounded-3xl p-6 text-center relative z-10">
          <Snowflake className="w-10 h-10 mx-auto mb-3 text-amber-300" />
          <h1 className="font-display text-2xl font-bold text-[#FAF7F2] mb-2">
            Santa Is Restocking Gifts
          </h1>
          <p className="text-sm text-emerald-100/75 leading-relaxed mb-5">
            {appState.brand_name} is taking a short break to refill the gift boxes. Please check back in a little while.
          </p>
          <button
            type="button"
            onClick={() => void fetchMiniAppState(initData, appState.user.user_id)}
            className="w-full min-h-[46px] rounded-2xl bg-emerald-900/70 border border-emerald-300/25 text-[#FAF7F2] text-sm font-medium hover:bg-emerald-800 cursor-pointer"
          >
            Check Again
          </button>
        </main>
      </div>
    );
  }

  // 5. Force Channel Gate (Must join all channels first)
  if (!appState.owner_exempt && !appState.user.channel_verified && appState.force_channels.length > 0) {
    return (
      <div className="min-h-screen xmas-bg flex items-center justify-center px-4 py-8 relative overflow-hidden">
        <Snowfall />
        <main className="w-full max-w-[440px] xmas-glass border border-amber-200/15 rounded-3xl p-6 relative z-10">
          <div className="text-center mb-5">
            <div className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300">
              <Trees className="w-6 h-6" />
            </div>
            <h1 className="font-display text-2xl font-bold text-[#FAF7F2] mb-1.5 text-balance">
              Join Channels to Unlock the Tree
            </h1>
            <p className="text-xs text-emerald-100/75 leading-relaxed">
              Join all required channels below to unlock {appState.brand_name} and unwrap ₹{appState.settings.min_shake_reward}+ per shake.
            </p>
          </div>

          <div className="space-y-2.5 mb-5">
            {appState.force_channels.map((ch) => (
              <div
                key={ch.channel_id}
                className="flex items-center justify-between gap-3 bg-[#04100d]/70 border border-emerald-200/12 rounded-2xl px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#FAF7F2] truncate">{ch.title}</div>
                  <div className={`text-[11.5px] ${ch.joined ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {ch.joined ? 'Joined' : 'Required'}
                  </div>
                </div>
                {!ch.joined ? (
                  <button
                    type="button"
                    onClick={() => handleOpenExternalChannel(ch.invite_link)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-[#FAF7F2] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>Join</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <Check className="w-5 h-5 text-emerald-400 shrink-0" />
                )}
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void fetchMiniAppState(initData, appState.user.user_id)}
            disabled={loadingState}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-amber-400 to-amber-500 text-[#1d1202] font-semibold text-sm hover:from-amber-300 hover:to-amber-400 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${loadingState ? 'animate-spin' : ''}`} />
            <span>{loadingState ? 'Checking Membership...' : 'Re-check Membership'}</span>
          </button>
        </main>
      </div>
    );
  }

  // 6. Device Shield Gate (Preserves exact existing scanner + /api/verify-device logic)
  if (!appState.owner_exempt && (!appState.user.device_verified || appState.user.reverify_required)) {
    return (
      <div className="min-h-screen xmas-bg flex items-center justify-center px-4 py-6 relative overflow-hidden">
        <Snowfall />
        <DeviceShieldGate
          brandName={appState.brand_name}
          initData={initData}
          userId={appState.user.user_id}
          channelVerified={appState.user.channel_verified}
          reverifyRequired={appState.user.reverify_required}
          onVerified={(hash) => {
            setAppState((prev) =>
              prev
                ? {
                    ...prev,
                    user: {
                      ...prev.user,
                      device_verified: true,
                      reverify_required: false,
                      device_hash: hash,
                    },
                  }
                : prev
            );
            void fetchMiniAppState(initData, appState.user.user_id);
          }}
        />
      </div>
    );
  }

  const inviteLink = `https://t.me/${appState.bot_username}?start=${appState.user.user_id}`;
  const referShakesWord = appState.settings.refer_shakes === 1 ? 'Shake' : 'Shakes';
  const dailyShakesWord = appState.settings.daily_bonus_shakes === 1 ? 'Shake' : 'Shakes';
  const shakesEarnedFromRefers = appState.user.referral_count * appState.settings.refer_shakes;

  return (
    <div className="min-h-screen xmas-bg text-[#FAF7F2] relative overflow-x-hidden pb-24">
      <Snowfall />

      {/* Compact Sticky Top Header (<= 56px) */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 xmas-nav-bar border-b border-amber-200/12 flex items-center justify-between gap-4">
        <span className="font-display text-lg font-bold tracking-tight text-[#FAF7F2] whitespace-nowrap truncate">
          {appState.brand_name}
        </span>
        <button
          type="button"
          onClick={() => void fetchMiniAppState(initData, appState.user.user_id)}
          disabled={loadingState}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl text-xs font-mono text-amber-200 hover:bg-emerald-900/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Refresh balance and tree state"
        >
          <span>₹{appState.user.balance.toFixed(2)}</span>
          <RefreshCw className={`w-3.5 h-3.5 opacity-80 ${loadingState ? 'animate-spin' : ''}`} />
        </button>
      </header>

      {/* Inline Toast Feedback */}
      {actionToast && (
        <div
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl text-xs font-semibold shadow-xl border ${
            actionToast.kind === 'ok'
              ? 'bg-emerald-900/95 border-emerald-400/40 text-emerald-100'
              : 'bg-rose-950/95 border-rose-400/40 text-rose-100'
          }`}
          role="status"
        >
          {actionToast.text}
        </div>
      )}

      {/* Main Content Container (mobile-first, expands cleanly on desktop) */}
      <main className="relative z-10 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-4">
        {activeTab === 'home' && (
          <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-6 items-start">
            {/* Left / Centerpiece: Animated Christmas Tree */}
            <section className="xmas-glass border border-amber-200/15 rounded-3xl p-5 flex flex-col items-center">
              <div className="text-center mb-2">
                <p className="text-xs font-medium text-amber-200/95 tracking-wide">
                  ₹{appState.settings.min_shake_reward}+ Guaranteed Per Shake
                  <span aria-hidden="true"> · </span>
                  Daily Bonus: {appState.settings.daily_bonus_shakes} {dailyShakesWord}
                </p>
              </div>

              <ChristmasTreeScene
                stage={treeStage}
                droppedReward={droppedReward}
                minReward={appState.settings.min_shake_reward}
                maxReward={appState.settings.max_shake_reward}
                shakesAvailable={appState.user.shakes_balance}
                isBusy={shakeBusy}
                onShake={handleShakeTree}
                onOpenGift={handleOpenDroppedGift}
                onResetStage={handleResetTreeStage}
              />

              <p className="text-[12px] text-emerald-100/65 text-center mt-3 max-w-[300px] leading-relaxed">
                Tap Shake Tree to drop a wrapped box, then tap the gift to reveal ₹{appState.settings.min_shake_reward}–₹{appState.settings.max_shake_reward} live.
              </p>
            </section>

            {/* Right / Below-Tree Stats & Daily Bonus */}
            <aside className="space-y-4">
              <section className="xmas-glass-warm border border-amber-300/20 rounded-3xl p-5">
                <div className="flex items-end justify-between gap-4 pb-4 mb-4 border-b border-amber-200/12">
                  <div>
                    <div className="text-xs text-amber-100/70 mb-0.5">Shakes Available</div>
                    <div className="font-mono text-3xl font-semibold text-amber-200 tabular-nums">
                      {appState.user.shakes_balance}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-amber-100/70 mb-0.5">Wallet Balance</div>
                    <div className="font-mono text-2xl font-semibold text-[#FAF7F2] tabular-nums">
                      ₹{appState.user.balance.toFixed(2)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#FAF7F2]">
                      Daily Bonus Shake
                    </div>
                    <div className="text-xs text-amber-100/70">
                      {appState.daily_ready
                        ? `Claim +${appState.settings.daily_bonus_shakes} free ${dailyShakesWord.toLowerCase()} now`
                        : `Next claim in ${formatCountdown(appState.daily_cooldown_seconds)}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleClaimDaily}
                    disabled={!appState.daily_ready || dailyBusy}
                    className="min-h-[44px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#1d1202] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {dailyBusy
                      ? 'Claiming...'
                      : appState.daily_ready
                        ? `Claim +${appState.settings.daily_bonus_shakes}`
                        : 'Claimed'}
                  </button>
                </div>
              </section>

              <section className="xmas-glass border border-emerald-200/12 rounded-3xl p-5 space-y-3">
                <h2 className="font-display text-lg font-semibold text-[#FAF7F2]">
                  Want More Shakes?
                </h2>
                <p className="text-xs text-emerald-100/75 leading-relaxed">
                  Every friend who joins via your invite link and passes Device Shield awards you <strong className="text-amber-200">+{appState.settings.refer_shakes} {referShakesWord}</strong> right here on the tree (not direct cash in chat).
                </p>
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab('refer')}
                    className="min-h-[44px] rounded-xl bg-emerald-800/70 border border-emerald-300/25 text-xs font-semibold text-[#FAF7F2] hover:bg-emerald-700/80 transition-colors cursor-pointer"
                  >
                    Invite Friends
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('wallet')}
                    className="min-h-[44px] rounded-xl bg-[#04100d]/70 border border-emerald-200/15 text-xs font-semibold text-amber-200 hover:bg-emerald-950 transition-colors cursor-pointer"
                  >
                    Open Wallet
                  </button>
                </div>
              </section>
            </aside>
          </div>
        )}

        {activeTab === 'refer' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <section className="xmas-glass-warm border border-amber-300/20 rounded-3xl p-5 sm:p-6">
              <div className="flex items-center gap-3 mb-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-400/20 border border-amber-300/35 flex items-center justify-center text-amber-300 shrink-0">
                  <Gift className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="font-display text-xl font-bold text-[#FAF7F2]">
                    +{appState.settings.refer_shakes} {referShakesWord} per valid friend!
                  </h1>
                  <p className="text-xs text-amber-100/75">
                    Friend must join channels &amp; pass Device Shield
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 py-4 my-4 border-y border-amber-200/12">
                <div>
                  <div className="text-xs text-amber-100/65 mb-0.5">Verified Friends</div>
                  <div className="font-mono text-2xl font-semibold text-[#FAF7F2] tabular-nums">
                    {appState.user.referral_count}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-amber-100/65 mb-0.5">Shakes Earned</div>
                  <div className="font-mono text-2xl font-semibold text-amber-300 tabular-nums">
                    {shakesEarnedFromRefers}
                  </div>
                </div>
              </div>

              <div className="bg-[#04100d]/75 border border-amber-200/15 rounded-2xl p-3.5 mb-4">
                <div className="text-[11.5px] text-emerald-200/65 mb-1">Your Invite Link</div>
                <div className="font-mono text-xs text-amber-100 break-all select-all">
                  {inviteLink}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-900/80 border border-emerald-300/25 text-xs font-semibold text-[#FAF7F2] hover:bg-emerald-800 transition-colors cursor-pointer"
                >
                  {copiedLink ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedLink ? 'Copied!' : 'Copy Link'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleShareInvite}
                  className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-amber-400 to-amber-500 text-[#1d1202] text-xs font-semibold hover:from-amber-300 hover:to-amber-400 transition-colors cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share in Telegram</span>
                </button>
              </div>
            </section>

            <section className="xmas-glass border border-emerald-200/12 rounded-3xl p-5 sm:p-6">
              <h2 className="font-display text-lg font-semibold text-[#FAF7F2] mb-4">
                How Holiday Invites Work
              </h2>
              <ol className="space-y-4 text-sm text-emerald-100/80 leading-relaxed">
                <li className="flex gap-3">
                  <span className="font-mono text-amber-300 font-semibold shrink-0">01.</span>
                  <span>Share your personal Telegram link with real friends who love festive rewards.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono text-amber-300 font-semibold shrink-0">02.</span>
                  <span>They join the required channels and pass one-time Device Shield verification.</span>
                </li>
                <li className="flex gap-3">
                  <span className="font-mono text-amber-300 font-semibold shrink-0">03.</span>
                  <span>You receive <strong className="text-amber-200">+{appState.settings.refer_shakes} {referShakesWord}</strong> automatically. Come back here to shake the tree and unwrap ₹{appState.settings.min_shake_reward}–₹{appState.settings.max_shake_reward}!</span>
                </li>
              </ol>
            </section>
          </div>
        )}

        {activeTab === 'wallet' && (
          <div className="grid grid-cols-1 lg:grid-cols-[0.95fr_1.05fr] gap-6 items-start">
            <div className="space-y-4">
              {/* Balance Summary */}
              <section className="xmas-glass-warm border border-amber-300/20 rounded-3xl p-5">
                <div className="text-xs text-amber-100/70 mb-1">Available Balance</div>
                <div className="font-mono text-3xl font-semibold text-[#FAF7F2] tabular-nums mb-4">
                  ₹{appState.user.balance.toFixed(2)}
                </div>
                <div className="grid grid-cols-2 gap-4 pt-3.5 border-t border-amber-200/12 text-xs">
                  <div>
                    <div className="text-amber-100/65">Gifts Opened</div>
                    <div className="font-mono text-base font-semibold text-amber-200 tabular-nums mt-0.5">
                      {appState.user.total_shakes_used}
                    </div>
                  </div>
                  <div>
                    <div className="text-amber-100/65">Total Withdrawn</div>
                    <div className="font-mono text-base font-semibold text-emerald-300 tabular-nums mt-0.5">
                      ₹{appState.user.total_withdrawn.toFixed(2)}
                    </div>
                  </div>
                </div>
              </section>

              {/* Withdrawal Request Form (synced directly with bot D1 table) */}
              <section className="xmas-glass border border-emerald-200/12 rounded-3xl p-5">
                <h2 className="font-display text-lg font-semibold text-[#FAF7F2] mb-1">
                  Request UPI Withdrawal
                </h2>
                <p className="text-xs text-emerald-200/65 mb-4">
                  Minimum ₹{appState.settings.min_withdraw} · Synced live with the Telegram bot
                </p>

                <form onSubmit={handleSubmitWithdrawal} className="space-y-3.5">
                  <div>
                    <label htmlFor="upi-input" className="block text-xs text-emerald-100/80 mb-1">
                      UPI ID
                    </label>
                    <input
                      id="upi-input"
                      type="text"
                      value={upiInput}
                      onChange={(e) => setUpiInput(e.target.value)}
                      placeholder="yourname@okaxis"
                      autoComplete="off"
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#04100d]/80 border border-emerald-200/20 text-sm text-[#FAF7F2] placeholder:text-emerald-200/35 focus:outline-none focus:border-amber-300"
                    />
                  </div>
                  <div>
                    <label htmlFor="amt-input" className="block text-xs text-emerald-100/80 mb-1">
                      Amount (₹)
                    </label>
                    <input
                      id="amt-input"
                      type="number"
                      step="0.01"
                      min={appState.settings.min_withdraw}
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder={`Min ${appState.settings.min_withdraw}`}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#04100d]/80 border border-emerald-200/20 text-sm font-mono text-[#FAF7F2] placeholder:text-emerald-200/35 focus:outline-none focus:border-amber-300"
                    />
                  </div>

                  {withdrawNotice && (
                    <div
                      className={`text-xs rounded-xl p-3 border ${
                        withdrawNotice.kind === 'ok'
                          ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-100'
                          : 'bg-rose-500/15 border-rose-400/30 text-rose-100'
                      }`}
                    >
                      {withdrawNotice.text}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={withdrawBusy}
                    className="w-full min-h-[48px] rounded-2xl bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-[#1d1202] font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {withdrawBusy ? 'Submitting...' : 'Submit Withdrawal Request'}
                  </button>
                </form>
              </section>
            </div>

            <div className="space-y-4">
              {/* Recent Gift Drops */}
              <section className="xmas-glass border border-emerald-200/12 rounded-3xl p-5">
                <h2 className="font-display text-lg font-semibold text-[#FAF7F2] mb-3">
                  Recent Gift Drops
                </h2>
                {appState.recent_shakes.length === 0 ? (
                  <p className="text-xs text-emerald-200/60 py-4 text-center">
                    No gifts unwrapped yet. Shake the Christmas tree on Home!
                  </p>
                ) : (
                  <div className="divide-y divide-emerald-200/10">
                    {appState.recent_shakes.map((item) => (
                      <div key={item.id} className="flex items-center justify-between py-2.5 text-xs">
                        <div>
                          <div className="font-medium text-[#FAF7F2]">Gift Tree Shake</div>
                          <div className="text-emerald-200/55">{formatDate(item.created_at)}</div>
                        </div>
                        <span className="font-mono font-semibold text-amber-300 tabular-nums">
                          +₹{Number(item.reward_amount).toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Recent Withdrawals */}
              <section className="xmas-glass border border-emerald-200/12 rounded-3xl p-5">
                <h2 className="font-display text-lg font-semibold text-[#FAF7F2] mb-3">
                  Withdrawal History
                </h2>
                {appState.recent_withdrawals.length === 0 ? (
                  <p className="text-xs text-emerald-200/60 py-4 text-center">
                    No withdrawal requests yet.
                  </p>
                ) : (
                  <div className="divide-y divide-emerald-200/10">
                    {appState.recent_withdrawals.map((wd) => (
                      <div key={wd.id} className="flex items-center justify-between py-2.5 text-xs gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-[#FAF7F2] truncate">{wd.upi_id}</div>
                          <div className="text-emerald-200/55">
                            #{wd.id}
                            <span aria-hidden="true"> · </span>
                            {formatDate(wd.created_at)}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono font-semibold text-[#FAF7F2] tabular-nums">
                            ₹{Number(wd.amount).toFixed(2)}
                          </div>
                          <div
                            className={`text-[11px] font-medium capitalize ${
                              wd.status === 'paid'
                                ? 'text-emerald-300'
                                : wd.status === 'rejected'
                                  ? 'text-rose-300'
                                  : 'text-amber-300'
                            }`}
                          >
                            {wd.status}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </main>

      {/* Fixed Bottom Navigation — EXACTLY 3 Tabs */}
      <nav
        className="fixed bottom-0 left-0 right-0 z-40 xmas-nav-bar border-t border-amber-200/15 pb-safe"
        aria-label="Primary Navigation"
      >
        <div className="max-w-lg mx-auto grid grid-cols-3 h-16">
          {(
            [
              { key: 'home', label: 'Home', Icon: Trees },
              { key: 'refer', label: 'Refer', Icon: Users },
              { key: 'wallet', label: 'Wallet', Icon: Wallet },
            ] as const
          ).map(({ key, label, Icon }) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                  active ? 'text-amber-300' : 'text-emerald-100/55 hover:text-emerald-100/85'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.8} />
                <span className="text-[11px] font-medium leading-none">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
