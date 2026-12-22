import React, { useMemo } from 'react';

interface Flake {
  id: number;
  left: number;
  size: number;
  duration: number;
  delay: number;
  driftX: number;
  opacity: number;
}

export const Snowfall: React.FC = () => {
  const flakes = useMemo<Flake[]>(() => {
    const count = 26;
    return Array.from({ length: count }, (_, i) => {
      const seed = (i * 9301 + 49297) % 233280;
      const r = seed / 233280;
      const r2 = ((seed * 7 + 13) % 233280) / 233280;
      return {
        id: i,
        left: Math.round(r * 98 * 10) / 10,
        size: 3.5 + (i % 4) * 1.9,
        duration: 9 + Math.round(r2 * 11),
        delay: -Math.round(r * 16),
        driftX: (i % 2 === 0 ? 1 : -1) * (12 + Math.round(r2 * 30)),
        opacity: 0.52 + (i % 3) * 0.16,
      };
    });
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden pointer-events-none z-0" aria-hidden="true">
      {flakes.map((flake) => (
        <span
          key={flake.id}
          className="ssv-flake"
          style={
            {
              left: `${flake.left}%`,
              width: `${flake.size}px`,
              height: `${flake.size}px`,
              opacity: flake.opacity,
              animationDuration: `${flake.duration}s`,
              animationDelay: `${flake.delay}s`,
              '--drift-x': `${flake.driftX}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
};
