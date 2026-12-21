import React, { useMemo } from 'react';

interface Flake {
  id: number;
  left: number;
  size: number;
  duration: number;
  delay: number;
  drift: number;
  opacity: number;
}

export const Snowfall: React.FC = () => {
  const flakes = useMemo<Flake[]>(() => {
    return Array.from({ length: 24 }, (_, i) => {
      const seed = (i * 9301 + 49297) % 233280;
      const r1 = seed / 233280;
      const r2 = ((i * 7919 + 104729) % 233280) / 233280;
      const r3 = ((i * 4217 + 31247) % 233280) / 233280;
      return {
        id: i,
        left: Math.round(r1 * 100),
        size: 2.5 + Math.round(r2 * 4),
        duration: 9 + Math.round(r3 * 10),
        delay: -Math.round(r1 * 14),
        drift: Math.round((r2 - 0.5) * 64),
        opacity: 0.25 + r3 * 0.45,
      };
    });
  }, []);

  return (
    <div
      className="fixed inset-0 pointer-events-none overflow-hidden z-0"
      aria-hidden="true"
    >
      {flakes.map((f) => (
        <span
          key={f.id}
          className="snowflake"
          style={
            {
              left: `${f.left}%`,
              width: `${f.size}px`,
              height: `${f.size}px`,
              opacity: f.opacity,
              animationDuration: `${f.duration}s`,
              animationDelay: `${f.delay}s`,
              '--drift': `${f.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
};
