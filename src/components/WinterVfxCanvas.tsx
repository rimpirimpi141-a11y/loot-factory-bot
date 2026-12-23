import React, { useEffect, useRef } from 'react';

interface SnowFlake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  wobble: number;
  wobbleSpeed: number;
  alpha: number;
  depth: number;
}

interface BurstParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
  rotation: number;
  spin: number;
  shape: 'circle' | 'rect' | 'diamond';
}

export interface WinterVfxCanvasProps {
  className?: string;
  flakeCount?: number;
  sparkleColors?: string[];
  burstNonce?: number;
  burstKind?: 'snow' | 'sparkle';
}

/**
 * Lightweight GPU-friendly 2D canvas VFX layer for mobile Telegram WebView:
 * - Multi-depth parallax snowfall
 * - Triggered snow-puff burst on tree shake
 * - Triggered confetti/sparkle burst on gift unlock
 * Uses zero heavy per-frame blur filters and honors prefers-reduced-motion.
 */
export const WinterVfxCanvas: React.FC<WinterVfxCanvasProps> = ({
  className = 'fixed inset-0 pointer-events-none z-10',
  flakeCount = 46,
  sparkleColors = ['#f59e0b', '#dc2626', '#0d9488', '#fde68a', '#ffffff'],
  burstNonce = 0,
  burstKind = 'snow',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<BurstParticle[]>([]);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 360, h: 640 });
  const colorsRef = useRef<string[]>(sparkleColors);
  colorsRef.current = sparkleColors;

  useEffect(() => {
    if (!burstNonce) return;
    const { w, h } = sizeRef.current;
    const originX = w * 0.5;
    const originY = burstKind === 'sparkle' ? h * 0.62 : h * 0.42;
    const count = burstKind === 'sparkle' ? 42 : 28;
    const palette = colorsRef.current;

    for (let i = 0; i < count; i++) {
      const angle =
        burstKind === 'sparkle'
          ? -Math.PI * 0.92 + Math.random() * Math.PI * 0.84
          : Math.random() * Math.PI * 2;
      const speed =
        burstKind === 'sparkle'
          ? 2.2 + Math.random() * 5.2
          : 1.2 + Math.random() * 3.2;
      const shape: BurstParticle['shape'] =
        burstKind === 'sparkle'
          ? i % 3 === 0
            ? 'diamond'
            : i % 2 === 0
              ? 'rect'
              : 'circle'
          : 'circle';

      particlesRef.current.push({
        x: originX + (Math.random() - 0.5) * (burstKind === 'snow' ? w * 0.45 : 36),
        y: originY + (Math.random() - 0.5) * (burstKind === 'snow' ? h * 0.28 : 20),
        vx: Math.cos(angle) * speed,
        vy:
          burstKind === 'sparkle'
            ? Math.sin(angle) * speed - 1.5
            : Math.sin(angle) * speed * 0.4 + 0.6,
        size: burstKind === 'sparkle' ? 3.5 + Math.random() * 4.5 : 4 + Math.random() * 7,
        life: 0,
        maxLife: burstKind === 'sparkle' ? 46 + Math.random() * 28 : 34 + Math.random() * 22,
        color:
          burstKind === 'sparkle'
            ? palette[i % palette.length]
            : i % 2 === 0
              ? 'rgba(255,255,255,0.95)'
              : 'rgba(220,240,255,0.88)',
        rotation: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.22,
        shape,
      });
    }
  }, [burstNonce, burstKind]);

  const burstKindRef = useRef<'snow' | 'sparkle'>(burstKind);
  burstKindRef.current = burstKind;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = 360;
    let height = 640;
    let resizeRafId = 0;

    const applyResize = () => {
      resizeRafId = 0;
      const rect = canvas.getBoundingClientRect();
      const nextWidth = Math.max(1, Math.round(rect.width || window.innerWidth));
      const nextHeight = Math.max(1, Math.round(rect.height || window.innerHeight));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelW = Math.floor(nextWidth * dpr);
      const pixelH = Math.floor(nextHeight * dpr);

      width = nextWidth;
      height = nextHeight;
      sizeRef.current = { w: width, h: height };

      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    const scheduleResize = () => {
      if (resizeRafId) return;
      resizeRafId = window.requestAnimationFrame(applyResize);
    };

    applyResize();

    const flakes: SnowFlake[] = Array.from({ length: flakeCount }, (_, i) => {
      const depth = i % 3; // 0 far, 1 mid, 2 near
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        r: depth === 0 ? 1.4 + Math.random() * 1 : depth === 1 ? 2.2 + Math.random() * 1.4 : 3.2 + Math.random() * 1.8,
        vy: depth === 0 ? 0.42 + Math.random() * 0.35 : depth === 1 ? 0.72 + Math.random() * 0.5 : 1.15 + Math.random() * 0.7,
        vx: (Math.random() - 0.5) * 0.35,
        wobble: Math.random() * Math.PI * 2,
        wobbleSpeed: 0.012 + Math.random() * 0.02,
        alpha: depth === 0 ? 0.45 : depth === 1 ? 0.68 : 0.86,
        depth,
      };
    });

    let rafId = 0;

    const draw = () => {
      if (document.hidden) {
        rafId = window.requestAnimationFrame(draw);
        return;
      }

      ctx.clearRect(0, 0, width, height);

      // 1. Parallax Snowfall
      if (!prefersReduced) {
        for (const f of flakes) {
          f.wobble += f.wobbleSpeed;
          f.y += f.vy;
          f.x += f.vx + Math.sin(f.wobble) * (0.28 + f.depth * 0.14);

          if (f.y > height + 8) {
            f.y = -8;
            f.x = Math.random() * width;
          }
          if (f.x > width + 8) f.x = -8;
          if (f.x < -8) f.x = width + 8;

          ctx.globalAlpha = f.alpha;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 2. Triggered Snow Puff / Sparkle Burst Particles
      const list = particlesRef.current;
      const activeKind = burstKindRef.current;
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.life += 1;
        if (p.life >= p.maxLife) {
          list.splice(i, 1);
          continue;
        }
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.shape === 'circle' && activeKind === 'snow' ? 0.06 : 0.14;
        p.vx *= 0.985;
        p.rotation += p.spin;

        const progress = p.life / p.maxLife;
        ctx.globalAlpha = Math.max(0, 1 - progress * progress);
        ctx.fillStyle = p.color;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);

        if (p.shape === 'rect') {
          ctx.fillRect(-p.size, -p.size * 0.55, p.size * 2, p.size * 1.1);
        } else if (p.shape === 'diamond') {
          ctx.beginPath();
          ctx.moveTo(0, -p.size * 1.2);
          ctx.lineTo(p.size * 0.72, 0);
          ctx.lineTo(0, p.size * 1.2);
          ctx.lineTo(-p.size * 0.72, 0);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, p.size * (0.85 + progress * 0.45), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      ctx.globalAlpha = 1;
      rafId = window.requestAnimationFrame(draw);
    };

    const observeTarget = canvas.parentElement || document.documentElement;
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(scheduleResize)
        : null;
    observer?.observe(observeTarget);
    window.addEventListener('resize', scheduleResize, { passive: true });
    rafId = window.requestAnimationFrame(draw);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (resizeRafId) window.cancelAnimationFrame(resizeRafId);
      observer?.disconnect();
      window.removeEventListener('resize', scheduleResize);
    };
  }, [flakeCount]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
};
