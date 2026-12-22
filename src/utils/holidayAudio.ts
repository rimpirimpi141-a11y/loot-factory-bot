const MUTE_STORAGE_KEY = 'ssv_audio_muted';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (isAudioMuted()) return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => undefined);
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function isAudioMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAudioMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // ignore storage failures
  }
}

function playBellTone(
  ctx: AudioContext,
  frequency: number,
  startOffset: number,
  duration: number,
  peakGain = 0.08,
): void {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const shimmer = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(frequency, now);

  shimmer.type = 'sine';
  shimmer.frequency.setValueAtTime(frequency * 2, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  const shimmerGain = ctx.createGain();
  shimmerGain.gain.setValueAtTime(peakGain * 0.35, now);
  shimmerGain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.7);

  osc.connect(gain);
  shimmer.connect(shimmerGain);
  shimmerGain.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  shimmer.start(now);
  osc.stop(now + duration + 0.02);
  shimmer.stop(now + duration + 0.02);
}

/** Crisp sleigh-bell cascade played when the player shakes the snow tree. */
export function playShakeChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const notes = [1046.5, 1318.5, 1567.98, 2093.0]; // C6 E6 G6 C7
    notes.forEach((freq, idx) => {
      playBellTone(ctx, freq, idx * 0.055, 0.32, 0.065);
    });
  } catch {
    // ignore audio playback errors
  }
}

/** Warm celesta arpeggio played when flipping open a gift box to reveal cash. */
export function playGiftOpenChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98]; // C5 E5 G5 C6 E6 G6
    chord.forEach((freq, idx) => {
      playBellTone(ctx, freq, idx * 0.05, 0.48, 0.07);
    });
  } catch {
    // ignore audio playback errors
  }
}

/** Bright holiday ding for gift code redemptions, withdrawals, and copy/verify actions. */
export function playSuccessDing(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playBellTone(ctx, 880, 0, 0.25, 0.06);
    playBellTone(ctx, 1174.66, 0.07, 0.36, 0.07);
  } catch {
    // ignore audio playback errors
  }
}
