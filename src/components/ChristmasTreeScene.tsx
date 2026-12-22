import React, { useMemo, useRef, useState } from 'react';
import { Gift, Sparkles } from 'lucide-react';
import { playGiftOpenChime, playShakeChime } from '../utils/holidayAudio';

type GiftStage = 'idle' | 'shaking' | 'dropped' | 'opening' | 'opened';

interface GiftPalette {
  name: string;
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
    name: 'Crimson Velvet',
    bodyLeft: '#e0313d',
    bodyRight: '#a61420',
    lidTop: '#f24b57',
    lidSide: '#b81a28',
    ribbon: '#ffd24d',
    ribbonDark: '#c78a0a',
    glow: 'rgba(255, 206, 74, 0.55)',
  },
  {
    name: 'Emerald Foil',
    bodyLeft: '#118a62',
    bodyRight: '#09593e',
    lidTop: '#1cb07f',
    lidSide: '#0c6b4b',
    ribbon: '#ffe285',
    ribbonDark: '#c88d12',
    glow: 'rgba(52, 211, 153, 0.45)',
  },
  {
    name: 'Arctic Sapphire',
    bodyLeft: '#2b6cb0',
    bodyRight: '#1a4378',
    lidTop: '#4287d6',
    lidSide: '#1f4f8c',
    ribbon: '#f8fafc',
    ribbonDark: '#94a3b8',
    glow: 'rgba(96, 165, 250, 0.48)',
  },
  {
    name: 'Plum Ribbon',
    bodyLeft: '#a82d69',
    bodyRight: '#6d1642',
    lidTop: '#cc3f85',
    lidSide: '#821c50',
    ribbon: '#ffcf54',
    ribbonDark: '#b87d08',
    glow: 'rgba(244, 114, 182, 0.45)',
  },
];

interface ChristmasTreeSceneProps {
  shakesBalance: number;
  minReward: number;
  maxReward: number;
  disabled?: boolean;
  disabledReason?: string;
  onOpenGift: () => Promise<{ ok: boolean; reward?: number }>;
  onResetSignal?: number;
}

