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
  peakGain = 0.075,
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
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.014);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  const shimmerGain = ctx.createGain();
  shimmerGain.gain.setValueAtTime(peakGain * 0.34, now);
  shimmerGain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.72);

  osc.connect(gain);
  shimmer.connect(shimmerGain);
  shimmerGain.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  shimmer.start(now);
  osc.stop(now + duration + 0.02);
  shimmer.stop(now + duration + 0.02);
}

/** Crisp tactile click for compact UI buttons and theme toggles. */
export function playTapSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playBellTone(ctx, 1174.66, 0, 0.09, 0.032);
  } catch {
    // ignore audio playback errors
  }
}

/** Soft snowy whoosh + sleigh-bell cascade played when shaking the tree. */
export function playShakeChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    // Filtered noise whoosh for fresh snow rustle
    const bufferSize = Math.floor(ctx.sampleRate * 0.28);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(2600, ctx.currentTime + 0.22);
    filter.Q.value = 1.6;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    nGain.gain.exponentialRampToValueAtTime(0.075, ctx.currentTime + 0.04);
    nGain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(ctx.currentTime);

    const notes = [1046.5, 1318.5, 1567.98, 2093.0];
    notes.forEach((freq, idx) => {
      playBellTone(ctx, freq, 0.04 + idx * 0.052, 0.34, 0.062);
    });
  } catch {
    // ignore audio playback errors
  }
}

/** Radiant celesta arpeggio played when a gift box flips open to reveal cash. */
export function playGiftOpenChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    chord.forEach((freq, idx) => {
      playBellTone(ctx, freq, idx * 0.048, 0.52, 0.072);
    });
  } catch {
    // ignore audio playback errors
  }
}

/** Bright holiday ding for gift code redemptions, daily claim, and payouts. */
export function playSuccessDing(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playBellTone(ctx, 880, 0, 0.24, 0.055);
    playBellTone(ctx, 1174.66, 0.065, 0.36, 0.068);
  } catch {
    // ignore audio playback errors
  }
}
