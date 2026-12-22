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
import { playSuccessDing } from '../utils/holidayAudio';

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
      playSuccessDing();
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
          data.message || "Welcome to Santa's Snow Vault! Unlocking your tree now..."
        ),
      });
      playSuccessDing();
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
    <div className="w-full max-w-[440px] mx-auto snow-glass rounded-[28px] p-5 sm:p-6 relative z-10">
      <div className="flex items-center justify-between pb-3.5 mb-4 border-b border-[#cbe0f2]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#ffe7ea] border border-[#f8bdc4] flex items-center justify-center text-[#c81e32] shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span className="font-display text-base font-bold text-[#0f2e28] truncate">
            {brandName}
          </span>
        </div>
        <span className="font-mono text-[11.5px] text-[#45687f] whitespace-nowrap shrink-0 tabular-nums">
          UID {userId}
        </span>
      </div>

      {/* Sunlit Radar Scanner */}
      <div className="flex flex-col items-center text-center pt-1 pb-4">
        <div className="relative w-[88px] h-[88px] flex items-center justify-center mb-3.5">
          {scanning && (
            <div className="lf-radar-ring absolute inset-0 rounded-full border-2 border-[#c81e32]/35" />
          )}
          <div
            className={`relative w-[72px] h-[72px] rounded-full overflow-hidden border-2 flex items-center justify-center transition-colors duration-300 ${
              result?.kind === 'ok'
                ? 'border-[#0e855c] bg-[#e2f8ef]'
                : result?.kind === 'warn'
                  ? 'border-[#d9890b] bg-[#fff4d6]'
                  : result?.kind === 'err'
                    ? 'border-[#c81e32] bg-[#ffe7ea]'
                    : 'border-[#b9d7ee] bg-[#eef7ff]'
            }`}
          >
            {scanning && <div className="lf-radar-sweep absolute inset-0 rounded-full" />}
            <div className="relative z-10">
              {result?.kind === 'err' ? (
                <ShieldX className="w-7 h-7 text-[#c81e32]" />
              ) : result?.kind === 'warn' ? (
                <ShieldAlert className="w-7 h-7 text-[#b87a09]" />
              ) : result?.kind === 'ok' ? (
                <ShieldCheck className="w-7 h-7 text-[#0e6b4a]" />
              ) : (
                <ShieldCheck className="w-7 h-7 text-[#c81e32]" />
              )}
            </div>
          </div>
        </div>
        <h1 className="font-display text-xl font-bold text-[#0f2e28] mb-1.5 text-balance">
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
        <p className="text-[13px] text-[#3b5a55] leading-relaxed max-w-[330px]">
          {result
            ? result.message
            : 'Device Shield keeps every holiday drop fair — one real phone per account before you shake the snow tree.'}
        </p>
      </div>

      {/* 2-Step Gate Summary */}
      <div className="grid grid-cols-2 gap-2.5 pb-4 mb-4 border-b border-[#cbe0f2] text-xs">
        <div className="space-y-0.5">
          <div className="text-[#56768a]">Step 1 · Channels</div>
          <div className="font-bold text-[#0e6b4a]">
            {channelVerified ? 'Joined & Verified' : 'Pending'}
          </div>
        </div>
        <div className="space-y-0.5 text-right">
          <div className="text-[#56768a]">Step 2 · Device Shield</div>
          <div className="font-bold text-[#c81e32]">
            {isDone ? 'Verified' : reverifyRequired ? 'Refresh needed' : scanning ? 'Scanning' : 'Ready'}
          </div>
        </div>
      </div>

      {/* Clean Signal Summary */}
      <div className="divide-y divide-[#d9eaf8] mb-4 text-xs">
        <div className="flex items-center justify-between py-2">
          <span className="text-[#56768a]">Platform</span>
          <span className="font-mono text-[#0f2e28] truncate max-w-[200px]">
            {signals?.platform || 'Scanning...'}
          </span>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-[#56768a]">Display</span>
          <span className="font-mono text-[#0f2e28]">
            {signals
              ? `${signals.screen.width}×${signals.screen.height} @${signals.screen.pixelRatio}x`
              : 'Scanning...'}
          </span>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-[#56768a]">GPU Renderer</span>
          <span className="font-mono text-[#0f2e28] truncate max-w-[200px]">
            {signals?.webglRenderer || 'Scanning...'}
          </span>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-[#56768a]">Canvas &amp; Audio</span>
          <span className="font-mono text-[#0f2e28]">
            {signals ? `${signals.canvasFingerprint.slice(0, 8)} · ${signals.audioFingerprint.slice(0, 6)}` : 'Computing...'}
          </span>
        </div>
      </div>

      {/* Copyable SHA-256 Hash */}
      <div className="bg-[#eef6fd] border border-[#cbe0f2] rounded-2xl p-3.5 mb-4">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11.5px] font-medium text-[#45687f]">SHA-256 Device Hash</span>
          <button
            type="button"
            onClick={handleCopyHash}
            disabled={!deviceHash}
            className="inline-flex items-center gap-1.5 min-h-[32px] px-2.5 rounded-lg bg-white border border-[#c3dbf0] text-[11.5px] font-semibold text-[#0f2e28] hover:bg-[#f4faff] transition-colors cursor-pointer disabled:opacity-45"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-[#0e6b4a]" />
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
        <div className="font-mono text-[11px] text-[#1c445c] break-all leading-relaxed select-all">
          {deviceHash || 'Generating hardware signature...'}
        </div>
      </div>

      {result && (
        <div
          className={`rounded-2xl p-3.5 mb-4 border text-xs leading-relaxed ${
            result.kind === 'ok'
              ? 'bg-[#e6f9f0] border-[#8cdbb8] text-[#0b5239]'
              : result.kind === 'warn'
                ? 'bg-[#fff7dc] border-[#f2c968] text-[#754903]'
                : 'bg-[#ffe8eb] border-[#f5aeb6] text-[#8c1320]'
          }`}
        >
          <div>{result.message}</div>
        </div>
      )}

      <button
        type="button"
        onClick={handleVerify}
        disabled={submitting || scanning || !deviceHash || isDone || isBlocked}
        className="w-full min-h-[48px] rounded-2xl bg-gradient-to-b from-[#e02d3f] to-[#b81627] hover:from-[#eb3b4c] hover:to-[#c91c2e] text-white font-bold text-sm shadow-lg shadow-red-900/20 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
      >
        {submitting
          ? 'Verifying Device...'
          : scanning
            ? 'Preparing Shield...'
            : isBlocked
              ? 'Device Blocked'
              : isDone
                ? 'Opening Snow Vault...'
                : result
                  ? 'Retry Verification'
                  : 'Verify Device & Enter Vault'}
      </button>
    </div>
  );
};
