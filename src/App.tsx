import React, { useEffect, useState } from 'react';
import { Check, Copy, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';

interface TelegramWebApp {
  initData?: string;
  initDataUnsafe?: {
    user?: {
      id?: number;
      first_name?: string;
      username?: string;
    };
  };
  ready: () => void;
  expand: () => void;
  close: () => void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

interface DeviceSignals {
  userAgent: string;
  platform: string;
  screen: {
    width: number;
    height: number;
    colorDepth: number;
    pixelRatio: number;
  };
  timezone: string;
  language: string;
  hardwareConcurrency: number;
  maxTouchPoints: number;
  canvasFingerprint: string;
}

function renderCanvasFingerprint(): string {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 60;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-canvas';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0F1522';
    ctx.fillRect(0, 0, 240, 60);
    ctx.fillStyle = '#10B981';
    ctx.font = '14px sans-serif';
    ctx.fillText('LootFactory::Integrity#9.4', 10, 12);
    ctx.strokeStyle = '#38BDF8';
    ctx.beginPath();
    ctx.arc(195, 30, 16, 0, Math.PI * 1.65);
    ctx.stroke();
    return canvas.toDataURL();
  } catch {
    return 'canvas-blocked';
  }
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export default function App() {
  const [initData, setInitData] = useState<string>('');
  const [uid, setUid] = useState<string>('');
  const [signals, setSignals] = useState<DeviceSignals | null>(null);
  const [deviceHash, setDeviceHash] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [result, setResult] = useState<{
    kind: 'ok' | 'warn' | 'err';
    message: string;
    accountCount?: number;
    isCluster?: boolean;
  } | null>(null);

  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    const rawInitData = typeof tg?.initData === 'string' ? tg.initData.trim() : '';

    if (!rawInitData) {
      setInitData('');
      return;
    }

    tg?.ready();
    tg?.expand();
    setInitData(rawInitData);

    const params = new URLSearchParams(window.location.search);
    const tgUid = tg?.initDataUnsafe?.user?.id ? String(tg.initDataUnsafe.user.id) : '';
    const resolvedUid = tgUid || (params.get('uid') || '').replace(/[^0-9]/g, '');
    setUid(resolvedUid);

    let cancelled = false;

    (async () => {
      const canvasRaw = renderCanvasFingerprint();
      const canvasHash = (await sha256Hex(canvasRaw)).slice(0, 16);

      const collected: DeviceSignals = {
        userAgent: navigator.userAgent || '',
        platform: navigator.platform || 'unknown',
        screen: {
          width: window.screen?.width || 0,
          height: window.screen?.height || 0,
          colorDepth: window.screen?.colorDepth || 0,
          pixelRatio: window.devicePixelRatio || 1,
        },
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        language: navigator.language || 'en',
        hardwareConcurrency: navigator.hardwareConcurrency || 0,
        maxTouchPoints: navigator.maxTouchPoints || 0,
        canvasFingerprint: canvasHash,
      };

      const canonical = JSON.stringify({
        p: collected.platform,
        s: collected.screen,
        tz: collected.timezone,
        l: collected.language,
        hc: collected.hardwareConcurrency,
        tp: collected.maxTouchPoints,
        cf: collected.canvasFingerprint,
      });

      const hash = await sha256Hex(canonical);
      if (!cancelled) {
        setSignals(collected);
        setDeviceHash(hash);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleCopyHash = () => {
    if (!deviceHash) return;
    navigator.clipboard.writeText(deviceHash).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const handleVerify = async () => {
    if (!initData || !deviceHash || !uid || !signals) return;
    setSubmitting(true);
    setResult(null);

    try {
      const res = await fetch('/api/verify-device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: Number(uid),
          initData,
          device_hash: deviceHash,
          signals,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.ok) {
        setResult({
          kind: 'err',
          message: data.error || 'Verification rejected.',
        });
        setSubmitting(false);
        return;
      }

      setResult({
        kind: data.isCluster ? 'warn' : 'ok',
        accountCount: data.accountCount,
        isCluster: data.isCluster,
        message:
          data.message ||
          (data.isCluster
            ? `Device verified. Multi-account cluster flagged (${data.accountCount} accounts).`
            : 'Device verified successfully! Return to the bot to claim your reward.'),
      });
    } catch {
      setResult({
        kind: 'err',
        message: 'Network error while verifying device.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const isInsideTelegram = initData.length > 0;

  return (
    <div className="min-h-screen bg-[#080C14] text-slate-100 flex items-center justify-center px-4 py-6">
      <main className="w-full max-w-[440px] bg-[#0F1522] border border-slate-800/80 rounded-2xl p-6">
        <div className="flex items-center justify-between pb-4 mb-5 border-b border-slate-800/80">
          <span className="font-display text-lg font-bold tracking-tight text-slate-50">
            Loot Factory
          </span>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            {isInsideTelegram ? (uid ? `UID ${uid}` : 'UID Missing') : 'Access Locked'}
          </span>
        </div>

        {!isInsideTelegram ? (
          <section className="bg-[#080C14] border border-slate-800/80 rounded-xl p-6 text-center">
            <div className="w-11 h-11 mx-auto mb-4 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center text-rose-400">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="font-display text-lg font-bold text-slate-50 mb-2">
              Open inside Loot Factory Telegram Mini App
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed mb-4">
              Direct browser access is disabled. Device verification requires a signed Telegram WebApp session.
            </p>
            <div className="text-left text-xs text-slate-300 bg-[#0F1522] border border-slate-800/80 rounded-lg p-3.5 space-y-1.5 leading-relaxed">
              <div>1. Open the Loot Factory bot inside Telegram.</div>
              <div>2. Tap Verify on the bottom keyboard.</div>
              <div>3. Launch Device Shield Mini App directly from the bot.</div>
            </div>
          </section>
        ) : (
          <section>
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-50 mb-1.5">
              Device Integrity Check
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed mb-5">
              Cryptographic hardware check to unlock signup rewards and guard payouts against multi-account abuse.
            </p>

            <div className="bg-[#080C14] border border-slate-800/80 rounded-xl overflow-hidden mb-4 text-xs">
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-800/80">
                <span className="text-slate-400">Platform</span>
                <span className="font-mono text-slate-200 truncate max-w-[220px]">
                  {signals?.platform || 'Scanning...'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-800/80">
                <span className="text-slate-400">Display</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {signals
                    ? `${signals.screen.width}x${signals.screen.height} @${signals.screen.pixelRatio}x`
                    : 'Scanning...'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-800/80">
                <span className="text-slate-400">Timezone</span>
                <span className="font-mono text-slate-200 truncate max-w-[220px]">
                  {signals?.timezone || 'Scanning...'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-800/80">
                <span className="text-slate-400">CPU Cores</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {signals ? String(signals.hardwareConcurrency || 'N/A') : 'Scanning...'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-slate-400">Canvas Render</span>
                <span className="font-mono text-slate-200">
                  {signals?.canvasFingerprint || 'Computing...'}
                </span>
              </div>
            </div>

            <div className="bg-[#080C14] border border-slate-800/80 rounded-xl p-3.5 mb-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-slate-400">SHA-256 Device Hash</span>
                <button
                  type="button"
                  onClick={handleCopyHash}
                  disabled={!deviceHash}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#141C2E] border border-slate-800 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  {copied ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy Hash</span>
                    </>
                  )}
                </button>
              </div>
              <div className="font-mono text-xs text-slate-200 break-all leading-relaxed select-all">
                {deviceHash || 'Generating hardware signature...'}
              </div>
            </div>

            {result && (
              <div
                className={`rounded-xl p-3.5 mb-4 border text-xs leading-relaxed flex items-start gap-2.5 ${
                  result.kind === 'ok'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : result.kind === 'warn'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                }`}
              >
                {result.kind === 'ok' ? (
                  <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                ) : (
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div>{result.message}</div>
              </div>
            )}

            <button
              type="button"
              onClick={handleVerify}
              disabled={submitting || !deviceHash || !uid || result?.kind === 'ok' || result?.kind === 'warn'}
              className="w-full min-h-[48px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting
                ? 'Verifying Signature...'
                : result?.kind === 'ok' || result?.kind === 'warn'
                  ? 'Device Verified'
                  : 'Verify This Device'}
            </button>

            {(result?.kind === 'ok' || result?.kind === 'warn') && (
              <button
                type="button"
                onClick={() => window.Telegram?.WebApp?.close()}
                className="w-full min-h-[44px] mt-2.5 rounded-xl bg-[#141C2E] border border-slate-800 text-slate-100 font-medium text-sm hover:bg-slate-800 cursor-pointer"
              >
                Return to Loot Factory Bot
              </button>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
