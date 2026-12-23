import frostHero from '../assets/images/christmas_hero_frost_1797998644692.jpg';
import berryHero from '../assets/images/christmas_hero_berry_1797998643212.jpg';
import auroraHero from '../assets/images/christmas_hero_aurora_1797998646979.jpg';
import type { WinterThemeId } from '../types';

export interface WinterThemeConfig {
  id: WinterThemeId;
  label: string;
  swatch: string;
  heroImage: string;
  accentHex: string;
  secondaryHex: string;
  sparkleColors: string[];
  bokehColor: string;
  giftPaletteIndex: number;
}

export const WINTER_THEMES: Record<WinterThemeId, WinterThemeConfig> = {
  frost: {
    id: 'frost',
    label: 'Frost Gold',
    swatch: '#d97706',
    heroImage: frostHero,
    accentHex: '#b91c1c',
    secondaryHex: '#0f766e',
    sparkleColors: ['#f59e0b', '#dc2626', '#0d9488', '#fde68a', '#ffffff'],
    bokehColor: 'rgba(255, 224, 150, 0.55)',
    giftPaletteIndex: 0,
  },
  berry: {
    id: 'berry',
    label: 'Candy Berry',
    swatch: '#be123c',
    heroImage: berryHero,
    accentHex: '#be123c',
    secondaryHex: '#9f1239',
    sparkleColors: ['#e11d48', '#f43f5e', '#fbbf24', '#fecdd3', '#ffffff'],
    bokehColor: 'rgba(255, 198, 212, 0.55)',
    giftPaletteIndex: 3,
  },
  aurora: {
    id: 'aurora',
    label: 'Aurora Mint',
    swatch: '#047857',
    heroImage: auroraHero,
    accentHex: '#047857',
    secondaryHex: '#0369a1',
    sparkleColors: ['#059669', '#0ea5e9', '#fbbf24', '#a7f3d0', '#ffffff'],
    bokehColor: 'rgba(186, 245, 225, 0.55)',
    giftPaletteIndex: 1,
  },
};

export const WINTER_THEME_LIST: WinterThemeConfig[] = [
  WINTER_THEMES.frost,
  WINTER_THEMES.berry,
  WINTER_THEMES.aurora,
];

const THEME_STORAGE_KEY = 'ssv_winter_theme';
const HAPTIC_STORAGE_KEY = 'ssv_haptics_enabled';

export function loadSavedTheme(): WinterThemeId {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'frost' || val === 'berry' || val === 'aurora') return val;
  } catch {
    // ignore storage errors
  }
  return 'frost';
}

export function saveTheme(theme: WinterThemeId): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

export function loadHapticsEnabled(): boolean {
  try {
    const val = localStorage.getItem(HAPTIC_STORAGE_KEY);
    return val !== '0';
  } catch {
    return true;
  }
}

export function saveHapticsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(HAPTIC_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function triggerHaptic(
  enabled: boolean,
  kind: 'tap' | 'heavy' | 'success' | 'error'
): void {
  if (!enabled) return;
  const tg = window.Telegram?.WebApp?.HapticFeedback;
  if (kind === 'tap') {
    tg?.impactOccurred('light');
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(14);
    }
    return;
  }
  if (kind === 'heavy') {
    tg?.impactOccurred('heavy');
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([35, 22, 55]);
    }
    return;
  }
  if (kind === 'success') {
    tg?.notificationOccurred('success');
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([25, 18, 40]);
    }
    return;
  }
  tg?.notificationOccurred('error');
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate([60, 30, 60]);
  }
}
