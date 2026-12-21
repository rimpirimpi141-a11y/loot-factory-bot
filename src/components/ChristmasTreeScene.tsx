import React from 'react';
import { Gift } from 'lucide-react';

export type TreeStage = 'idle' | 'shaking' | 'dropped' | 'opened';

interface ChristmasTreeSceneProps {
  stage: TreeStage;
  droppedReward: number | null;
  minReward: number;
  maxReward: number;
  shakesAvailable: number;
  isBusy: boolean;
  onShake: () => void;
  onOpenGift: () => void;
  onResetStage: () => void;
}

const CONFETTI_BURST = [
  { x: -64, y: -72, r: 220, c: '#FCD34D' },
  { x: -42, y: -96, r: -180, c: '#EF4444' },
  { x: -16, y: -112, r: 300, c: '#34D399' },
  { x: 18, y: -108, r: -240, c: '#FDE68A' },
  { x: 46, y: -92, r: 260, c: '#DC2626' },
  { x: 68, y: -66, r: -200, c: '#FAF7F2' },
  { x: -54, y: -42, r: 160, c: '#10B981' },
  { x: 56, y: -44, r: -170, c: '#F59E0B' },
  { x: -24, y: -78, r: 210, c: '#FAF7F2' },
  { x: 26, y: -76, r: -195, c: '#F59E0B' },
];

const SNOW_BURST = [
  { x: -72, y: 82 },
  { x: -44, y: 112 },
  { x: -18, y: 95 },
  { x: 12, y: 118 },
  { x: 42, y: 90 },
  { x: 74, y: 105 },
  { x: -58, y: 58 },
  { x: 58, y: 64 },
];

