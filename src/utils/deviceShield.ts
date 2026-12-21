import type { DeviceSignals } from '../types';

export const DEFAULT_WORKER_API_BASE =
  'https://loot-factory-bot.rimpirimpi141.workers.dev';

export function resolveApiBase(): string {
  const override = (
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ?.VITE_API_BASE_URL || ''
  )
    .trim()
    .replace(/\/$/, '');
  if (override) return override;
  const host = window.location.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') {
    return '';
  }
  return DEFAULT_WORKER_API_BASE;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function renderCanvasFingerprint(): string {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 60;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-canvas';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0F1522';
    ctx.fillRect(0, 0, 240, 60);
    ctx.fillStyle = '#10B981';
    ctx.font = '14px sans-serif';
    ctx.fillText('LootFactory::Shield#9.4', 10, 12);
    ctx.strokeStyle = '#38BDF8';
    ctx.beginPath();
    ctx.arc(195, 30, 16, 0, Math.PI * 1.65);
    ctx.stroke();
    return canvas.toDataURL();
  } catch {
    return 'canvas-blocked';
  }
}

function getWebglInfo(): { vendor: string; renderer: string } {
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return { vendor: 'no-webgl', renderer: 'no-webgl' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const vendor = ext
      ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '')
      : String(gl.getParameter(gl.VENDOR) || '');
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    return {
      vendor: vendor || 'unknown',
      renderer: renderer || 'unknown',
    };
  } catch {
    return { vendor: 'webgl-blocked', renderer: 'webgl-blocked' };
  }
}

function getAudioFingerprint(): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };
    const timer = window.setTimeout(() => finish('audio-timeout'), 650);
    try {
      const Ctx =
        window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext;
      if (!Ctx) {
        window.clearTimeout(timer);
        finish('no-audio');
        return;
      }
      const ctx = new Ctx(1, 44100, 44100);
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(10000, ctx.currentTime);
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-50, ctx.currentTime);
      comp.knee.setValueAtTime(40, ctx.currentTime);
      comp.ratio.setValueAtTime(12, ctx.currentTime);
      comp.attack.setValueAtTime(0, ctx.currentTime);
      comp.release.setValueAtTime(0.25, ctx.currentTime);
      osc.connect(comp);
      comp.connect(ctx.destination);
      osc.start(0);
      ctx
        .startRendering()
        .then((buf) => {
          window.clearTimeout(timer);
          const data = buf.getChannelData(0);
          let sum = 0;
          for (let i = 4500; i < 5000; i++) {
            sum += Math.abs(data[i] || 0);
          }
          finish(sum.toFixed(6));
        })
        .catch(() => {
          window.clearTimeout(timer);
          finish('audio-blocked');
        });
    } catch {
      window.clearTimeout(timer);
      finish('audio-error');
    }
  });
}

function readIdbToken(): Promise<string> {
  return new Promise((resolve) => {
    try {
      if (!window.indexedDB) {
        resolve('');
        return;
      }
      const req = indexedDB.open('lf_shield_db', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('tokens')) {
          req.result.createObjectStore('tokens');
        }
      };
      req.onsuccess = () => {
        try {
          const tx = req.result.transaction('tokens', 'readonly');
          const getReq = tx.objectStore('tokens').get('lf_device_token');
          getReq.onsuccess = () =>
            resolve(typeof getReq.result === 'string' ? getReq.result : '');
          getReq.onerror = () => resolve('');
        } catch {
          resolve('');
        }
      };
      req.onerror = () => resolve('');
    } catch {
      resolve('');
    }
  });
}

function writeIdbToken(token: string): void {
  try {
    if (!window.indexedDB) return;
    const req = indexedDB.open('lf_shield_db', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('tokens')) {
        req.result.createObjectStore('tokens');
      }
    };
    req.onsuccess = () => {
      try {
        const tx = req.result.transaction('tokens', 'readwrite');
        tx.objectStore('tokens').put(token, 'lf_device_token');
      } catch {
        // Ignore storage restrictions in private WebViews
      }
    };
  } catch {
    // Ignore storage restrictions in private WebViews
  }
}

async function getPersistenceToken(): Promise<string> {
  let lsToken = '';
  try {
    lsToken = localStorage.getItem('lf_device_token') || '';
  } catch {
    // Ignore
  }
  const idbToken = await readIdbToken();
  let token = lsToken || idbToken;
  if (!token) {
    const rnd = new Uint8Array(16);
    crypto.getRandomValues(rnd);
    token = Array.from(rnd)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  try {
    if (lsToken !== token) localStorage.setItem('lf_device_token', token);
  } catch {
    // Ignore
  }
  if (idbToken !== token) writeIdbToken(token);
  return token;
}

export async function collectDeviceFingerprint(): Promise<{
  signals: DeviceSignals;
  deviceHash: string;
}> {
  const canvasRaw = renderCanvasFingerprint();
  const canvasHash = (await sha256Hex(canvasRaw)).slice(0, 16);
  const webgl = getWebglInfo();
  const audioRaw = await getAudioFingerprint();
  const audioHash = (await sha256Hex(audioRaw)).slice(0, 16);
  const persistenceToken = await getPersistenceToken();
  const navWithMem = navigator as Navigator & { deviceMemory?: number };
  const deviceMemory = Number(navWithMem.deviceMemory || 0);

  const signals: DeviceSignals = {
    userAgent: navigator.userAgent || '',
    platform: navigator.platform || 'unknown',
    vendor: navigator.vendor || 'unknown',
    screen: {
      width: window.screen?.width || 0,
      height: window.screen?.height || 0,
      colorDepth: window.screen?.colorDepth || 0,
      pixelRatio: window.devicePixelRatio || 1,
    },
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    language: navigator.language || 'en',
    hardwareConcurrency: navigator.hardwareConcurrency || 0,
    deviceMemory,
    maxTouchPoints: navigator.maxTouchPoints || 0,
    webdriver: Boolean(navigator.webdriver),
    canvasFingerprint: canvasHash,
    webglVendor: webgl.vendor,
    webglRenderer: webgl.renderer,
    audioFingerprint: audioHash,
    persistenceToken,
  };

  const canonical = JSON.stringify({
    p: signals.platform,
    v: signals.vendor,
    s: signals.screen,
    tz: signals.timezone,
    l: signals.language,
    hc: signals.hardwareConcurrency,
    dm: signals.deviceMemory,
    tp: signals.maxTouchPoints,
    cf: signals.canvasFingerprint,
    wv: signals.webglVendor,
    wr: signals.webglRenderer,
    af: signals.audioFingerprint,
  });

  const deviceHash = await sha256Hex(canonical);
  return { signals, deviceHash };
}
