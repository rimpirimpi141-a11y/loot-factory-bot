import React, { useRef, useState } from 'react';
import { Gift, Sparkles } from 'lucide-react';
import type { WinterThemeConfig } from '../utils/themes';
import { triggerHaptic } from '../utils/themes';
import { playGiftOpenChime, playShakeChime } from '../utils/holidayAudio';
import { WinterVfxCanvas } from './WinterVfxCanvas';

type GiftStage = 'idle' | 'shaking' | 'dropped' | 'opening' | 'opened';

interface GiftPalette {
  bodyLeft: string;
  bodyRight: string;
  lidTop: string;
  lidSide: string;
  ribbon: string;
  ribbonDark: string;
  glow: string;
}

const GIFT_PALETTES: GiftPalette[] = [
  {
    bodyLeft: '#d92638',
    bodyRight: '#9e1320',
    lidTop: '#ef4455',
    lidSide: '#b81726',
    ribbon: '#ffd24d',
    ribbonDark: '#c78a0a',
    glow: 'rgba(255, 206, 74, 0.56)',
  },
  {
    bodyLeft: '#0e855c',
    bodyRight: '#08573c',
    lidTop: '#16ad79',
    lidSide: '#0c6b4b',
    ribbon: '#ffe285',
    ribbonDark: '#c48a12',
    glow: 'rgba(52, 211, 153, 0.45)',
  },
  {
    bodyLeft: '#2b6cb0',
    bodyRight: '#1a4378',
    lidTop: '#4287d6',
    lidSide: '#1f4f8c',
    ribbon: '#f8fafc',
    ribbonDark: '#94a3b8',
    glow: 'rgba(96, 165, 250, 0.48)',
  },
  {
    bodyLeft: '#be123c',
    bodyRight: '#830d2a',
    lidTop: '#e11d48',
    lidSide: '#9f1239',
    ribbon: '#fde68a',
    ribbonDark: '#b47808',
    glow: 'rgba(244, 114, 182, 0.48)',
  },
];

const TWINKLE_SPOTS = [
  { left: '49.5%', top: '12%', size: 12, delay: 0.1 },
  { left: '45%', top: '28%', size: 7, delay: 0.6 },
  { left: '54%', top: '34%', size: 8, delay: 1.1 },
  { left: '40%', top: '44%', size: 9, delay: 0.3 },
  { left: '58%', top: '48%', size: 8, delay: 1.4 },
  { left: '34%', top: '57%', size: 9, delay: 0.8 },
  { left: '50%', top: '55%', size: 10, delay: 0.2 },
  { left: '64%', top: '59%', size: 8, delay: 1.6 },
  { left: '43%', top: '66%', size: 9, delay: 0.9 },
  { left: '56%', top: '69%', size: 8, delay: 0.5 },
];

interface ChristmasTreeSceneProps {
  theme: WinterThemeConfig;
  hapticsEnabled: boolean;
  shakesBalance: number;
  minReward: number;
  maxReward: number;
  disabled?: boolean;
  disabledReason?: string;
  onOpenGift: () => Promise<{ ok: boolean; reward?: number }>;
}

