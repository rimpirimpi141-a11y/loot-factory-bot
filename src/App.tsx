import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Lock,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';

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

type VerifyStatusCode =
  | 'verified'
  | 'flagged_clone'
  | 'banned_device'
  | 'invalid_init_data';

interface DeviceSignals {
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

const DEFAULT_WORKER_API_BASE =
  'https://loot-factory-bot.rimpirimpi141.workers.dev';

function resolveApiBase(): string {
  const override = (
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_API_BASE_URL || ''
  )
    .trim()
    .replace(/\/$/, '');
  if (override) return override;
  const host = window.location.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') {
    return '';
  }
  return DEFAULT_WORKER_API_BASE;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
    ctx.fillText('LootFactory::Shield#9.4', 10, 12);
    ctx.strokeStyle = '#38BDF8';
    ctx.beginPath();
    ctx.arc(195, 30, 16, 0, Math.PI * 1.65);
    ctx.stroke();
    return canvas.toDataURL();
  } catch {
    return 'canvas-blocked';
  }
}

function getWebglInfo(): { vendor: string; renderer: string } {
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return { vendor: 'no-webgl', renderer: 'no-webgl' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const vendor = ext
      ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '')
      : String(gl.getParameter(gl.VENDOR) || '');
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    return {
      vendor: vendor || 'unknown',
      renderer: renderer || 'unknown',
    };
  } catch {
    return { vendor: 'webgl-blocked', renderer: 'webgl-blocked' };
  }
}

function getAudioFingerprint(): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const timer = window.setTimeout(() => finish('audio-timeout'), 650);
    try {
      const Ctx =
        window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext;
      if (!Ctx) {
        window.clearTimeout(timer);
        finish('no-audio');
        return;
      }
      const ctx = new Ctx(1, 44100, 44100);
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(10000, ctx.currentTime);
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-50, ctx.currentTime);
      comp.knee.setValueAtTime(40, ctx.currentTime);
      comp.ratio.setValueAtTime(12, ctx.currentTime);
      comp.attack.setValueAtTime(0, ctx.currentTime);
      comp.release.setValueAtTime(0.25, ctx.currentTime);
      osc.connect(comp);
      comp.connect(ctx.destination);
      osc.start(0);
      ctx
        .startRendering()
        .then((buf) => {
          window.clearTimeout(timer);
          const data = buf.getChannelData(0);
          let sum = 0;
          for (let i = 4500; i < 5000; i++) {
            sum += Math.abs(data[i] || 0);
          }
          finish(sum.toFixed(6));
        })
        .catch(() => {
          window.clearTimeout(timer);
          finish('audio-blocked');
        });
    } catch {
      window.clearTimeout(timer);
      finish('audio-error');
    }
  });
}

function readIdbToken(): Promise<string> {
  return new Promise((resolve) => {
    try {
      if (!window.indexedDB) {
        resolve('');
        return;
      }
      const req = indexedDB.open('lf_shield_db', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('tokens')) {
          req.result.createObjectStore('tokens');
        }
      };
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction('tokens', 'readonly');
          const getReq = tx.objectStore('tokens').get('lf_device_token');
          getReq.onsuccess = () =>
            resolve(typeof getReq.result === 'string' ? getReq.result : '');
          getReq.onerror = () => resolve('');
        } catch {
          resolve('');
        }
      };
      req.onerror = () => resolve('');
    } catch {
      resolve('');
    }
  });
}

function writeIdbToken(token: string): void {
  try {
    if (!window.indexedDB) return;
    const req = indexedDB.open('lf_shield_db', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('tokens')) {
        req.result.createObjectStore('tokens');
      }
    };
    req.onsuccess = () => {
      try {
        const tx = req.result.transaction('tokens', 'readwrite');
        tx.objectStore('tokens').put(token, 'lf_device_token');
      } catch {
        // Ignore storage restrictions in private WebViews
      }
    };
  } catch {
    // Ignore storage restrictions in private WebViews
  }
}

