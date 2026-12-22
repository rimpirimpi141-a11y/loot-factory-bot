/**
 * Standalone Dark Glass Device Shield Verification Mini App
 * Served directly from the Cloudflare Worker at GET /verify?uid=...
 *
 * STRICT TELEGRAM MINI APP GATE:
 * - Verifies `window.Telegram?.WebApp?.initData` is present and non-empty.
 * - If opened outside Telegram in a normal browser, renders a clean locked screen
 *   ("Open inside Santa's Snow Vault Telegram Mini App") and blocks submission.
 * - Inside Telegram, fetches live status from POST /api/verify-status, collects
 *   strict hardware/GPU/audio/canvas/storage signals, computes deterministic SHA-256
 *   `device_hash`, displays a copyable hash readout (no raw JSON dumps), and POSTs
 *   to `/api/verify-device` with cryptographic `initData` for HMAC-SHA256 validation.
 */
export function renderVerifyAppHtml(initialUid: string): string {
  const safeInitialUid = initialUid.replace(/[^0-9]/g, '');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>Santa's Snow Vault — Device Shield</title>
  <script src="https://telegram.org/js/telegram-web-app.js"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #070B12;
      --panel: rgba(8, 13, 22, 0.72);
      --border: rgba(148, 163, 184, 0.14);
      --text: #F8FAFC;
      --muted: #94A3B8;
      --emerald: #10B981;
      --emerald-soft: rgba(16, 185, 129, 0.14);
      --cyan: #38BDF8;
      --amber: #F59E0B;
      --amber-soft: rgba(245, 158, 11, 0.14);
      --crimson: #EF4444;
      --crimson-soft: rgba(239, 68, 68, 0.14);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      background-color: var(--bg);
      background-image:
        radial-gradient(ellipse 68% 48% at 88% 4%, rgba(16, 185, 129, 0.15), transparent 70%),
        radial-gradient(ellipse 60% 45% at 10% 96%, rgba(56, 189, 248, 0.11), transparent 70%);
      color: var(--text);
      font-family: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px 16px;
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      width: 100%;
      max-width: 440px;
      background: linear-gradient(165deg, rgba(16, 24, 40, 0.88), rgba(9, 14, 24, 0.92));
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 22px;
      box-shadow: 0 24px 60px -20px rgba(0, 0, 0, 0.72), inset 0 1px 0 0 rgba(255, 255, 255, 0.06);
    }
    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 14px;
      margin-bottom: 18px;
      border-bottom: 1px solid var(--border);
    }
    .brand-left {
      display: flex;
      align-items: center;
      gap: 9px;
    }
    .brand-mark {
      width: 28px;
      height: 28px;
      border-radius: 8px;
      background: rgba(16, 185, 129, 0.14);
      border: 1px solid rgba(16, 185, 129, 0.34);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #6EE7B7;
    }
    .brand-title {
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .uid-meta {
      font-family: 'JetBrains Mono', monospace;
      font-size: 11.5px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }

    /* Locked State */
    .lock-panel {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px 18px;
      text-align: center;
    }
    .lock-icon {
      width: 48px;
      height: 48px;
      margin: 0 auto 14px;
      border-radius: 14px;
      background: var(--crimson-soft);
      border: 1px solid rgba(239, 68, 68, 0.32);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #FCA5A5;
    }
    .lock-title {
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 17px;
      font-weight: 700;
      margin-bottom: 8px;
    }
    .lock-copy {
      font-size: 13.5px;
      line-height: 1.55;
      color: var(--muted);
      margin-bottom: 16px;
    }
    .lock-steps {
      text-align: left;
      font-size: 12.5px;
      color: #CBD5E1;
      background: rgba(15, 23, 42, 0.72);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 13px 14px;
      line-height: 1.65;
    }

    /* Radar Hero */
    .radar-stage {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      padding: 6px 0 18px;
    }
    .radar-wrap {
      position: relative;
      width: 88px;
      height: 88px;
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 14px;
    }
    .radar-ring {
      position: absolute;
      inset: 0;
      border-radius: 999px;
      border: 1px solid rgba(16, 185, 129, 0.4);
      opacity: 0;
    }
    .radar-core {
      position: relative;
      width: 72px;
      height: 72px;
      border-radius: 999px;
      overflow: hidden;
      background: rgba(10, 18, 32, 0.92);
      border: 1px solid rgba(148, 163, 184, 0.22);
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: inset 0 0 18px rgba(16, 185, 129, 0.08);
    }
    .radar-sweep {
      position: absolute;
      inset: 0;
      border-radius: 999px;
      background: conic-gradient(from 0deg, transparent 0deg, rgba(16, 185, 129, 0.04) 240deg, rgba(16, 185, 129, 0.45) 345deg, rgba(56, 189, 248, 0.55) 360deg);
      opacity: 0;
    }
    .radar-wrap.scanning .radar-sweep {
      opacity: 1;
      animation: spin 2.2s linear infinite;
    }
    .radar-wrap.scanning .radar-ring {
      animation: pulse 2s cubic-bezier(0.22, 1, 0.36, 1) infinite;
    }
    .radar-wrap.ok .radar-core {
      border-color: rgba(16, 185, 129, 0.55);
      background: rgba(16, 185, 129, 0.14);
      box-shadow: 0 0 28px rgba(16, 185, 129, 0.22);
    }
    .radar-wrap.warn .radar-core {
      border-color: rgba(245, 158, 11, 0.55);
      background: rgba(245, 158, 11, 0.14);
      box-shadow: 0 0 28px rgba(245, 158, 11, 0.2);
    }
    .radar-wrap.err .radar-core {
      border-color: rgba(239, 68, 68, 0.55);
      background: rgba(239, 68, 68, 0.14);
      box-shadow: 0 0 28px rgba(239, 68, 68, 0.2);
    }
    .radar-icon {
      position: relative;
      z-index: 2;
      color: #6EE7B7;
    }
    .radar-wrap.warn .radar-icon { color: #FCD34D; }
    .radar-wrap.err .radar-icon { color: #FCA5A5; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes pulse {
      0% { transform: scale(0.86); opacity: 0.72; }
      100% { transform: scale(1.38); opacity: 0; }
    }
    h1 {
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      margin-bottom: 5px;
    }
    .subtitle {
      font-size: 13px;
      line-height: 1.5;
      color: var(--muted);
      max-width: 340px;
    }

    /* Step Progress */
    .steps {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 13px 14px;
      margin-bottom: 14px;
      display: grid;
      grid-template-columns: 1fr 24px 1fr;
      align-items: center;
      gap: 6px;
    }
    .step-item {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
    }
    .step-node {
      width: 26px;
      height: 26px;
      border-radius: 999px;
      flex-shrink: 0;
      border: 1px solid rgba(148, 163, 184, 0.3);
      background: rgba(15, 23, 42, 0.9);
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: 'JetBrains Mono', monospace;
      font-size: 11px;
      font-weight: 600;
      color: var(--muted);
    }
    .step-node.done {
      background: var(--emerald-soft);
      border-color: rgba(16, 185, 129, 0.6);
      color: #6EE7B7;
    }
    .step-node.warn {
      background: var(--amber-soft);
      border-color: rgba(245, 158, 11, 0.6);
      color: #FCD34D;
    }
    .step-node.err {
      background: var(--crimson-soft);
      border-color: rgba(239, 68, 68, 0.6);
      color: #FCA5A5;
    }
    .step-text { min-width: 0; }
    .step-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .step-state {
      font-size: 11px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .step-line {
      height: 2px;
      border-radius: 2px;
      background: rgba(148, 163, 184, 0.2);
      overflow: hidden;
    }
    .step-line-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, var(--emerald), var(--cyan));
      transition: width 0.35s ease;
    }

    /* Signals Summary */
    .signal-table {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 14px;
      overflow: hidden;
      margin-bottom: 14px;
    }
    .signal-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 9px 13px;
      border-bottom: 1px solid rgba(148, 163, 184, 0.09);
      font-size: 12px;
    }
    .signal-row:last-child { border-bottom: none; }
    .signal-key { color: var(--muted); white-space: nowrap; }
    .signal-val {
      font-family: 'JetBrains Mono', monospace;
      color: #E2E8F0;
      text-align: right;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 225px;
      font-variant-numeric: tabular-nums;
    }

    /* Hash Copy Card */
    .hash-box {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 12px 13px;
      margin-bottom: 14px;
    }
    .hash-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 7px;
    }
    .hash-label { font-size: 11.5px; color: var(--muted); }
    .copy-btn {
      background: rgba(30, 41, 59, 0.72);
      border: 1px solid var(--border);
      color: var(--text);
      font-family: 'DM Sans', sans-serif;
      font-size: 11.5px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 8px;
      cursor: pointer;
    }
    .copy-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .hash-code {
      font-family: 'JetBrains Mono', monospace;
      font-size: 11.5px;
      color: #E2E8F0;
      word-break: break-all;
      line-height: 1.5;
      user-select: all;
    }

    /* Status Alert */
    .status-panel {
      display: none;
      border-radius: 13px;
      padding: 12px 14px;
      margin-bottom: 14px;
      font-size: 12.5px;
      line-height: 1.5;
      border: 1px solid transparent;
    }
    .status-panel.visible { display: block; }
    .status-panel.ok { background: var(--emerald-soft); border-color: rgba(16, 185, 129, 0.35); color: #A7F3D0; }
    .status-panel.warn { background: var(--amber-soft); border-color: rgba(245, 158, 11, 0.35); color: #FDE68A; }
    .status-panel.err { background: var(--crimson-soft); border-color: rgba(239, 68, 68, 0.35); color: #FECACA; }
    .status-code {
      display: block;
      font-family: 'JetBrains Mono', monospace;
      font-size: 11px;
      opacity: 0.82;
      margin-top: 4px;
    }

    /* Buttons */
    .btn {
      width: 100%;
      min-height: 48px;
      border: none;
      border-radius: 13px;
      font-family: 'DM Sans', sans-serif;
      font-size: 14.5px;
      font-weight: 600;
      cursor: pointer;
      transition: transform 0.14s ease, opacity 0.14s ease, background 0.14s ease;
    }
    .btn:active { transform: scale(0.985); }
    .btn:disabled { opacity: 0.52; cursor: not-allowed; }
    .btn-primary {
      background: linear-gradient(135deg, #10B981, #059669);
      color: #032619;
      box-shadow: 0 10px 26px -10px rgba(16, 185, 129, 0.55);
    }
    .btn-secondary {
      margin-top: 9px;
      background: rgba(30, 41, 59, 0.65);
      color: var(--text);
      border: 1px solid var(--border);
      display: none;
    }
    .foot-note {
      margin-top: 14px;
      font-size: 11.5px;
      color: var(--muted);
      text-align: center;
      line-height: 1.45;
    }
    .hidden { display: none !important; }
    @media (prefers-reduced-motion: reduce) {
      .radar-wrap.scanning .radar-sweep,
      .radar-wrap.scanning .radar-ring {
        animation: none !important;
      }
      .step-line-fill { transition: none; }
    }
  </style>
</head>
<body>
  <main class="shell">
    <div class="brand-row">
      <div class="brand-left">
        <div class="brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
          </svg>
        </div>
        <span class="brand-title">Santa's Snow Vault</span>
      </div>
      <span class="uid-meta" id="uidDisplay">Device Shield</span>
    </div>

    <!-- Locked Gate for Normal Browsers Outside Telegram Mini App -->
    <section id="lockedGate" class="lock-panel hidden">
      <div class="lock-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
        </svg>
      </div>
      <div class="lock-title">Open inside Santa's Snow Vault Telegram Mini App</div>
      <p class="lock-copy">
        Direct browser access is blocked. Device verification requires a cryptographically signed Telegram Mini App session.
      </p>
      <div class="lock-steps">
        1. Open the <strong>Santa's Snow Vault</strong> bot inside Telegram.<br/>
        2. Join all required Force-Join channels.<br/>
        3. Tap <strong>Open Device Shield</strong> from the bot to launch securely.
      </div>
    </section>

    <!-- Active Telegram Mini App Verification Flow -->
    <section id="verifyApp" class="hidden">
      <div class="radar-stage">
        <div class="radar-wrap scanning" id="radarWrap">
          <div class="radar-ring"></div>
          <div class="radar-core">
            <div class="radar-sweep"></div>
            <div class="radar-icon" id="radarIcon" aria-hidden="true">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
                <path d="M9 12l2 2 4-4"></path>
              </svg>
            </div>
          </div>
        </div>
        <h1 id="stageTitle">Scanning Device Shield</h1>
        <p class="subtitle" id="stageSubtitle">
          Collecting cryptographic hardware, GPU, audio, and storage signals to lock payouts to one real device.
        </p>
      </div>

      <div class="steps" aria-label="Verification Progress">
        <div class="step-item">
          <div class="step-node" id="step1Node">1</div>
          <div class="step-text">
            <div class="step-title">Channel Gate</div>
            <div class="step-state" id="step1State">Checking...</div>
          </div>
        </div>
        <div class="step-line"><div class="step-line-fill" id="stepLineFill"></div></div>
        <div class="step-item">
          <div class="step-node" id="step2Node">2</div>
          <div class="step-text">
            <div class="step-title">Device Shield</div>
            <div class="step-state" id="step2State">Scanning...</div>
          </div>
        </div>
      </div>

      <div class="signal-table">
        <div class="signal-row"><span class="signal-key">Platform</span><span class="signal-val" id="sigPlatform">Scanning...</span></div>
        <div class="signal-row"><span class="signal-key">Display</span><span class="signal-val" id="sigScreen">Scanning...</span></div>
        <div class="signal-row"><span class="signal-key">GPU Renderer</span><span class="signal-val" id="sigGpu">Scanning...</span></div>
        <div class="signal-row"><span class="signal-key">Cores / Memory</span><span class="signal-val" id="sigCpu">Scanning...</span></div>
        <div class="signal-row"><span class="signal-key">Canvas Hash</span><span class="signal-val" id="sigCanvas">Computing...</span></div>
        <div class="signal-row"><span class="signal-key">Audio Signature</span><span class="signal-val" id="sigAudio">Sampling...</span></div>
      </div>

      <div class="hash-box">
        <div class="hash-head">
          <span class="hash-label">SHA-256 Device Hash</span>
          <button type="button" class="copy-btn" id="copyHashBtn" disabled>Copy Hash</button>
        </div>
        <div class="hash-code" id="hashPreview">Generating hardware signature...</div>
      </div>

      <div class="status-panel" id="statusPanel"></div>

      <button class="btn btn-primary" id="verifyBtn" disabled>Preparing Shield...</button>
      <button class="btn btn-secondary" id="closeBtn">Return to Santa's Snow Vault Bot</button>

      <p class="foot-note">
        Protected by Telegram initData HMAC-SHA256 &amp; multi-layer clone detection.
      </p>
    </section>
  </main>

  <script>
    (function () {
      const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
      const hasValidInitData = Boolean(tg && typeof tg.initData === 'string' && tg.initData.trim().length > 0);

      const lockedGate = document.getElementById('lockedGate');
      const verifyApp = document.getElementById('verifyApp');
      const uidEl = document.getElementById('uidDisplay');

      // Strict Telegram Mini App Gate: block external browsers without signed initData
      if (!hasValidInitData) {
        lockedGate.classList.remove('hidden');
        uidEl.textContent = 'Access Locked';
        return;
      }

      tg.ready();
      tg.expand();
      verifyApp.classList.remove('hidden');

      const params = new URLSearchParams(window.location.search);
      const queryUid = params.get('uid') || '${safeInitialUid}';
      const tgUserId = tg.initDataUnsafe && tg.initDataUnsafe.user ? String(tg.initDataUnsafe.user.id) : '';
      const resolvedUid = tgUserId || queryUid;

      const radarWrap = document.getElementById('radarWrap');
      const stageTitle = document.getElementById('stageTitle');
      const stageSubtitle = document.getElementById('stageSubtitle');
      const step1Node = document.getElementById('step1Node');
      const step1State = document.getElementById('step1State');
      const step2Node = document.getElementById('step2Node');
      const step2State = document.getElementById('step2State');
      const stepLineFill = document.getElementById('stepLineFill');
      const verifyBtn = document.getElementById('verifyBtn');
      const closeBtn = document.getElementById('closeBtn');
      const copyHashBtn = document.getElementById('copyHashBtn');
      const statusPanel = document.getElementById('statusPanel');
      const hashPreview = document.getElementById('hashPreview');

      uidEl.textContent = resolvedUid ? ('UID ' + resolvedUid) : 'UID Missing';

      function setStep1(done, label) {
        step1Node.className = 'step-node' + (done ? ' done' : '');
        step1Node.textContent = done ? '✓' : '1';
        step1State.textContent = label;
        stepLineFill.style.width = done ? '100%' : '20%';
      }

      function setStep2(state, label) {
        step2Node.className = 'step-node' + (state === 'ok' ? ' done' : state === 'warn' ? ' warn' : state === 'err' ? ' err' : '');
        step2Node.textContent = state === 'ok' ? '✓' : state === 'warn' ? '!' : state === 'err' ? '✕' : '2';
        step2State.textContent = label;
      }

      function setRadar(mode, title, subtitle) {
        radarWrap.className = 'radar-wrap ' + mode;
        stageTitle.textContent = title;
        if (subtitle) stageSubtitle.textContent = subtitle;
      }

      function showStatus(kind, message, code) {
        statusPanel.className = 'status-panel visible ' + kind;
        statusPanel.textContent = message;
        if (code) {
          const span = document.createElement('span');
          span.className = 'status-code';
          span.textContent = 'STATUS: ' + code;
          statusPanel.appendChild(span);
        }
      }

      async function sha256Hex(str) {
        const bytes = new TextEncoder().encode(str);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest))
          .map(function (b) { return b.toString(16).padStart(2, '0'); })
          .join('');
      }

      function getCanvasFingerprint() {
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
        } catch (e) {
          return 'canvas-blocked';
        }
      }

      function getWebglInfo() {
        try {
          const canvas = document.createElement('canvas');
          const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
          if (!gl) return { vendor: 'no-webgl', renderer: 'no-webgl' };
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          const vendor = ext
            ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '')
            : String(gl.getParameter(gl.VENDOR) || '');
          const renderer = ext
            ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '')
            : String(gl.getParameter(gl.RENDERER) || '');
          return { vendor: vendor || 'unknown', renderer: renderer || 'unknown' };
        } catch (e) {
          return { vendor: 'webgl-blocked', renderer: 'webgl-blocked' };
        }
      }

      function getAudioFingerprint() {
        return new Promise(function (resolve) {
          let settled = false;
          const finish = function (val) {
            if (!settled) {
              settled = true;
              resolve(val);
            }
          };
          const timer = setTimeout(function () { finish('audio-timeout'); }, 650);
          try {
            const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
            if (!Ctx) { clearTimeout(timer); finish('no-audio'); return; }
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
            ctx.startRendering().then(function (buf) {
              clearTimeout(timer);
              const data = buf.getChannelData(0);
              let sum = 0;
              for (let i = 4500; i < 5000; i++) sum += Math.abs(data[i] || 0);
              finish(sum.toFixed(6));
            }).catch(function () {
              clearTimeout(timer);
              finish('audio-blocked');
            });
          } catch (e) {
            clearTimeout(timer);
            finish('audio-error');
          }
        });
      }

      function readIdbToken() {
        return new Promise(function (resolve) {
          try {
            if (!window.indexedDB) { resolve(''); return; }
            const req = indexedDB.open('lf_shield_db', 1);
            req.onupgradeneeded = function () {
              if (!req.result.objectStoreNames.contains('tokens')) {
                req.result.createObjectStore('tokens');
              }
            };
            req.onsuccess = function () {
              try {
                const tx = req.result.transaction('tokens', 'readonly');
                const getReq = tx.objectStore('tokens').get('lf_device_token');
                getReq.onsuccess = function () { resolve(typeof getReq.result === 'string' ? getReq.result : ''); };
                getReq.onerror = function () { resolve(''); };
              } catch (e) { resolve(''); }
            };
            req.onerror = function () { resolve(''); };
          } catch (e) { resolve(''); }
        });
      }

      function writeIdbToken(val) {
        try {
          if (!window.indexedDB) return;
          const req = indexedDB.open('lf_shield_db', 1);
          req.onupgradeneeded = function () {
            if (!req.result.objectStoreNames.contains('tokens')) {
              req.result.createObjectStore('tokens');
            }
          };
          req.onsuccess = function () {
            try {
              const tx = req.result.transaction('tokens', 'readwrite');
              tx.objectStore('tokens').put(val, 'lf_device_token');
            } catch (e) {}
          };
        } catch (e) {}
      }

      async function getPersistenceToken() {
        let lsToken = '';
        try { lsToken = localStorage.getItem('lf_device_token') || ''; } catch (e) {}
        const idbToken = await readIdbToken();
        let token = lsToken || idbToken;
        if (!token) {
          const rnd = new Uint8Array(16);
          crypto.getRandomValues(rnd);
          token = Array.from(rnd).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        }
        try { if (lsToken !== token) localStorage.setItem('lf_device_token', token); } catch (e) {}
        if (idbToken !== token) writeIdbToken(token);
        return token;
      }

      let computedHash = '';
      let collectedSignals = {};

      copyHashBtn.addEventListener('click', function () {
        if (!computedHash || !navigator.clipboard) return;
        navigator.clipboard.writeText(computedHash).then(function () {
          copyHashBtn.textContent = 'Copied';
          setTimeout(function () { copyHashBtn.textContent = 'Copy Hash'; }, 1500);
        });
      });

      async function fetchLiveStatus() {
        try {
          const numericUid = resolvedUid ? Math.trunc(Number(resolvedUid)) : undefined;
          const res = await fetch('/api/verify-status', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ initData: tg.initData, uid: numericUid, user_id: numericUid }),
          });
          if (!res.ok) {
            setStep1(false, 'Pending in bot');
            return;
          }
          const data = await res.json();
          setStep1(Boolean(data.channel_verified), data.channel_verified ? 'Joined & synced' : 'Pending in bot');
          if (data.reverify_required) {
            setStep2('warn', 'Re-verify required');
          } else if (data.verified === true || data.device_verified === true) {
            setStep2('ok', 'Previously verified');
          }
        } catch (e) {
          setStep1(false, 'Sync pending');
        }
      }

      async function initSignals() {
        fetchLiveStatus();

        const canvasRaw = getCanvasFingerprint();
        const canvasHash = (await sha256Hex(canvasRaw)).slice(0, 16);
        const webgl = getWebglInfo();
        const audioRaw = await getAudioFingerprint();
        const audioHash = (await sha256Hex(audioRaw)).slice(0, 16);
        const persistenceToken = await getPersistenceToken();
        const deviceMemory = Number(navigator.deviceMemory || 0);

        collectedSignals = {
          userAgent: navigator.userAgent || '',
          platform: navigator.platform || 'unknown',
          vendor: navigator.vendor || 'unknown',
          screen: {
            width: window.screen ? window.screen.width : 0,
            height: window.screen ? window.screen.height : 0,
            colorDepth: window.screen ? window.screen.colorDepth : 0,
            pixelRatio: window.devicePixelRatio || 1,
          },
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          language: navigator.language || 'en',
          hardwareConcurrency: navigator.hardwareConcurrency || 0,
          deviceMemory: deviceMemory,
          maxTouchPoints: navigator.maxTouchPoints || 0,
          webdriver: Boolean(navigator.webdriver),
          canvasFingerprint: canvasHash,
          webglVendor: webgl.vendor,
          webglRenderer: webgl.renderer,
          audioFingerprint: audioHash,
          persistenceToken: persistenceToken,
        };

        document.getElementById('sigPlatform').textContent = collectedSignals.platform;
        document.getElementById('sigScreen').textContent =
          collectedSignals.screen.width + '×' + collectedSignals.screen.height + ' @' + collectedSignals.screen.pixelRatio + 'x';
        document.getElementById('sigGpu').textContent = webgl.renderer;
        document.getElementById('sigCpu').textContent =
          (collectedSignals.hardwareConcurrency || 'N/A') + ' cores / ' + (deviceMemory ? deviceMemory + 'GB' : 'N/A');
        document.getElementById('sigCanvas').textContent = canvasHash;
        document.getElementById('sigAudio').textContent = audioHash;

        const canonical = JSON.stringify({
          p: collectedSignals.platform,
          v: collectedSignals.vendor,
          s: collectedSignals.screen,
          tz: collectedSignals.timezone,
          l: collectedSignals.language,
          hc: collectedSignals.hardwareConcurrency,
          dm: collectedSignals.deviceMemory,
          tp: collectedSignals.maxTouchPoints,
          cf: collectedSignals.canvasFingerprint,
          wv: collectedSignals.webglVendor,
          wr: collectedSignals.webglRenderer,
          af: collectedSignals.audioFingerprint,
        });

        computedHash = await sha256Hex(canonical);
        hashPreview.textContent = computedHash;
        copyHashBtn.disabled = false;

        if (!resolvedUid) {
          setRadar('err', 'Session Incomplete', 'Telegram User ID was not found inside WebApp context.');
          setStep2('err', 'UID missing');
          showStatus('err', 'Telegram User ID missing inside WebApp context.', 'invalid_init_data');
          return;
        }

        setRadar('idle', 'Shield Signature Ready', 'Tap below to bind this device securely and sync your bot status.');
        setStep2('idle', 'Ready to verify');
        verifyBtn.disabled = false;
        verifyBtn.textContent = 'Verify This Device';
      }

      verifyBtn.addEventListener('click', async function () {
        if (!computedHash || !resolvedUid) return;
        verifyBtn.disabled = true;
        verifyBtn.textContent = 'Verifying Signature...';
        setRadar('scanning', 'Verifying Integrity', 'Cross-checking initData HMAC-SHA256 & clone clusters.');
        setStep2('idle', 'Verifying...');
        statusPanel.className = 'status-panel';

        try {
          const numericUid = Math.trunc(Number(resolvedUid));
          const res = await fetch('/api/verify-device', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              uid: numericUid,
              user_id: numericUid,
              initData: tg.initData,
              device_hash: computedHash,
              signals: collectedSignals,
            }),
          });
          const data = await res.json().catch(function () { return {}; });
          const isVerifiedOk =
            res.ok &&
            Boolean(data.ok) &&
            (data.verified === true || data.device_verified === true);
          const statusCode = data.status || (isVerifiedOk ? 'verified' : 'invalid_init_data');

          if (typeof data.channel_verified === 'boolean') {
            setStep1(data.channel_verified, data.channel_verified ? 'Joined & synced' : 'Pending in bot');
          }

          if (!res.ok || !data.ok || !isVerifiedOk) {
            const isWarn = statusCode === 'flagged_clone';
            const errText = data.error || ('Request failed (HTTP ' + res.status + ').');
            const reasonSuffix =
              data.reason && typeof data.reason === 'string' && String(errText).indexOf(data.reason) === -1
                ? ' (' + data.reason + ')'
                : '';
            const fullMsg = 'HTTP ' + res.status + ': ' + errText + reasonSuffix;
            setRadar(
              isWarn ? 'warn' : 'err',
              statusCode === 'banned_device'
                ? 'Device Blocked'
                : statusCode === 'flagged_clone'
                  ? 'Duplicate Device Flagged'
                  : 'Verification Failed (HTTP ' + res.status + ')',
              fullMsg
            );
            setStep2(isWarn ? 'warn' : 'err', statusCode === 'banned_device' ? 'Blocked' : isWarn ? 'Flagged clone' : 'HTTP ' + res.status);
            showStatus(isWarn ? 'warn' : 'err', fullMsg, statusCode);
            verifyBtn.disabled = statusCode === 'banned_device';
            verifyBtn.textContent = statusCode === 'banned_device' ? 'Device Blocked' : 'Retry Verification';
            closeBtn.style.display = 'block';
            return;
          }

          const isCluster = Boolean(!data.ownerExempt && (data.isCluster || statusCode === 'flagged_clone'));
          setRadar(
            isCluster ? 'warn' : 'ok',
            isCluster ? 'Verified with Warning' : 'Device Shield Verified',
            data.message || 'Your bot status is now synced.'
          );
          setStep2(isCluster ? 'warn' : 'ok', isCluster ? 'Cluster noted' : 'Verified');
          showStatus(
            isCluster ? 'warn' : 'ok',
            data.message || 'Device verified! Return to the bot to claim your reward.',
            'verified'
          );
          verifyBtn.textContent = 'Device Verified';
          closeBtn.style.display = 'block';
        } catch (err) {
          setRadar('err', 'Connection Error', 'Could not reach the verification gateway.');
          setStep2('err', 'Network error');
          showStatus('err', 'Network error while verifying device. Please retry.');
          verifyBtn.disabled = false;
          verifyBtn.textContent = 'Retry Verification';
        }
      });

      closeBtn.addEventListener('click', function () {
        tg.close();
      });

      initSignals();
    })();
  </script>
</body>
</html>`;
}