export const ChristmasTreeScene: React.FC<ChristmasTreeSceneProps> = ({
  stage,
  droppedReward,
  minReward,
  maxReward,
  shakesAvailable,
  isBusy,
  onShake,
  onOpenGift,
  onResetStage,
}) => {
  const isShaking = stage === 'shaking';
  const showDropped = stage === 'dropped' || stage === 'opened';

  return (
    <div className="relative flex flex-col items-center w-full select-none">
      {/* Subtle Ambient Warm Tree Glow */}
      <div
        className="absolute top-8 w-64 h-64 rounded-full pointer-events-none blur-3xl opacity-35"
        style={{
          background:
            'radial-gradient(circle, rgba(252,211,77,0.45) 0%, rgba(16,185,129,0.22) 50%, transparent 75%)',
        }}
        aria-hidden="true"
      />

      {/* Interactive SVG Christmas Tree */}
      <div className="relative w-full max-w-[300px] aspect-[300/330] flex items-center justify-center">
        {/* Snow burst when shaking */}
        {isShaking && (
          <div
            className="absolute top-[36%] left-1/2 -translate-x-1/2 pointer-events-none z-20"
            aria-hidden="true"
          >
            {SNOW_BURST.map((p, idx) => (
              <span
                key={idx}
                className="snow-burst-dot block absolute w-2.5 h-2.5 rounded-full bg-[#FAF7F2]"
                style={
                  {
                    '--bx': `${p.x}px`,
                    '--by': `${p.y}px`,
                    animationDelay: `${idx * 45}ms`,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
        )}

        <svg
          viewBox="0 0 300 330"
          className={`w-full h-full relative z-10 overflow-visible ${isShaking ? 'tree-shake-active' : ''}`}
          role="img"
          aria-label="Decorated Christmas Tree with fairy lights and hanging gift boxes"
        >
          <defs>
            <linearGradient id="pineTop" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#1f7a53" />
              <stop offset="100%" stopColor="#0f4730" />
            </linearGradient>
            <linearGradient id="pineMid" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#1a6948" />
              <stop offset="100%" stopColor="#0b3a26" />
            </linearGradient>
            <linearGradient id="pineDeep" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#14583c" />
              <stop offset="100%" stopColor="#072b1c" />
            </linearGradient>
            <linearGradient id="trunkGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#4a2c18" />
              <stop offset="50%" stopColor="#6b4024" />
              <stop offset="100%" stopColor="#3c2212" />
            </linearGradient>
            <linearGradient id="starGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FEF3C7" />
              <stop offset="50%" stopColor="#FBBF24" />
              <stop offset="100%" stopColor="#D97706" />
            </linearGradient>
            <radialGradient id="starHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(253,224,71,0.72)" />
              <stop offset="55%" stopColor="rgba(245,158,11,0.2)" />
              <stop offset="100%" stopColor="rgba(245,158,11,0)" />
            </radialGradient>
            <linearGradient id="snowGrad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#F8FAFC" />
              <stop offset="100%" stopColor="#CBE0DB" />
            </linearGradient>
          </defs>

          {/* Soft Snowdrift Ground */}
          <ellipse cx="150" cy="306" rx="126" ry="20" fill="url(#snowGrad)" opacity="0.92" />
          <ellipse cx="150" cy="312" rx="95" ry="12" fill="rgba(15, 42, 34, 0.25)" />

          {/* Tree Trunk */}
          <rect x="132" y="256" width="36" height="48" rx="6" fill="url(#trunkGrad)" />

          {/* Tier 4 (Bottom Pine Layer) */}
          <path
            d="M150 156 L42 266 Q80 282 150 278 Q220 282 258 266 Z"
            fill="url(#pineDeep)"
          />
          <path
            d="M42 266 Q72 256 96 266 Q124 258 150 268 Q176 258 204 266 Q228 256 258 266 Q220 282 150 278 Q80 282 42 266 Z"
            fill="#062216"
            opacity="0.45"
          />
          {/* Subtle Snow Cap on Tier 4 */}
          <path
            d="M44 264 Q56 255 68 258 Q62 246 76 242 M256 264 Q244 255 232 258 Q238 246 224 242"
            stroke="#F1F5F9"
            strokeWidth="5"
            strokeLinecap="round"
            fill="none"
            opacity="0.88"
          />

          {/* Tier 3 */}
          <path
            d="M150 112 L58 216 Q96 232 150 228 Q204 232 242 216 Z"
            fill="url(#pineMid)"
          />
          <path
            d="M60 214 Q76 204 92 208 M240 214 Q224 204 208 208"
            stroke="#F1F5F9"
            strokeWidth="4.5"
            strokeLinecap="round"
            fill="none"
            opacity="0.82"
          />

          {/* Tier 2 */}
          <path
            d="M150 72 L78 164 Q112 178 150 175 Q188 178 222 164 Z"
            fill="url(#pineMid)"
          />
          <path
            d="M80 162 Q96 154 110 158 M220 162 Q204 154 190 158"
            stroke="#F1F5F9"
            strokeWidth="4"
            strokeLinecap="round"
            fill="none"
            opacity="0.8"
          />

          {/* Tier 1 (Top Crown) */}
          <path
            d="M150 38 L100 112 Q125 124 150 122 Q175 124 200 112 Z"
            fill="url(#pineTop)"
          />

          {/* Golden Draped Garlands */}
          <path
            d="M114 96 Q150 120 186 96"
            stroke="#FBBF24"
            strokeWidth="2.4"
            fill="none"
            opacity="0.88"
          />
          <path
            d="M90 148 Q150 184 210 144"
            stroke="#FBBF24"
            strokeWidth="2.6"
            fill="none"
            opacity="0.88"
          />
          <path
            d="M72 202 Q150 246 228 196"
            stroke="#FBBF24"
            strokeWidth="2.8"
            fill="none"
            opacity="0.88"
          />
          <path
            d="M58 250 Q150 292 242 244"
            stroke="#FBBF24"
            strokeWidth="2.8"
            fill="none"
            opacity="0.85"
          />

          {/* Twinkling Fairy Lights */}
          {[
            { x: 122, y: 102, c: '#FDE047', cls: 'light-twinkle-a' },
            { x: 146, y: 109, c: '#F87171', cls: 'light-twinkle-b' },
            { x: 172, y: 104, c: '#FAF7F2', cls: 'light-twinkle-c' },
            { x: 104, y: 158, c: '#34D399', cls: 'light-twinkle-b' },
            { x: 132, y: 168, c: '#FDE047', cls: 'light-twinkle-a' },
            { x: 162, y: 166, c: '#F87171', cls: 'light-twinkle-c' },
            { x: 194, y: 154, c: '#FDE047', cls: 'light-twinkle-b' },
            { x: 88, y: 214, c: '#F87171', cls: 'light-twinkle-c' },
            { x: 120, y: 224, c: '#FAF7F2', cls: 'light-twinkle-a' },
            { x: 154, y: 226, c: '#FDE047', cls: 'light-twinkle-b' },
            { x: 186, y: 219, c: '#34D399', cls: 'light-twinkle-c' },
            { x: 216, y: 206, c: '#F87171', cls: 'light-twinkle-a' },
            { x: 74, y: 256, c: '#FDE047', cls: 'light-twinkle-b' },
            { x: 112, y: 266, c: '#F87171', cls: 'light-twinkle-a' },
            { x: 150, y: 270, c: '#FAF7F2', cls: 'light-twinkle-c' },
            { x: 190, y: 264, c: '#FDE047', cls: 'light-twinkle-b' },
            { x: 226, y: 252, c: '#F87171', cls: 'light-twinkle-c' },
          ].map((l, i) => (
            <g key={i} className={l.cls}>
              <circle cx={l.x} cy={l.y} r="6.5" fill={l.c} opacity="0.24" />
              <circle cx={l.x} cy={l.y} r="3.4" fill={l.c} />
            </g>
          ))}

          {/* Glossy Christmas Baubles */}
          <circle cx="152" cy="82" r="5.5" fill="#DC2626" />
          <circle cx="150" cy="80" r="1.5" fill="#FEE2E2" />
          <circle cx="122" cy="134" r="6" fill="#F59E0B" />
          <circle cx="120" cy="132" r="1.5" fill="#FEF3C7" />
          <circle cx="182" cy="134" r="6" fill="#DC2626" />
          <circle cx="180" cy="132" r="1.5" fill="#FEE2E2" />
          <circle cx="102" cy="188" r="7" fill="#DC2626" />
          <circle cx="100" cy="186" r="2" fill="#FEE2E2" />
          <circle cx="198" cy="186" r="7" fill="#F59E0B" />
          <circle cx="196" cy="184" r="2" fill="#FEF3C7" />

          {/* Hanging Small Gift Box #1 (Left Branch) */}
          <g transform="translate(106, 174) rotate(-8)">
            <line x1="9" y1="-8" x2="9" y2="0" stroke="#FCD34D" strokeWidth="1.5" />
            <rect width="18" height="16" rx="2" fill="#DC2626" stroke="#7f1d1d" strokeWidth="0.6" />
            <rect x="7.5" y="0" width="3" height="16" fill="#FCD34D" />
            <rect x="0" y="6.5" width="18" height="3" fill="#FCD34D" />
          </g>

          {/* Hanging Big Gift Box #2 (Center Right) */}
          <g transform="translate(154, 198) rotate(7)">
            <line x1="12" y1="-10" x2="12" y2="0" stroke="#FCD34D" strokeWidth="1.6" />
            <rect width="24" height="22" rx="3" fill="#F59E0B" stroke="#92400e" strokeWidth="0.6" />
            <rect x="10.2" y="0" width="3.6" height="22" fill="#DC2626" />
            <rect x="0" y="9.2" width="24" height="3.6" fill="#DC2626" />
            <path d="M12 0 Q6 -7 3 -1 Q7 2 12 0 Q17 -7 21 -1 Q17 2 12 0 Z" fill="#DC2626" />
          </g>

          {/* Hanging Small Gift Box #3 (Lower Left) */}
          <g transform="translate(88, 228) rotate(-5)">
            <line x1="9.5" y1="-7" x2="9.5" y2="0" stroke="#FCD34D" strokeWidth="1.5" />
            <rect width="19" height="18" rx="2.5" fill="#10B981" stroke="#065f46" strokeWidth="0.6" />
            <rect x="8" y="0" width="3" height="18" fill="#FAF7F2" />
            <rect x="0" y="7.5" width="19" height="3" fill="#FAF7F2" />
          </g>

          {/* Big Wrapped Gifts Resting Under Tree */}
          <g transform="translate(76, 274)">
            <rect width="34" height="28" rx="4" fill="#B91C1C" />
            <rect x="-2" y="-5" width="38" height="8" rx="2.5" fill="#DC2626" />
            <rect x="14.5" y="-5" width="5" height="33" fill="#FCD34D" />
            <rect x="0" y="10" width="34" height="4.5" fill="#FCD34D" />
          </g>
          <g transform="translate(188, 270)">
            <rect width="38" height="32" rx="4" fill="#047857" />
            <rect x="-2" y="-5" width="42" height="9" rx="2.5" fill="#10B981" />
            <rect x="16" y="-5" width="5.5" height="37" fill="#FCD34D" />
            <rect x="0" y="12" width="38" height="4.5" fill="#FCD34D" />
          </g>
          <g transform="translate(166, 283)">
            <rect width="26" height="22" rx="3" fill="#D97706" />
            <rect x="11" y="0" width="4" height="22" fill="#FAF7F2" />
            <rect x="0" y="9" width="26" height="3.5" fill="#FAF7F2" />
          </g>

          {/* Glowing Top Bethlehem Star */}
          <g className="star-glow">
            <circle cx="150" cy="30" r="32" fill="url(#starHalo)" />
            <path
              d="M150 6 L156 22 L173 22 L159 32 L164 49 L150 39 L136 49 L141 32 L127 22 L144 22 Z"
              fill="url(#starGrad)"
              stroke="#FEF3C7"
              strokeWidth="1"
            />
          </g>
        </svg>

        {/* Dropped Interactive Gift Overlay */}
        {showDropped && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#04100d]/55 backdrop-blur-[3px] rounded-3xl p-4">
            <div className="relative flex flex-col items-center">
              {/* Confetti Burst on Open */}
              {stage === 'opened' && (
                <div
                  className="absolute top-12 left-1/2 -translate-x-1/2 pointer-events-none"
                  aria-hidden="true"
                >
                  {CONFETTI_BURST.map((p, i) => (
                    <span
                      key={i}
                      className="confetti-piece block absolute w-2.5 h-3.5 rounded-sm"
                      style={
                        {
                          backgroundColor: p.c,
                          '--cx': `${p.x}px`,
                          '--cy': `${p.y}px`,
                          '--cr': `${p.r}deg`,
                          animationDelay: `${i * 30}ms`,
                        } as React.CSSProperties
                      }
                    />
                  ))}
                </div>
              )}

              {stage === 'dropped' ? (
                <button
                  type="button"
                  onClick={onOpenGift}
                  className="gift-drop-bounce focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 rounded-3xl p-2 cursor-pointer group"
                  aria-label="Tap the dropped gift to open your reward"
                >
                  <div className="gift-wobble flex flex-col items-center">
                    <svg viewBox="0 0 120 120" className="w-28 h-28 drop-shadow-[0_18px_30px_rgba(0,0,0,0.65)]">
                      <rect x="18" y="44" width="84" height="62" rx="10" fill="#B91C1C" />
                      <rect x="52" y="44" width="16" height="62" fill="#FCD34D" />
                      <rect x="18" y="68" width="84" height="12" fill="#FCD34D" />
                      <rect x="12" y="28" width="96" height="22" rx="6" fill="#DC2626" />
                      <rect x="52" y="28" width="16" height="22" fill="#FDE68A" />
                      <path
                        d="M60 28 C44 8 28 16 36 28 C44 30 56 28 60 28 Z M60 28 C76 8 92 16 84 28 C76 30 64 28 60 28 Z"
                        fill="#FCD34D"
                      />
                    </svg>
                    <span className="mt-2 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-amber-400 text-[#1c1102] font-semibold text-xs shadow-md group-hover:bg-amber-300 transition-colors">
                      <Gift className="w-3.5 h-3.5" />
                      <span>Tap Gift to Open</span>
                    </span>
                  </div>
                </button>
              ) : (
                <div className="flex flex-col items-center text-center">
                  <svg viewBox="0 0 120 120" className="w-24 h-24 overflow-visible">
                    <g className="gift-lid-pop">
                      <rect x="12" y="28" width="96" height="20" rx="6" fill="#DC2626" />
                      <rect x="52" y="28" width="16" height="20" fill="#FDE68A" />
                      <path
                        d="M60 28 C44 8 28 16 36 28 C44 30 56 28 60 28 Z M60 28 C76 8 92 16 84 28 C76 30 64 28 60 28 Z"
                        fill="#FCD34D"
                      />
                    </g>
                    <rect x="18" y="48" width="84" height="58" rx="10" fill="#B91C1C" />
                    <rect x="52" y="48" width="16" height="58" fill="#FCD34D" />
                    <rect x="18" y="70" width="84" height="12" fill="#FCD34D" />
                  </svg>
                  <div className="reward-rise -mt-6 px-6 py-3 rounded-2xl bg-gradient-to-b from-amber-300 to-amber-500 text-[#1d1202] shadow-2xl">
                    <div className="text-[11px] font-semibold uppercase tracking-wide opacity-80">
                      Gift Unlocked
                    </div>
                    <div className="font-display text-3xl font-bold tabular-nums leading-tight">
                      +₹{(droppedReward ?? minReward).toFixed(2)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onResetStage}
                    className="mt-4 min-h-[40px] px-5 rounded-xl bg-emerald-900/90 border border-emerald-300/30 text-xs font-semibold text-[#FAF7F2] hover:bg-emerald-800 transition-colors cursor-pointer"
                  >
                    {shakesAvailable > 0 ? 'Shake Another Gift' : 'Back to Tree'}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Primary Shake CTA */}
      <button
        type="button"
        onClick={onShake}
        disabled={isBusy || stage === 'shaking' || stage === 'dropped' || shakesAvailable <= 0}
        className="w-full max-w-[320px] min-h-[52px] mt-2 rounded-2xl bg-gradient-to-b from-red-500 to-red-700 hover:from-red-400 hover:to-red-600 text-[#FAF7F2] font-semibold text-[15px] shadow-[0_14px_30px_-10px_rgba(220,38,38,0.65)] border border-red-300/25 transition-all active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
      >
        {isBusy || stage === 'shaking'
          ? 'Shaking the Tree...'
          : stage === 'dropped'
            ? 'Open Your Dropped Gift Above'
            : shakesAvailable > 0
              ? `Shake Tree (${shakesAvailable} left)`
              : `No Shakes Left · ₹${minReward}–₹${maxReward} per Shake`}
      </button>
    </div>
  );
};