async function getPersistenceToken(): Promise<string> {
  let lsToken = '';
  try {
    lsToken = localStorage.getItem('lf_device_token') || '';
  } catch {
    // Ignore
  }
  const idbToken = await readIdbToken();
  let token = lsToken || idbToken;
  if (!token) {
    const rnd = new Uint8Array(16);
    crypto.getRandomValues(rnd);
    token = Array.from(rnd)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  try {
    if (lsToken !== token) localStorage.setItem('lf_device_token', token);
  } catch {
    // Ignore
  }
  if (idbToken !== token) writeIdbToken(token);
  return token;
}

export default function App() {
  const [initData, setInitData] = useState<string>('');
  const [uid, setUid] = useState<string>('');
  const [signals, setSignals] = useState<DeviceSignals | null>(null);
  const [deviceHash, setDeviceHash] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [scanning, setScanning] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [channelVerified, setChannelVerified] = useState<boolean>(false);
  const [channelLabel, setChannelLabel] = useState<string>('Checking...');
  const [deviceStepState, setDeviceStepState] = useState<
    'idle' | 'ok' | 'warn' | 'err'
  >('idle');
  const [deviceStepLabel, setDeviceStepLabel] = useState<string>('Scanning...');
  const [result, setResult] = useState<{
    kind: 'ok' | 'warn' | 'err';
    status: VerifyStatusCode;
    title: string;
    message: string;
    accountCount?: number;
  } | null>(null);

  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    const rawInitData =
      typeof tg?.initData === 'string' ? tg.initData.trim() : '';

    if (!rawInitData) {
      setInitData('');
      setScanning(false);
      return;
    }

    tg?.ready();
    tg?.expand();
    setInitData(rawInitData);

    const params = new URLSearchParams(window.location.search);
    const tgUid = tg?.initDataUnsafe?.user?.id
      ? String(tg.initDataUnsafe.user.id)
      : '';
    const resolvedUid =
      tgUid || (params.get('uid') || '').replace(/[^0-9]/g, '');
    setUid(resolvedUid);

    let cancelled = false;

    // Fetch live bot verification status directly from Cloudflare Worker D1 API
    (async () => {
      try {
        const apiBase = resolveApiBase();
        const numericUid = resolvedUid ? Math.trunc(Number(resolvedUid)) : undefined;
        const res = await fetch(`${apiBase}/api/verify-status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            initData: rawInitData,
            uid: numericUid,
            user_id: numericUid,
          }),
        });
        if (!res.ok) {
          if (!cancelled) setChannelLabel('Pending in bot');
          return;
        }
        const data = await res.json();
        if (!cancelled) {
          const joined = Boolean(data.channel_verified);
          setChannelVerified(joined);
          setChannelLabel(joined ? 'Joined & synced' : 'Pending in bot');
          if (data.reverify_required) {
            setDeviceStepState('warn');
            setDeviceStepLabel('Re-verify required');
          } else if (data.verified === true || data.device_verified === true) {
            setDeviceStepState('ok');
            setDeviceStepLabel('Previously verified');
          }
        }
      } catch {
        if (!cancelled) setChannelLabel('Sync pending');
      }
    })();

    // Collect strict ~99% hardware/browser/GPU/audio/persistence signals
    (async () => {
      const canvasRaw = renderCanvasFingerprint();
      const canvasHash = (await sha256Hex(canvasRaw)).slice(0, 16);
      const webgl = getWebglInfo();
      const audioRaw = await getAudioFingerprint();
      const audioHash = (await sha256Hex(audioRaw)).slice(0, 16);
      const persistenceToken = await getPersistenceToken();
      const navWithMem = navigator as Navigator & { deviceMemory?: number };
      const deviceMemory = Number(navWithMem.deviceMemory || 0);

      const collected: DeviceSignals = {
        userAgent: navigator.userAgent || '',
        platform: navigator.platform || 'unknown',
        vendor: navigator.vendor || 'unknown',
        screen: {
          width: window.screen?.width || 0,
          height: window.screen?.height || 0,
          colorDepth: window.screen?.colorDepth || 0,
          pixelRatio: window.devicePixelRatio || 1,
        },
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        language: navigator.language || 'en',
        hardwareConcurrency: navigator.hardwareConcurrency || 0,
        deviceMemory,
        maxTouchPoints: navigator.maxTouchPoints || 0,
        webdriver: Boolean(navigator.webdriver),
        canvasFingerprint: canvasHash,
        webglVendor: webgl.vendor,
        webglRenderer: webgl.renderer,
        audioFingerprint: audioHash,
        persistenceToken,
      };

      const canonical = JSON.stringify({
        p: collected.platform,
        v: collected.vendor,
        s: collected.screen,
        tz: collected.timezone,
        l: collected.language,
        hc: collected.hardwareConcurrency,
        dm: collected.deviceMemory,
        tp: collected.maxTouchPoints,
        cf: collected.canvasFingerprint,
        wv: collected.webglVendor,
        wr: collected.webglRenderer,
        af: collected.audioFingerprint,
      });

      const hash = await sha256Hex(canonical);
      if (!cancelled) {
        setSignals(collected);
        setDeviceHash(hash);
        setScanning(false);
        if (!resolvedUid) {
          setDeviceStepState('err');
          setDeviceStepLabel('UID missing');
          setResult({
            kind: 'err',
            status: 'invalid_init_data',
            title: 'Session Incomplete',
            message: 'Telegram User ID was not found inside WebApp context.',
          });
        } else {
          setDeviceStepLabel('Ready to verify');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleCopyHash = () => {
    if (!deviceHash || !navigator.clipboard) return;
    navigator.clipboard.writeText(deviceHash).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const handleVerify = async () => {
    if (!initData || !deviceHash || !uid || !signals) return;
    setSubmitting(true);
    setScanning(true);
    setResult(null);
    setDeviceStepState('idle');
    setDeviceStepLabel('Verifying...');

    try {
      const apiBase = resolveApiBase();
      const numericUid = Math.trunc(Number(uid));
      const res = await fetch(`${apiBase}/api/verify-device`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: numericUid,
          user_id: numericUid,
          initData,
          device_hash: deviceHash,
          signals,
        }),
      });
      const data = await res.json().catch(() => ({} as Record<string, unknown>));
      const isVerifiedOk =
        res.ok &&
        Boolean(data.ok) &&
        (data.verified === true || data.device_verified === true);
      const statusCode: VerifyStatusCode =
        (data.status as VerifyStatusCode | undefined) ||
        (isVerifiedOk ? 'verified' : 'invalid_init_data');

      if (typeof data.channel_verified === 'boolean') {
        setChannelVerified(data.channel_verified);
        setChannelLabel(
          data.channel_verified ? 'Joined & synced' : 'Pending in bot'
        );
      }

      if (!res.ok || !data.ok || !isVerifiedOk) {
        const isWarn = statusCode === 'flagged_clone';
        setDeviceStepState(isWarn ? 'warn' : 'err');
        setDeviceStepLabel(
          statusCode === 'banned_device'
            ? 'Blocked'
            : isWarn
              ? 'Flagged clone'
              : `HTTP ${res.status}`
        );
        const errText = String(data.error || `Request failed (HTTP ${res.status}).`);
        const reasonSuffix =
          data.reason && typeof data.reason === 'string' && !errText.includes(data.reason)
            ? ` (${data.reason})`
            : '';
        setResult({
          kind: isWarn ? 'warn' : 'err',
          status: statusCode,
          title:
            statusCode === 'banned_device'
              ? 'Device Blocked'
              : statusCode === 'flagged_clone'
                ? 'Duplicate Device Flagged'
                : `Verification Failed (HTTP ${res.status})`,
          message: `HTTP ${res.status}: ${errText}${reasonSuffix}`,
          accountCount: typeof data.accountCount === 'number' ? data.accountCount : undefined,
        });
        return;
      }

      const isCluster = Boolean(
        !data.ownerExempt && (data.isCluster || statusCode === 'flagged_clone')
      );
      setDeviceStepState(isCluster ? 'warn' : 'ok');
      setDeviceStepLabel(isCluster ? 'Cluster noted' : 'Verified');
      setResult({
        kind: isCluster ? 'warn' : 'ok',
        status: 'verified',
        title: isCluster ? 'Verified with Warning' : 'Device Shield Verified',
        accountCount: typeof data.accountCount === 'number' ? data.accountCount : undefined,
        message:
          String(
            data.message ||
              (isCluster
                ? `Device linked with cluster warning (${data.accountCount} accounts).`
                : 'Device verified successfully! Return to the bot to claim your reward.')
          ),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
      setDeviceStepState('err');
      setDeviceStepLabel('Network error');
      setResult({
        kind: 'err',
        status: 'invalid_init_data',
        title: 'Connection Error',
        message: `Could not reach verification API: ${msg}`,
      });
    } finally {
      setSubmitting(false);
      setScanning(false);
    }
  };

  const isInsideTelegram = initData.length > 0;
  const isBlocked = result?.status === 'banned_device';
  const isDone = result?.kind === 'ok' || result?.kind === 'warn';
  const showReturnBtn = Boolean(result);

  const radarBorderClass =
    result?.kind === 'ok'
      ? 'border-emerald-400/60 bg-emerald-500/15 shadow-[0_0_28px_rgba(16,185,129,0.24)]'
      : result?.kind === 'warn'
        ? 'border-amber-400/60 bg-amber-500/15 shadow-[0_0_28px_rgba(245,158,11,0.2)]'
        : result?.kind === 'err'
          ? 'border-rose-400/60 bg-rose-500/15 shadow-[0_0_28px_rgba(239,68,68,0.2)]'
          : 'border-slate-700/80 bg-[#0A1220]/90';

  const heroTitle = result
    ? result.title
    : submitting
      ? 'Verifying Integrity'
      : scanning
        ? 'Scanning Device Shield'
        : 'Shield Signature Ready';

  const heroSubtitle = result
    ? result.message
    : submitting
      ? 'Cross-checking initData HMAC-SHA256 & clone clusters.'
      : scanning
        ? 'Collecting cryptographic hardware, GPU, audio, and storage signals to lock payouts to one real device.'
        : 'Tap below to bind this device securely and sync your bot status.';

  return (
    <div className="min-h-screen lf-bg-mesh text-slate-100 flex items-center justify-center px-4 py-6">
      <main className="w-full max-w-[440px] lf-glass-card border border-slate-700/40 rounded-[20px] p-5 sm:p-6">
        <div className="flex items-center justify-between pb-3.5 mb-4 border-b border-slate-700/40">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-400/35 flex items-center justify-center text-emerald-300">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span className="font-display text-base font-bold tracking-tight text-slate-50">
              Loot Factory
            </span>
          </div>
          <span className="font-mono text-[11.5px] text-slate-400 tabular-nums">
            {isInsideTelegram
              ? uid
                ? `UID ${uid}`
                : 'UID Missing'
              : 'Access Locked'}
          </span>
        </div>

        {!isInsideTelegram ? (
          <section className="bg-[#080D16]/75 border border-slate-700/40 rounded-2xl p-6 text-center">
            <div className="w-12 h-12 mx-auto mb-4 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300">
              <Lock className="w-5 h-5" />
            </div>
            <h1 className="font-display text-[17px] font-bold text-slate-50 mb-2">
              Open inside Loot Factory Telegram Mini App
            </h1>
            <p className="text-[13px] text-slate-400 leading-relaxed mb-4">
              Direct browser access is blocked. Device verification requires a
              cryptographically signed Telegram WebApp session.
            </p>
            <div className="text-left text-xs text-slate-300 bg-slate-900/70 border border-slate-700/40 rounded-xl p-3.5 space-y-1.5 leading-relaxed">
              <div>
                1. Open the <strong className="text-slate-100">Loot Factory</strong> bot inside Telegram.
              </div>
              <div>2. Join all required Force-Join channels.</div>
              <div>
                3. Tap <strong className="text-slate-100">Open Device Shield</strong> from the bot to launch securely.
              </div>
            </div>
          </section>
        ) : (
          <section>
            {/* Radar Scanner Hero */}
            <div className="flex flex-col items-center text-center pt-1 pb-4">
              <div className="relative w-[88px] h-[88px] flex items-center justify-center mb-3.5">
                {scanning && (
                  <div className="lf-radar-ring absolute inset-0 rounded-full border border-emerald-400/45" />
                )}
                <div
                  className={`relative w-[72px] h-[72px] rounded-full overflow-hidden border flex items-center justify-center transition-colors duration-300 ${radarBorderClass}`}
                >
                  {scanning && (
                    <div className="lf-radar-sweep absolute inset-0 rounded-full" />
                  )}
                  <div className="relative z-10">
                    {result?.kind === 'err' ? (
                      <ShieldX className="w-7 h-7 text-rose-300" />
                    ) : result?.kind === 'warn' ? (
                      <ShieldAlert className="w-7 h-7 text-amber-300" />
                    ) : (
                      <ShieldCheck className="w-7 h-7 text-emerald-300" />
                    )}
                  </div>
                </div>
              </div>
              <h1 className="font-display text-xl font-bold tracking-tight text-slate-50 mb-1">
                {heroTitle}
              </h1>
              <p className="text-[13px] text-slate-400 leading-relaxed max-w-[340px]">
                {heroSubtitle}
              </p>
            </div>

            {/* 2-Step Progress Tracker */}
            <div
              className="bg-[#080D16]/75 border border-slate-700/40 rounded-2xl px-3.5 py-3 mb-3.5 grid grid-cols-[1fr_24px_1fr] items-center gap-1.5"
              aria-label="Verification Progress"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`w-[26px] h-[26px] rounded-full shrink-0 border flex items-center justify-center font-mono text-[11px] font-semibold ${
                    channelVerified
                      ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-300'
                      : 'bg-slate-900/90 border-slate-600/50 text-slate-400'
                  }`}
                >
                  {channelVerified ? '✓' : '1'}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100 truncate">
                    Channel Gate
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {channelLabel}
                  </div>
                </div>
              </div>

              <div className="h-0.5 rounded bg-slate-700/50 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-300"
                  style={{ width: channelVerified ? '100%' : '22%' }}
                />
              </div>

              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`w-[26px] h-[26px] rounded-full shrink-0 border flex items-center justify-center font-mono text-[11px] font-semibold ${
                    deviceStepState === 'ok'
                      ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-300'
                      : deviceStepState === 'warn'
                        ? 'bg-amber-500/15 border-amber-400/60 text-amber-300'
                        : deviceStepState === 'err'
                          ? 'bg-rose-500/15 border-rose-400/60 text-rose-300'
                          : 'bg-slate-900/90 border-slate-600/50 text-slate-400'
                  }`}
                >
                  {deviceStepState === 'ok'
                    ? '✓'
                    : deviceStepState === 'warn'
                      ? '!'
                      : deviceStepState === 'err'
                        ? '✕'
                        : '2'}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-100 truncate">
                    Device Shield
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {deviceStepLabel}
                  </div>
                </div>
              </div>
            </div>

            {/* Compact Signal Summary (No Raw JSON Dumps) */}
            <div className="bg-[#080D16]/75 border border-slate-700/40 rounded-2xl overflow-hidden mb-3.5 text-xs">
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-700/30">
                <span className="text-slate-400">Platform</span>
                <span className="font-mono text-slate-200 truncate max-w-[220px]">
                  {signals?.platform || 'Scanning...'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-700/30">
                <span className="text-slate-400">Display</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {signals
                    ? `${signals.screen.width}×${signals.screen.height} @${signals.screen.pixelRatio}x`
                    : 'Scanning...'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-700/30">
                <span className="text-slate-400">GPU Renderer</span>
                <span className="font-mono text-slate-200 truncate max-w-[220px]">
                  {signals?.webglRenderer || 'Scanning...'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-700/30">
                <span className="text-slate-400">Cores / Memory</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {signals
                    ? `${signals.hardwareConcurrency || 'N/A'} cores / ${signals.deviceMemory ? `${signals.deviceMemory}GB` : 'N/A'}`
                    : 'Scanning...'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-700/30">
                <span className="text-slate-400">Canvas Hash</span>
                <span className="font-mono text-slate-200">
                  {signals?.canvasFingerprint || 'Computing...'}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-slate-400">Audio Signature</span>
                <span className="font-mono text-slate-200">
                  {signals?.audioFingerprint || 'Sampling...'}
                </span>
              </div>
            </div>

            {/* Copyable SHA-256 Hash */}
            <div className="bg-[#080D16]/75 border border-slate-700/40 rounded-2xl p-3.5 mb-3.5">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11.5px] text-slate-400">
                  SHA-256 Device Hash
                </span>
                <button
                  type="button"
                  onClick={handleCopyHash}
                  disabled={!deviceHash}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800/70 border border-slate-700/60 text-[11.5px] font-medium text-slate-200 hover:bg-slate-700/70 cursor-pointer disabled:opacity-45"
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
              <div className="font-mono text-[11.5px] text-slate-200 break-all leading-relaxed select-all">
                {deviceHash || 'Generating hardware signature...'}
              </div>
            </div>

            {/* Status Banner */}
            {result && (
              <div
                className={`rounded-xl p-3.5 mb-3.5 border text-xs leading-relaxed ${
                  result.kind === 'ok'
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                    : result.kind === 'warn'
                      ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                      : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                }`}
              >
                <div>{result.message}</div>
                <div className="font-mono text-[11px] opacity-80 mt-1">
                  STATUS: {result.status}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleVerify}
              disabled={submitting || scanning || !deviceHash || !uid || isDone || isBlocked}
              className="w-full min-h-[48px] rounded-[13px] bg-gradient-to-br from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-[#032619] font-semibold text-sm shadow-[0_10px_26px_-10px_rgba(16,185,129,0.55)] transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting
                ? 'Verifying Signature...'
                : scanning
                  ? 'Preparing Shield...'
                  : isBlocked
                    ? 'Device Blocked'
                    : isDone
                      ? 'Device Verified'
                      : result
                        ? 'Retry Verification'
                        : 'Verify This Device'}
            </button>

            {showReturnBtn && (
              <button
                type="button"
                onClick={() => window.Telegram?.WebApp?.close()}
                className="w-full min-h-[44px] mt-2.5 rounded-[13px] bg-slate-800/65 border border-slate-700/60 text-slate-100 font-medium text-sm hover:bg-slate-700/65 cursor-pointer"
              >
                Return to Loot Factory Bot
              </button>
            )}

            <p className="mt-3.5 text-[11.5px] text-slate-400 text-center leading-relaxed">
              Protected by Telegram initData HMAC-SHA256 &amp; multi-layer clone
              detection.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}
