import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import type { DeviceSignals, VerifyStatusCode } from '../types';
import { collectDeviceFingerprint, resolveApiBase } from '../utils/deviceShield';

interface DeviceShieldGateProps {
  brandName: string;
  initData: string;
  userId: number;
  channelVerified: boolean;
  reverifyRequired: boolean;
  onVerified: (deviceHash: string) => void;
}

export const DeviceShieldGate: React.FC<DeviceShieldGateProps> = ({
  brandName,
  initData,
  userId,
  channelVerified,
  reverifyRequired,
  onVerified,
}) => {
  const [signals, setSignals] = useState<DeviceSignals | null>(null);
  const [deviceHash, setDeviceHash] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [scanning, setScanning] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{
    kind: 'ok' | 'warn' | 'err';
    status: VerifyStatusCode;
    title: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const collected = await collectDeviceFingerprint();
      if (!cancelled) {
        setSignals(collected.signals);
        setDeviceHash(collected.deviceHash);
        setScanning(false);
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
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  const handleVerify = async () => {
    if (!initData || !deviceHash || !userId || !signals) return;
    setSubmitting(true);
    setScanning(true);
    setResult(null);

    try {
      const apiBase = resolveApiBase();
      const numericUid = Math.trunc(Number(userId));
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
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const isVerifiedOk =
        res.ok &&
        Boolean(data.ok) &&
        (data.verified === true || data.device_verified === true);
      const statusCode: VerifyStatusCode =
        (data.status as VerifyStatusCode | undefined) ||
        (isVerifiedOk ? 'verified' : 'invalid_init_data');

      if (!res.ok || !data.ok || !isVerifiedOk) {
        const isWarn = statusCode === 'flagged_clone';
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
        });
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('error');
        return;
      }

      const isCluster = Boolean(
        !data.ownerExempt && (data.isCluster || statusCode === 'flagged_clone')
      );
      setResult({
        kind: isCluster ? 'warn' : 'ok',
        status: 'verified',
        title: isCluster ? 'Verified with Note' : 'Device Shield Cleared',
        message: String(
          data.message || "Welcome to Santa's Gift Tree! Unlocking your tree now..."
        ),
      });
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success');

      window.setTimeout(() => {
        onVerified(deviceHash);
      }, 900);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error';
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

  const isBlocked = result?.status === 'banned_device';
  const isDone = result?.kind === 'ok' || result?.kind === 'warn';

  return (
    <div className="w-full max-w-[440px] mx-auto xmas-glass border border-amber-200/15 rounded-3xl p-5 sm:p-6 relative z-10">
      <div className="flex items-center justify-between pb-3.5 mb-4 border-b border-emerald-200/12">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center text-amber-300 shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span className="font-display text-base font-semibold text-[#FAF7F2] truncate">
            {brandName}
          </span>
        </div>
        <span className="font-mono text-[11.5px] text-emerald-200/70 whitespace-nowrap shrink-0">
          UID {userId}
        </span>
      </div>

      {/* Radar Scanner */}
      <div className="flex flex-col items-center text-center pt-1 pb-4">
        <div className="relative w-[88px] h-[88px] flex items-center justify-center mb-3.5">
          {scanning && (
            <div className="lf-radar-ring absolute inset-0 rounded-full border border-amber-300/45" />
          )}
          <div
            className={`relative w-[72px] h-[72px] rounded-full overflow-hidden border flex items-center justify-center transition-colors duration-300 ${
              result?.kind === 'ok'
                ? 'border-emerald-400/70 bg-emerald-500/20'
                : result?.kind === 'warn'
                  ? 'border-amber-400/70 bg-amber-500/20'
                  : result?.kind === 'err'
                    ? 'border-rose-400/70 bg-rose-500/20'
                    : 'border-amber-300/35 bg-[#04110e]'
            }`}
          >
            {scanning && <div className="lf-radar-sweep absolute inset-0 rounded-full" />}
            <div className="relative z-10">
              {result?.kind === 'err' ? (
                <ShieldX className="w-7 h-7 text-rose-300" />
              ) : result?.kind === 'warn' ? (
                <ShieldAlert className="w-7 h-7 text-amber-300" />
              ) : (
                <ShieldCheck className="w-7 h-7 text-amber-200" />
              )}
            </div>
          </div>
        </div>
        <h1 className="font-display text-xl font-bold text-[#FAF7F2] mb-1.5 text-balance">
          {result
            ? result.title
            : reverifyRequired
              ? 'Refresh Device Shield'
              : submitting
                ? 'Checking Device Integrity'
                : scanning
                  ? 'Scanning Device Shield'
                  : 'One Device Check Away'}
        </h1>
        <p className="text-[13px] text-emerald-100/75 leading-relaxed max-w-[330px]">
          {result
            ? result.message
            : 'Device Shield keeps every Christmas gift fair — one real phone per account before you shake the tree.'}
        </p>
      </div>

      {/* 2-Step Gate Summary */}
      <div className="grid grid-cols-2 gap-2.5 pb-4 mb-4 border-b border-emerald-200/10 text-xs">
        <div className="space-y-0.5">
          <div className="text-emerald-200/60">Step 1 · Channels</div>
          <div className="font-semibold text-emerald-300">
            {channelVerified ? 'Joined & Verified' : 'Pending'}
          </div>
        </div>
        <div className="space-y-0.5 text-right">
          <div className="text-emerald-200/60">Step 2 · Device Shield</div>
          <div className="font-semibold text-amber-200">
            {isDone ? 'Verified' : reverifyRequired ? 'Refresh needed' : scanning ? 'Scanning' : 'Ready'}
          </div>
        </div>
      </div>

      {/* Clean Signal Summary */}
      <div className="divide-y divide-emerald-200/10 mb-4 text-xs">
        <div className="flex items-center justify-between py-2">
          <span className="text-emerald-200/65">Platform</span>
          <span className="font-mono text-[#FAF7F2] truncate max-w-[200px]">
            {signals?.platform || 'Scanning...'}
          </span>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-emerald-200/65">Display</span>
          <span className="font-mono text-[#FAF7F2]">
            {signals
              ? `${signals.screen.width}×${signals.screen.height} @${signals.screen.pixelRatio}x`
              : 'Scanning...'}
          </span>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-emerald-200/65">GPU Renderer</span>
          <span className="font-mono text-[#FAF7F2] truncate max-w-[200px]">
            {signals?.webglRenderer || 'Scanning...'}
          </span>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-emerald-200/65">Canvas &amp; Audio</span>
          <span className="font-mono text-[#FAF7F2]">
            {signals ? `${signals.canvasFingerprint.slice(0, 8)} · ${signals.audioFingerprint.slice(0, 6)}` : 'Computing...'}
          </span>
        </div>
      </div>

      {/* Copyable SHA-256 Hash */}
      <div className="bg-[#04100d]/75 border border-emerald-200/12 rounded-2xl p-3.5 mb-4">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11.5px] text-emerald-200/65">SHA-256 Device Hash</span>
          <button
            type="button"
            onClick={handleCopyHash}
            disabled={!deviceHash}
            className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg bg-emerald-900/50 border border-emerald-300/20 text-[11.5px] font-medium text-[#FAF7F2] hover:bg-emerald-800/60 transition-colors cursor-pointer disabled:opacity-45"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-300" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
        <div className="font-mono text-[11px] text-amber-100/90 break-all leading-relaxed select-all">
          {deviceHash || 'Generating hardware signature...'}
        </div>
      </div>

      {result && (
        <div
          className={`rounded-2xl p-3.5 mb-4 border text-xs leading-relaxed ${
            result.kind === 'ok'
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
              : result.kind === 'warn'
                ? 'bg-amber-500/15 border-amber-400/35 text-amber-100'
                : 'bg-rose-500/15 border-rose-400/35 text-rose-100'
          }`}
        >
          <div>{result.message}</div>
        </div>
      )}

      <button
        type="button"
        onClick={handleVerify}
        disabled={submitting || scanning || !deviceHash || isDone || isBlocked}
        className="w-full min-h-[48px] rounded-2xl bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-[#1d1202] font-semibold text-sm shadow-lg shadow-amber-950/50 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
      >
        {submitting
          ? 'Verifying Device...'
          : scanning
            ? 'Preparing Shield...'
            : isBlocked
              ? 'Device Blocked'
              : isDone
                ? 'Opening Gift Tree...'
                : result
                  ? 'Retry Verification'
                  : 'Verify Device & Enter Tree'}
      </button>
    </div>
  );
};
