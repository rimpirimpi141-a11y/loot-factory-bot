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
    <div className="w-full max-w-[440px] mx-auto wt-card rounded-[28px] p-5 sm:p-6 relative z-10">
      <div className="flex items-center justify-between pb-3.5 mb-4 border-b border-[var(--wt-border)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--wt-accent-soft)', color: 'var(--wt-accent)' }}
          >
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span className="font-display text-base font-bold text-[var(--wt-ink)] truncate">
            {brandName}
          </span>
        </div>
        <span className="font-mono text-[11.5px] text-[var(--wt-ink-muted)] whitespace-nowrap shrink-0 tabular-nums">
          UID {userId}
        </span>
      </div>

      <div className="flex flex-col items-center text-center pt-1 pb-4">
        <div className="relative w-[88px] h-[88px] flex items-center justify-center mb-3.5">
          {scanning && (
            <div
              className="lf-radar-ring absolute inset-0 rounded-full border-2"
              style={{ borderColor: 'var(--wt-accent)' }}
            />
          )}
          <div
            className="relative w-[72px] h-[72px] rounded-full overflow-hidden border-2 flex items-center justify-center transition-colors duration-300"
            style={{
              borderColor:
                result?.kind === 'ok'
                  ? '#0f766e'
                  : result?.kind === 'warn'
                    ? '#b87306'
                    : result?.kind === 'err'
                      ? '#c21d2f'
                      : 'var(--wt-border)',
              backgroundColor:
                result?.kind === 'ok'
                  ? '#e6f7f5'
                  : result?.kind === 'warn'
                    ? '#fff5d6'
                    : result?.kind === 'err'
                      ? '#ffecef'
                      : 'var(--wt-surface-strong)',
            }}
          >
            {scanning && <div className="lf-radar-sweep absolute inset-0 rounded-full" />}
            <div className="relative z-10">
              {result?.kind === 'err' ? (
                <ShieldX className="w-7 h-7 text-[#c21d2f]" />
              ) : result?.kind === 'warn' ? (
                <ShieldAlert className="w-7 h-7 text-[#b87306]" />
              ) : result?.kind === 'ok' ? (
                <ShieldCheck className="w-7 h-7 text-[#0f766e]" />
              ) : (
                <ShieldCheck className="w-7 h-7" style={{ color: 'var(--wt-accent)' }} />
              )}
            </div>
          </div>
        </div>
        <h1 className="font-display text-xl font-bold text-[var(--wt-ink)] mb-1.5 text-balance">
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
        <p className="text-[13px] text-[var(--wt-ink-muted)] leading-relaxed max-w-[330px]">
          {result
            ? result.message
            : 'Device Shield keeps every holiday drop fair — one real device per account before shaking the tree.'}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5 pb-4 mb-4 border-b border-[var(--wt-border)] text-xs">
        <div className="space-y-0.5">
          <div className="text-[var(--wt-ink-muted)]">Step 1 · Channels</div>
          <div className="font-bold" style={{ color: 'var(--wt-secondary)' }}>
            {channelVerified ? 'Joined & Verified' : 'Pending'}
          </div>
        </div>
        <div className="space-y-0.5 text-right">
          <div className="text-[var(--wt-ink-muted)]">Step 2 · Device Shield</div>
          <div className="font-bold" style={{ color: 'var(--wt-accent)' }}>
            {isDone ? 'Verified' : reverifyRequired ? 'Refresh needed' : scanning ? 'Scanning' : 'Ready'}
          </div>
        </div>
      </div>

      <div className="divide-y divide-[var(--wt-border)] mb-4 text-xs">
        <div className="flex items-center justify-between py-2">
          <span className="text-[var(--wt-ink-muted)]">Platform</span>
          <span className="font-mono text-[var(--wt-ink)] truncate max-w-[200px]">
            {signals?.platform || 'Scanning...'}
          </span>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-[var(--wt-ink-muted)]">Display</span>
          <span className="font-mono text-[var(--wt-ink)]">
            {signals
              ? `${signals.screen.width}×${signals.screen.height} @${signals.screen.pixelRatio}x`
              : 'Scanning...'}
          </span>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-[var(--wt-ink-muted)]">GPU Renderer</span>
          <span className="font-mono text-[var(--wt-ink)] truncate max-w-[200px]">
            {signals?.webglRenderer || 'Scanning...'}
          </span>
        </div>
        <div className="flex items-center justify-between py-2">
          <span className="text-[var(--wt-ink-muted)]">Canvas &amp; Audio</span>
          <span className="font-mono text-[var(--wt-ink)]">
            {signals ? `${signals.canvasFingerprint.slice(0, 8)} · ${signals.audioFingerprint.slice(0, 6)}` : 'Computing...'}
          </span>
        </div>
      </div>

      <div className="rounded-2xl p-3.5 mb-4 border border-[var(--wt-border)] bg-white/80">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11.5px] font-medium text-[var(--wt-ink-muted)]">SHA-256 Device Hash</span>
          <button
            type="button"
            onClick={handleCopyHash}
            disabled={!deviceHash}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg bg-white border border-[var(--wt-border)] text-[11.5px] font-semibold text-[var(--wt-ink)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-45"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-[#0f766e]" />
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
        <div className="font-mono text-[11px] text-[var(--wt-ink)] break-all leading-relaxed select-all">
          {deviceHash || 'Generating hardware signature...'}
        </div>
      </div>

      {result && (
        <div
          className={`rounded-2xl p-3.5 mb-4 border text-xs leading-relaxed ${
            result.kind === 'ok'
              ? 'bg-[#e6f7f5] border-[#8cd5cb] text-[#094a43]'
              : result.kind === 'warn'
                ? 'bg-[#fff5d6] border-[#f0c768] text-[#704603]'
                : 'bg-[#ffecef] border-[#f2acb6] text-[#881320]'
          }`}
        >
          <div>{result.message}</div>
        </div>
      )}

      <button
        type="button"
        onClick={handleVerify}
        disabled={submitting || scanning || !deviceHash || isDone || isBlocked}
        style={{
          background: 'linear-gradient(180deg, var(--wt-accent) 0%, var(--wt-accent-dark) 100%)',
        }}
        className="w-full min-h-[48px] rounded-2xl text-white font-bold text-sm shadow-md transition-transform active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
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