export const ChristmasTreeScene: React.FC<ChristmasTreeSceneProps> = ({
  theme,
  hapticsEnabled,
  shakesBalance,
  minReward,
  maxReward,
  disabled = false,
  disabledReason,
  onOpenGift,
}) => {
  const [stage, setStage] = useState<GiftStage>('idle');
  const [paletteIdx, setPaletteIdx] = useState<number>(theme.giftPaletteIndex);
  const [dropKey, setDropKey] = useState(0);
  const [reward, setReward] = useState<number | null>(null);
  const [burstNonce, setBurstNonce] = useState(0);
  const [burstKind, setBurstKind] = useState<'snow' | 'sparkle'>('snow');
  const [imgFailed, setImgFailed] = useState(false);

  const timerRef = useRef<number | null>(null);
  const openingRef = useRef(false);

  const palette = GIFT_PALETTES[paletteIdx % GIFT_PALETTES.length];

  const handleShake = () => {
    if (disabled || shakesBalance < 1) return;
    if (stage === 'shaking' || stage === 'dropped' || stage === 'opening') return;

    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    setReward(null);
    setStage('shaking');
    setBurstKind('snow');
    setBurstNonce((n) => n + 1);
    setPaletteIdx((prev) => {
      const next = Math.floor(Math.random() * GIFT_PALETTES.length);
      return next === prev ? (next + 1) % GIFT_PALETTES.length : next;
    });

    playShakeChime();
    triggerHaptic(hapticsEnabled, 'heavy');

    timerRef.current = window.setTimeout(() => {
      setDropKey((k) => k + 1);
      setStage('dropped');
    }, 520);
  };

  const handleOpenFallenGift = async () => {
    if (stage !== 'dropped' || openingRef.current) return;
    openingRef.current = true;
    setStage('opening');
    triggerHaptic(hapticsEnabled, 'tap');

    try {
      const outcome = await onOpenGift();
      if (outcome.ok && typeof outcome.reward === 'number') {
        setReward(outcome.reward);
        setStage('opened');
        setBurstKind('sparkle');
        setBurstNonce((n) => n + 1);
        playGiftOpenChime();
        triggerHaptic(hapticsEnabled, 'success');
      } else {
        setStage('idle');
      }
    } catch {
      setStage('idle');
    } finally {
      openingRef.current = false;
    }
  };

  const canShakeNow = !disabled && shakesBalance >= 1 && (stage === 'idle' || stage === 'opened');

  return (
    <div className="wt-card rounded-[28px] overflow-hidden relative">
      {/* Full-bleed Photorealistic Winter Hero Scene */}
      <div
        className="relative aspect-[3/4] max-h-[470px] w-full overflow-hidden select-none"
        style={{
          background:
            'linear-gradient(180deg, #cbe6ff 0%, #eaf5ff 56%, #f8fcff 100%)',
        }}
      >
        <div
          className={`absolute inset-0 ${stage === 'shaking' ? 'ssv-hero-shaking' : ''}`}
        >
          {!imgFailed ? (
            <img
              key={theme.id}
              src={theme.heroImage}
              alt={`${theme.label} snow-covered realistic Christmas tree with warm fairy lights and wrapped gifts`}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-center transition-opacity duration-300"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-gradient-to-b from-[#cbe6ff] via-[#ebf6ff] to-white">
              <Gift className="w-16 h-16 text-[#0f766e]/50" />
            </div>
          )}

          {/* Soft ambient fairy-light twinkle points over the tree */}
          <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
            {TWINKLE_SPOTS.map((spot, idx) => (
              <span
                key={idx}
                className="ssv-twinkle absolute rounded-full"
                style={{
                  left: spot.left,
                  top: spot.top,
                  width: `${spot.size}px`,
                  height: `${spot.size}px`,
                  background: `radial-gradient(circle, #fffef0 0%, ${theme.bokehColor} 52%, transparent 74%)`,
                  animationDelay: `${spot.delay}s`,
                  transform: 'translate(-50%, -50%)',
                }}
              />
            ))}
          </div>
        </div>

        {/* Scoped Canvas VFX Layer: multi-depth snowfall + shake snow puffs + gift sparkle burst */}
        <WinterVfxCanvas
          className="absolute inset-0 w-full h-full pointer-events-none z-10"
          flakeCount={42}
          sparkleColors={theme.sparkleColors}
          burstNonce={burstNonce}
          burstKind={burstKind}
        />

        {/* Subtle bright bottom scrim so floating text/controls maintain high contrast */}
        <div
          className="absolute inset-x-0 bottom-0 h-24 pointer-events-none z-10"
          style={{
            background:
              'linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.72) 72%, rgba(255,255,255,0.94) 100%)',
          }}
        />

        {/* Top clean unboxed metadata line over sky */}
        <div className="absolute top-3 inset-x-3.5 z-20 flex items-center justify-between text-[12px] font-semibold text-[#13354a] pointer-events-none">
          <span className="px-2.5 py-1 rounded-full bg-white/80 backdrop-blur-sm border border-white/90">
            {theme.label}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-white/80 backdrop-blur-sm border border-white/90 tabular-nums">
            Drop ₹{minReward}–₹{maxReward}
          </span>
        </div>

        {/* Interactive 3D Tumbling Gift Drop */}
        {(stage === 'dropped' || stage === 'opening' || stage === 'opened') && (
          <div className="ssv-perspective absolute inset-x-0 bottom-5 flex flex-col items-center justify-end z-20 pointer-events-none">
            {stage === 'dropped' && (
              <div className="ssv-tap-cue mb-2 px-3.5 py-1.5 rounded-full bg-[#0f292e] text-white text-[12px] font-bold shadow-lg flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#ffd24d]" />
                <span>Tap gift to open</span>
              </div>
            )}

            {stage === 'opened' && reward !== null && (
              <div className="ssv-reward-pop mb-2.5 px-4 py-2 rounded-2xl bg-white/95 border border-[#f0c04d] shadow-[0_14px_30px_-10px_rgba(180,115,6,0.45)] text-center">
                <div className="text-[11px] font-semibold text-[#9a6306]">
                  Gift Opened
                </div>
                <div className="font-display text-3xl font-extrabold text-[#0f292e] tabular-nums leading-tight">
                  +₹{reward.toFixed(2)}
                </div>
              </div>
            )}

            <button
              key={dropKey}
              type="button"
              onClick={handleOpenFallenGift}
              disabled={stage !== 'dropped'}
              aria-label="Open fallen Christmas gift box"
              className={`pointer-events-auto relative focus:outline-none transition-transform cursor-pointer disabled:cursor-default ${
                stage === 'dropped'
                  ? 'ssv-gift-tumble hover:scale-105 active:scale-95'
                  : stage === 'opening'
                    ? 'ssv-gift-wobble'
                    : ''
              }`}
            >
              <div
                className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-28 h-6 rounded-full blur-md"
                style={{ backgroundColor: palette.glow }}
              />
              <svg
                viewBox="0 0 120 112"
                className="w-[106px] h-[100px] drop-shadow-[0_16px_22px_rgba(18,52,77,0.34)]"
              >
                {stage === 'opened' && (
                  <ellipse cx="60" cy="48" rx="34" ry="16" fill="#ffe484" opacity="0.92" />
                )}
                <polygon points="18,46 60,62 60,104 18,86" fill={palette.bodyLeft} />
                <polygon points="60,62 102,46 102,86 60,104" fill={palette.bodyRight} />
                <polygon points="34,52 44,56 44,97 34,93" fill={palette.ribbon} />
                <polygon points="76,56 86,52 86,93 76,97" fill={palette.ribbonDark} />
                <g className={stage === 'opened' ? 'ssv-gift-lid-open' : ''}>
                  <polygon points="12,38 60,20 108,38 60,56" fill={palette.lidTop} />
                  <polygon points="12,38 60,56 60,66 12,48" fill={palette.lidSide} />
                  <polygon points="60,56 108,38 108,48 60,66" fill={palette.bodyRight} />
                  <polygon points="30,31 40,27 88,45 78,49" fill={palette.ribbon} />
                  <polygon points="80,27 90,31 42,49 32,45" fill={palette.ribbon} />
                  <path
                    d="M60,34 C44,12 24,22 46,36 Z"
                    fill={palette.ribbon}
                    stroke={palette.ribbonDark}
                    strokeWidth="1.2"
                  />
                  <path
                    d="M60,34 C76,12 96,22 74,36 Z"
                    fill={palette.ribbon}
                    stroke={palette.ribbonDark}
                    strokeWidth="1.2"
                  />
                  <circle
                    cx="60"
                    cy="34"
                    r="6"
                    fill={palette.ribbon}
                    stroke={palette.ribbonDark}
                    strokeWidth="1.2"
                  />
                </g>
              </svg>
            </button>
          </div>
        )}
      </div>

      {/* Tactile Action Bar */}
      <div className="px-4 pt-3 pb-4 bg-white/95 border-t border-[var(--wt-border)]">
        <div className="flex items-center justify-between gap-2 mb-3 text-[13px] text-[var(--wt-ink-muted)]">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-bold text-[var(--wt-ink)] tabular-nums">
              {shakesBalance} {shakesBalance === 1 ? 'shake' : 'shakes'} ready
            </span>
            <span aria-hidden="true">·</span>
            <span className="truncate">Guaranteed cash drop</span>
          </div>
          {stage === 'dropped' && (
            <span className="text-[12px] font-bold shrink-0" style={{ color: 'var(--wt-accent)' }}>
              Gift ready
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={stage === 'dropped' ? handleOpenFallenGift : handleShake}
          disabled={stage === 'dropped' ? false : !canShakeNow}
          style={{
            background:
              stage === 'dropped'
                ? 'linear-gradient(180deg, #f7c948 0%, #dd9c0d 100%)'
                : 'linear-gradient(180deg, var(--wt-accent) 0%, var(--wt-accent-dark) 100%)',
            color: stage === 'dropped' ? '#2c1902' : '#ffffff',
          }}
          className="w-full min-h-[50px] rounded-2xl font-bold text-[15px] tracking-tight flex items-center justify-center gap-2 transition-transform duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shadow-md whitespace-nowrap"
        >
          <Gift className="w-5 h-5 shrink-0" />
          <span>
            {stage === 'shaking'
              ? 'Shaking Tree...'
              : stage === 'dropped'
                ? 'Open Gift Box'
                : stage === 'opening'
                  ? 'Opening Gift...'
                  : disabled
                    ? disabledReason || 'Season Paused'
                    : shakesBalance < 1
                      ? 'Invite Friends for Shakes'
                      : stage === 'opened'
                        ? 'Shake Again'
                        : 'Shake Tree'}
          </span>
        </button>
      </div>
    </div>
  );
};