export const ChristmasTreeScene: React.FC<ChristmasTreeSceneProps> = ({
  shakesBalance,
  minReward,
  maxReward,
  disabled = false,
  disabledReason,
  onOpenGift,
}) => {
  const [stage, setStage] = useState<GiftStage>('idle');
  const [paletteIdx, setPaletteIdx] = useState(0);
  const [dropKey, setDropKey] = useState(0);
  const [reward, setReward] = useState<number | null>(null);
  const [shakeCountKey, setShakeCountKey] = useState(0);
  const timerRef = useRef<number | null>(null);
  const openingRef = useRef(false);

  const palette = GIFT_PALETTES[paletteIdx % GIFT_PALETTES.length];

  const confettiPieces = useMemo(
    () => [
      { tx: -76, ty: -88, color: '#e0313d', w: 9, h: 5, delay: 0 },
      { tx: -52, ty: -112, color: '#f5b31d', w: 7, h: 7, delay: 20 },
      { tx: -26, ty: -128, color: '#0e855c', w: 10, h: 5, delay: 30 },
      { tx: 0, ty: -136, color: '#2b6cb0', w: 7, h: 9, delay: 10 },
      { tx: 28, ty: -122, color: '#f5b31d', w: 9, h: 5, delay: 40 },
      { tx: 58, ty: -108, color: '#e0313d', w: 7, h: 7, delay: 20 },
      { tx: 82, ty: -82, color: '#0e855c', w: 9, h: 5, delay: 50 },
      { tx: -92, ty: -48, color: '#2b6cb0', w: 8, h: 5, delay: 45 },
      { tx: 90, ty: -44, color: '#ffcf54', w: 8, h: 6, delay: 35 },
      { tx: -40, ty: -72, color: '#ffffff', w: 7, h: 7, delay: 55 },
      { tx: 42, ty: -70, color: '#ffffff', w: 7, h: 7, delay: 25 },
      { tx: -66, ty: -24, color: '#e0313d', w: 6, h: 6, delay: 60 },
      { tx: 68, ty: -26, color: '#0e855c', w: 6, h: 6, delay: 60 },
      { tx: -12, ty: -92, color: '#ff6b7a', w: 8, h: 5, delay: 15 },
    ],
    [],
  );

  const snowPuffs = useMemo(
    () => [
      { left: '34%', top: '32%', x: -34, y: 74, s: 12 },
      { left: '62%', top: '30%', x: 38, y: 76, s: 13 },
      { left: '26%', top: '50%', x: -46, y: 66, s: 15 },
      { left: '72%', top: '48%', x: 44, y: 68, s: 14 },
      { left: '46%', top: '24%', x: -12, y: 82, s: 10 },
      { left: '52%', top: '42%', x: 20, y: 72, s: 12 },
      { left: '38%', top: '62%', x: -28, y: 54, s: 13 },
      { left: '64%', top: '60%', x: 26, y: 56, s: 13 },
    ],
    [],
  );

  const handleShake = () => {
    if (disabled || shakesBalance < 1) return;
    if (stage === 'shaking' || stage === 'dropped' || stage === 'opening') return;

    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    setReward(null);
    setStage('shaking');
    setShakeCountKey((k) => k + 1);
    setPaletteIdx((prev) => {
      const next = Math.floor(Math.random() * GIFT_PALETTES.length);
      return next === prev ? (next + 1) % GIFT_PALETTES.length : next;
    });

    playShakeChime();
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred('heavy');
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([40, 25, 60]);
    }

    timerRef.current = window.setTimeout(() => {
      setDropKey((k) => k + 1);
      setStage('dropped');
    }, 520);
  };

  const handleOpenFallenGift = async () => {
    if (stage !== 'dropped' || openingRef.current) return;
    openingRef.current = true;
    setStage('opening');

    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred('medium');
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([30]);
    }

    try {
      const outcome = await onOpenGift();
      if (outcome.ok && typeof outcome.reward === 'number') {
        setReward(outcome.reward);
        setStage('opened');
        playGiftOpenChime();
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success');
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
    <div className="snow-glass rounded-[30px] overflow-hidden relative">
      {/* Scenic sunlit alpine canvas */}
      <div className="snow-scene-bg relative pt-3 pb-4 px-3 overflow-hidden select-none">
        {/* Background winter hills + distant pines + Santa walking away (BACK VIEW ONLY) */}
        <svg
          viewBox="0 0 360 320"
          className="w-full h-[300px] sm:h-[330px] block overflow-visible"
          role="img"
          aria-label="Sunlit snowy Christmas tree scene with Santa walking away into the snowy hills"
        >
          <defs>
            {/* Sun & Sky */}
            <radialGradient id="ssv-sun" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fffef2" stopOpacity="0.98" />
              <stop offset="45%" stopColor="#ffefb0" stopOpacity="0.52" />
              <stop offset="100%" stopColor="#ffefb0" stopOpacity="0" />
            </radialGradient>

            {/* Distant hills */}
            <linearGradient id="ssv-hill-far" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#dceeff" />
              <stop offset="100%" stopColor="#c2dff7" />
            </linearGradient>
            <linearGradient id="ssv-hill-mid" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f1f8ff" />
              <stop offset="100%" stopColor="#d4e9fb" />
            </linearGradient>
            <linearGradient id="ssv-hill-front" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="68%" stopColor="#eef7ff" />
              <stop offset="100%" stopColor="#d9edff" />
            </linearGradient>

            {/* 3D evergreen foliage gradients */}
            <linearGradient id="ssv-pine-1" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#1fa673" />
              <stop offset="48%" stopColor="#0f734e" />
              <stop offset="100%" stopColor="#07442d" />
            </linearGradient>
            <linearGradient id="ssv-pine-2" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#1b9969" />
              <stop offset="52%" stopColor="#0c6645" />
              <stop offset="100%" stopColor="#053824" />
            </linearGradient>
            <linearGradient id="ssv-snow-cap" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#d6ecff" />
            </linearGradient>
            <linearGradient id="ssv-trunk" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#5e3a1f" />
              <stop offset="42%" stopColor="#8c5a32" />
              <stop offset="100%" stopColor="#422613" />
            </linearGradient>
            <linearGradient id="ssv-star" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#fff7bf" />
              <stop offset="48%" stopColor="#ffd24d" />
              <stop offset="100%" stopColor="#d9890b" />
            </linearGradient>
            <radialGradient id="ssv-orb-red" cx="34%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#ff8a93" />
              <stop offset="35%" stopColor="#dc2638" />
              <stop offset="100%" stopColor="#7a0d19" />
            </radialGradient>
            <radialGradient id="ssv-orb-gold" cx="34%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#fff6c2" />
              <stop offset="40%" stopColor="#f5b31d" />
              <stop offset="100%" stopColor="#8c5804" />
            </radialGradient>
            <radialGradient id="ssv-orb-blue" cx="34%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#a8d8ff" />
              <stop offset="40%" stopColor="#2563eb" />
              <stop offset="100%" stopColor="#172554" />
            </radialGradient>
            <radialGradient id="ssv-ground-shadow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#5e92bd" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#5e92bd" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="ssv-santa-sack" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#d4b07f" />
              <stop offset="100%" stopColor="#946e42" />
            </linearGradient>
          </defs>

          {/* Soft golden winter sun */}
          <circle cx="298" cy="56" r="56" fill="url(#ssv-sun)" />
          <circle cx="298" cy="56" r="18" fill="#fffdf0" opacity="0.92" />

          {/* Far mountain ridge */}
          <path
            d="M-10,206 Q58,136 132,188 T272,162 T372,196 L372,320 L-10,320 Z"
            fill="url(#ssv-hill-far)"
          />

          {/* Distant mini pines */}
          <g fill="#7fb0cb" opacity="0.58">
            <polygon points="32,184 42,158 52,184" />
            <polygon points="48,186 56,166 64,186" />
            <polygon points="310,180 321,152 332,180" />
            <polygon points="328,182 337,160 346,182" />
          </g>

          {/* Mid snowy ridge where Santa walks away */}
          <path
            d="M-10,226 Q98,176 205,214 T372,196 L372,320 L-10,320 Z"
            fill="url(#ssv-hill-mid)"
          />

          {/* Footprints trailing behind Santa along the ridge */}
          <g fill="#9ec5e3" opacity="0.55">
            <ellipse cx="222" cy="212" rx="3" ry="1.4" />
            <ellipse cx="232" cy="209" rx="2.7" ry="1.3" />
            <ellipse cx="244" cy="206" rx="2.4" ry="1.2" />
            <ellipse cx="256" cy="202" rx="2.1" ry="1" />
          </g>

          {/* BACKGROUND SANTA — STRICTLY BACK VIEW, WALKING AWAY INTO THE HILLS */}
          <g transform="translate(244, 152)" className="ssv-santa-path">
            <g className="ssv-santa-body">
              {/* Ground shadow under boots */}
              <ellipse cx="20" cy="59" rx="14" ry="4" fill="#77a7cc" opacity="0.38" />

              {/* Left & right boots (back view, dark heels) */}
              <path d="M11,48 L11,57 Q11,59 15,59 L18,59 L18,48 Z" fill="#231f20" />
              <path d="M22,48 L22,56 Q22,58 26,58 L29,58 L29,48 Z" fill="#181516" />

              {/* Red trouser legs from behind */}
              <rect x="10" y="38" width="9" height="12" rx="3" fill="#b81a28" />
              <rect x="21" y="38" width="9" height="11" rx="3" fill="#9c1420" />

              {/* White fur hem along bottom of coat */}
              <path
                d="M5,39 Q20,44 35,39 L34,44 Q20,48 6,44 Z"
                fill="#f8fbff"
                stroke="#d6e6f5"
                strokeWidth="0.6"
              />

              {/* Red wool coat back (broad shoulders, zero face!) */}
              <path
                d="M7,20 Q20,15 33,20 L35,40 Q20,44 5,40 Z"
                fill="#d62435"
              />
              {/* Coat shading & back seam */}
              <path d="M20,18 L20,41" stroke="#9e1421" strokeWidth="1" opacity="0.55" />
              <path
                d="M6,30 Q20,33 34,30"
                fill="none"
                stroke="#1f2937"
                strokeWidth="3.6"
                strokeLinecap="round"
              />
              {/* Left arm holding coat side (gloved mitten) */}
              <path d="M8,21 Q2,28 5,36" stroke="#c81e30" strokeWidth="6" strokeLinecap="round" fill="none" />
              <circle cx="5" cy="37" r="3" fill="#1f2937" />

              {/* Plump canvas gift sack slung over his back/right shoulder */}
              <ellipse
                cx="30"
                cy="24"
                rx="13"
                ry="14"
                transform="rotate(-14 30 24)"
                fill="url(#ssv-santa-sack)"
                stroke="#7d5c34"
                strokeWidth="0.8"
              />
              {/* Tied top of gift sack + crimson cord */}
              <path d="M25,11 Q28,6 32,10" stroke="#7d5c34" strokeWidth="1.2" fill="#c79e69" />
              <line x1="25" y1="12" x2="31" y2="11" stroke="#c81e30" strokeWidth="1.6" strokeLinecap="round" />
              {/* Tiny peek of a wrapped box rim inside sack opening */}
              <rect x="26" y="7" width="4" height="4" transform="rotate(-18 28 9)" fill="#1cb07f" />

              {/* Right shoulder arm holding sack strap */}
              <path d="M31,20 Q34,15 30,12" stroke="#b81a28" strokeWidth="5" strokeLinecap="round" fill="none" />

              {/* White fluffy hair at nape (back of head ONLY) */}
              <ellipse cx="20" cy="14" rx="7.5" ry="5" fill="#f1f5f9" />
              {/* Santa hat back view with white fur trim & hanging pom-pom */}
              <path
                d="M11,13 Q20,16 29,13 L29,9 Q20,12 11,9 Z"
                fill="#ffffff"
                stroke="#d6e6f5"
                strokeWidth="0.6"
              />
              <path d="M12,10 Q18,-2 28,2 Q25,8 29,10 Z" fill="#d92638" />
              <circle cx="29" cy="4" r="3.2" fill="#ffffff" stroke="#dce9f5" strokeWidth="0.6" />
            </g>
          </g>

          {/* Front bright snowy mound */}
          <path
            d="M-10,262 Q92,232 184,254 T372,248 L372,320 L-10,320 Z"
            fill="url(#ssv-hill-front)"
          />

          {/* Tree soft ambient shadow */}
          <ellipse cx="160" cy="274" rx="88" ry="18" fill="url(#ssv-ground-shadow)" />

          {/* GRAND 3D-SHADED CHRISTMAS TREE */}
          <g className={stage === 'shaking' ? 'ssv-tree-shaking' : ''}>
            {/* Trunk */}
            <rect x="145" y="236" width="30" height="40" rx="5" fill="url(#ssv-trunk)" />

            {/* Tier 4 (Bottom wide boughs) */}
            <path
              d="M160,152 L60,248 Q110,266 160,256 Q210,266 260,248 Z"
              fill="url(#ssv-pine-2)"
            />
            {/* Tier 4 Snow Caps */}
            <path
              d="M68,242 Q90,235 110,246 Q135,237 160,246 Q188,236 212,246 Q234,234 252,242 Q212,256 160,248 Q106,256 68,242 Z"
              fill="url(#ssv-snow-cap)"
              opacity="0.92"
            />

            {/* Tier 3 */}
            <path
              d="M160,114 L76,204 Q118,220 160,212 Q202,220 244,204 Z"
              fill="url(#ssv-pine-1)"
            />
            <path
              d="M84,199 Q106,192 126,202 Q144,194 160,203 Q180,194 198,202 Q218,192 236,199 Q200,211 160,205 Q118,211 84,199 Z"
              fill="url(#ssv-snow-cap)"
              opacity="0.9"
            />

            {/* Tier 2 */}
            <path
              d="M160,78 L98,158 Q130,172 160,166 Q190,172 222,158 Z"
              fill="url(#ssv-pine-2)"
            />
            <path
              d="M106,153 Q126,147 142,156 Q160,148 178,156 Q196,147 214,153 Q188,163 160,158 Q132,163 106,153 Z"
              fill="url(#ssv-snow-cap)"
              opacity="0.92"
            />

            {/* Tier 1 (Top crown) */}
            <path
              d="M160,46 L120,114 Q140,124 160,120 Q180,124 200,114 Z"
              fill="url(#ssv-pine-1)"
            />
            <path
              d="M126,110 Q142,104 160,112 Q178,104 194,110 Q178,118 160,114 Q142,118 126,110 Z"
              fill="url(#ssv-snow-cap)"
              opacity="0.95"
            />

            {/* Draped silky satin garlands */}
            <path
              d="M124,104 Q160,124 196,102"
              fill="none"
              stroke="#ffd24d"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <path
              d="M102,148 Q160,178 218,144"
              fill="none"
              stroke="#e63946"
              strokeWidth="3.6"
              strokeLinecap="round"
            />
            <path
              d="M84,192 Q160,228 236,188"
              fill="none"
              stroke="#ffd24d"
              strokeWidth="4"
              strokeLinecap="round"
            />

            {/* 3D glossy baubles */}
            <circle cx="144" cy="96" r="6" fill="url(#ssv-orb-red)" />
            <circle cx="176" cy="94" r="5.5" fill="url(#ssv-orb-gold)" />
            <circle cx="128" cy="142" r="7" fill="url(#ssv-orb-gold)" />
            <circle cx="164" cy="146" r="7.5" fill="url(#ssv-orb-red)" />
            <circle cx="198" cy="136" r="6.5" fill="url(#ssv-orb-blue)" />
            <circle cx="110" cy="192" r="8" fill="url(#ssv-orb-blue)" />
            <circle cx="146" cy="188" r="8" fill="url(#ssv-orb-gold)" />
            <circle cx="188" cy="186" r="8.2" fill="url(#ssv-orb-red)" />
            <circle cx="218" cy="182" r="7" fill="url(#ssv-orb-gold)" />
            <circle cx="94" cy="232" r="8.5" fill="url(#ssv-orb-red)" />
            <circle cx="136" cy="236" r="8.5" fill="url(#ssv-orb-blue)" />
            <circle cx="182" cy="234" r="8.5" fill="url(#ssv-orb-gold)" />
            <circle cx="226" cy="228" r="8" fill="url(#ssv-orb-red)" />

            {/* Twinkling warm fairy bulbs */}
            {[
              { x: 158, y: 78, d: 0 },
              { x: 136, y: 120, d: 0.4 },
              { x: 184, y: 118, d: 0.8 },
              { x: 116, y: 168, d: 0.2 },
              { x: 162, y: 164, d: 1.1 },
              { x: 204, y: 162, d: 0.6 },
              { x: 96, y: 214, d: 0.9 },
              { x: 132, y: 210, d: 0.3 },
              { x: 170, y: 214, d: 1.3 },
              { x: 212, y: 208, d: 0.5 },
              { x: 238, y: 214, d: 1.0 },
            ].map((bulb, i) => (
              <circle
                key={i}
                cx={bulb.x}
                cy={bulb.y}
                r="3.2"
                fill={i % 2 === 0 ? '#fff7bd' : '#ffeedb'}
                className="ssv-light-bulb"
                style={{ animationDelay: `${bulb.d}s` }}
              />
            ))}

            {/* Glowing Golden Star Topper */}
            <g className="ssv-star-pulse">
              <polygon
                points="160,18 166,32 181,33 169,43 173,58 160,49 147,58 151,43 139,33 154,32"
                fill="url(#ssv-star)"
                stroke="#fffbe0"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            </g>
          </g>

          {/* Small decorative wrapped boxes nestled under the tree */}
          <g>
            <rect x="88" y="254" width="32" height="24" rx="3" fill="#c81e32" />
            <rect x="101" y="254" width="6" height="24" fill="#ffd24d" />
            <rect x="88" y="264" width="32" height="4" fill="#ffd24d" />
            <rect x="200" y="256" width="34" height="22" rx="3" fill="#0e7c55" />
            <rect x="214" y="256" width="6" height="22" fill="#ffe285" />
            <rect x="200" y="265" width="34" height="4" fill="#ffe285" />
          </g>
        </svg>

        {/* Snow puffs bursting off boughs during shake */}
        {stage === 'shaking' && (
          <div key={shakeCountKey} className="absolute inset-0 pointer-events-none">
            {snowPuffs.map((p, idx) => (
              <span
                key={idx}
                className="ssv-snow-puff"
                style={
                  {
                    left: p.left,
                    top: p.top,
                    width: `${p.s}px`,
                    height: `${p.s}px`,
                    '--puff-x': `${p.x}px`,
                    '--puff-y': `${p.y}px`,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
        )}

        {/* Fallen 3D Tumbling Gift Box — Tap to Open! */}
        {(stage === 'dropped' || stage === 'opening' || stage === 'opened') && (
          <div className="ssv-perspective absolute inset-x-0 bottom-5 flex flex-col items-center justify-end z-20 pointer-events-none">
            {/* Confetti explosion on gift reveal */}
            {stage === 'opened' && (
              <div className="absolute inset-0 pointer-events-none">
                {confettiPieces.map((c, idx) => (
                  <span
                    key={idx}
                    className="ssv-confetti"
                    style={
                      {
                        width: `${c.w}px`,
                        height: `${c.h}px`,
                        backgroundColor: c.color,
                        animationDelay: `${c.delay}ms`,
                        '--tx': `${c.tx}px`,
                        '--ty': `${c.ty}px`,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </div>
            )}

            {/* Animated "Tap to Open" Cue */}
            {stage === 'dropped' && (
              <div className="ssv-tap-cue mb-2 px-3.5 py-1.5 rounded-full bg-[#0f2e28] text-white text-[12px] font-bold shadow-lg flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#ffd24d]" />
                <span>Tap gift to open!</span>
              </div>
            )}

            {/* Floating Reward Reveal */}
            {stage === 'opened' && reward !== null && (
              <div className="ssv-reward-pop mb-2.5 px-4 py-2 rounded-2xl bg-gradient-to-b from-[#fffdf0] to-[#ffe699] border border-[#f0b429] shadow-[0_14px_30px_-10px_rgba(184,122,9,0.5)] text-center">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#9c6306]">
                  Gift Opened
                </div>
                <div className="font-display text-3xl font-extrabold text-[#0f2e28] tabular-nums leading-tight">
                  +₹{reward.toFixed(2)}
                </div>
              </div>
            )}

            {/* Interactive 3D Gift Box */}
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
              {/* Soft ground glow beneath box */}
              <div
                className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-28 h-6 rounded-full blur-md"
                style={{ backgroundColor: palette.glow }}
              />
              <svg viewBox="0 0 120 112" className="w-[104px] h-[98px] drop-shadow-[0_14px_20px_rgba(18,52,77,0.34)]">
                {/* Inner golden light when opened */}
                {stage === 'opened' && (
                  <ellipse cx="60" cy="48" rx="34" ry="16" fill="#ffe484" opacity="0.9" />
                )}

                {/* Gift box base (3D left & right faces) */}
                <polygon points="18,46 60,62 60,104 18,86" fill={palette.bodyLeft} />
                <polygon points="60,62 102,46 102,86 60,104" fill={palette.bodyRight} />

                {/* Vertical golden ribbon on left & right faces */}
                <polygon points="34,52 44,56 44,97 34,93" fill={palette.ribbon} />
                <polygon points="76,56 86,52 86,93 76,97" fill={palette.ribbonDark} />

                {/* Flipping 3D Lid */}
                <g className={stage === 'opened' ? 'ssv-gift-lid-open' : ''}>
                  <polygon points="12,38 60,20 108,38 60,56" fill={palette.lidTop} />
                  <polygon points="12,38 60,56 60,66 12,48" fill={palette.lidSide} />
                  <polygon points="60,56 108,38 108,48 60,66" fill={palette.bodyRight} />
                  {/* Top ribbon cross */}
                  <polygon points="30,31 40,27 88,45 78,49" fill={palette.ribbon} />
                  <polygon points="80,27 90,31 42,49 32,45" fill={palette.ribbon} />
                  {/* 3D Bow loops */}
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
                  <circle cx="60" cy="34" r="6" fill={palette.ribbon} stroke={palette.ribbonDark} strokeWidth="1.2" />
                </g>
              </svg>
            </button>
          </div>
        )}
      </div>

      {/* Bottom Action Console */}
      <div className="px-4 sm:px-5 pt-3.5 pb-4 bg-white/85 border-t border-white">
        <div className="flex items-center justify-between gap-3 mb-3 text-[13px]">
          <div className="flex items-center gap-1.5 text-[#3b5a55]">
            <span>Drop range</span>
            <span className="font-bold text-[#0f2e28] tabular-nums">
              ₹{minReward}–₹{maxReward}
            </span>
            <span className="text-[#94b2c9]">·</span>
            <span className="font-semibold text-[#0e6b4a] tabular-nums">
              {shakesBalance} {shakesBalance === 1 ? 'shake' : 'shakes'} left
            </span>
          </div>
          {stage === 'dropped' && (
            <span className="text-[12px] font-bold text-[#c81e32]">Gift ready!</span>
          )}
        </div>

        <button
          type="button"
          onClick={stage === 'dropped' ? handleOpenFallenGift : handleShake}
          disabled={stage === 'dropped' ? false : !canShakeNow}
          className={`w-full min-h-[52px] rounded-2xl font-bold text-[15px] tracking-tight flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-lg ${
            stage === 'dropped'
              ? 'bg-gradient-to-b from-[#f7c948] to-[#e09f10] hover:from-[#ffd459] hover:to-[#e6a614] text-[#2b1a02] shadow-amber-900/20'
              : 'bg-gradient-to-b from-[#e02d3f] to-[#b81627] hover:from-[#eb3b4c] hover:to-[#c91c2e] text-white shadow-red-900/25'
          }`}
        >
          <Gift className="w-5 h-5" />
          <span>
            {stage === 'shaking'
              ? 'Shaking Snow Tree...'
              : stage === 'dropped'
                ? 'Open Fallen Gift Box'
                : stage === 'opening'
                  ? 'Flipping Lid Open...'
                  : disabled
                    ? disabledReason || 'Season Paused'
                    : shakesBalance < 1
                      ? 'Invite Friends for More Shakes'
                      : stage === 'opened'
                        ? 'Shake Tree Again'
                        : 'Shake Snow Tree'}
          </span>
        </button>
      </div>
    </div>
  );
};
