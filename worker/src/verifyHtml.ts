/**
 * Standalone Dark Fintech Device Fingerprinting Verification Mini App
 * Served directly from the Cloudflare Worker at GET /verify?uid=...
 *
 * STRICT TELEGRAM MINI APP GATE:
 * - Verifies `window.Telegram?.WebApp?.initData` is present and non-empty.
 * - If opened outside Telegram in a normal browser, renders a clean locked screen
 *   ("Open inside Loot Factory Telegram Mini App") and blocks submission.
 * - Inside Telegram, collects hardware/browser/canvas signals, computes SHA-256
 *   `device_hash` via Web Crypto API, displays a copyable hash readout, and POSTs
 *   to `/api/verify-device` with cryptographic `initData` for HMAC-SHA256 validation.
 */
export function renderVerifyAppHtml(initialUid: string): string {
  const safeInitialUid = initialUid.replace(/[^0-9]/g, '');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>Loot Factory — Device Verification</title>
  <script src="https://telegram.org/js/telegram-web-app.js"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #080C14;
      --surface: #0F1522;
      --surface-elevated: #141C2E;
      --border: rgba(148, 163, 184, 0.14);
      --text: #F8FAFC;
      --muted: #94A3B8;
      --emerald: #10B981;
      --emerald-dim: rgba(16, 185, 129, 0.12);
      --amber: #F59E0B;
      --amber-dim: rgba(245, 158, 11, 0.12);
      --crimson: #EF4444;
      --crimson-dim: rgba(239, 68, 68, 0.12);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 20px 16px;
      -webkit-font-smoothing: antialiased;
    }
    .shell {
      width: 100%;
      max-width: 440px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
    }
    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 20px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--border);
    }
    .brand-title {
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 18px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .uid-meta {
      font-family: 'JetBrains Mono', monospace;
      font-size: 12px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    h1 {
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: -0.02em;
      line-height: 1.25;
      margin-bottom: 8px;
    }
    .subtitle {
      font-size: 14px;
      line-height: 1.55;
      color: var(--muted);
      margin-bottom: 20px;
    }
    .lock-panel {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 22px 18px;
      text-align: center;
    }
    .lock-icon {
      width: 44px;
      height: 44px;
      margin: 0 auto 14px;
      border-radius: 12px;
      background: var(--crimson-dim);
      border: 1px solid rgba(239, 68, 68, 0.28);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #FCA5A5;
    }
    .lock-title {
      font-family: 'Plus Jakarta Sans', sans-serif;
      font-size: 17px;
      font-weight: 700;
      color: var(--text);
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
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
      line-height: 1.6;
    }
    .signal-table {
      width: 100%;
      margin-bottom: 16px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }
    .signal-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--border);
      font-size: 12.5px;
    }
    .signal-row:last-child { border-bottom: none; }
    .signal-key { color: var(--muted); white-space: nowrap; }
    .signal-val {
      font-family: 'JetBrains Mono', monospace;
      color: var(--text);
      text-align: right;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 220px;
      font-variant-numeric: tabular-nums;
    }
    .hash-box {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 12px 14px;
      margin-bottom: 18px;
    }
    .hash-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 8px;
    }
    .hash-label {
      font-size: 11.5px;
      color: var(--muted);
    }
    .copy-btn {
      background: var(--surface-elevated);
      border: 1px solid var(--border);
      color: var(--text);
      font-family: 'DM Sans', sans-serif;
      font-size: 11.5px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 7px;
      cursor: pointer;
    }
    .hash-code {
      font-family: 'JetBrains Mono', monospace;
      font-size: 12px;
      color: #E2E8F0;
      word-break: break-all;
      line-height: 1.5;
      user-select: all;
    }
    .status-panel {
      display: none;
      border-radius: 12px;
      padding: 14px 16px;
      margin-bottom: 16px;
      font-size: 13.5px;
      line-height: 1.5;
      border: 1px solid transparent;
    }
    .status-panel.visible { display: block; }
    .status-panel.ok { background: var(--emerald-dim); border-color: rgba(16,185,129,0.3); color: #A7F3D0; }
    .status-panel.warn { background: var(--amber-dim); border-color: rgba(245,158,11,0.3); color: #FDE68A; }
    .status-panel.err { background: var(--crimson-dim); border-color: rgba(239,68,68,0.3); color: #FECACA; }
    .btn {
      width: 100%;
      min-height: 48px;
      border: none;
      border-radius: 12px;
      font-family: 'DM Sans', sans-serif;
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
      transition: transform 0.14s ease, opacity 0.14s ease;
    }
    .btn:active { transform: scale(0.985); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary {
      background: var(--emerald);
      color: #052E1F;
    }
    .btn-secondary {
      margin-top: 10px;
      background: var(--surface-elevated);
      color: var(--text);
      border: 1px solid var(--border);
      display: none;
    }
    .foot-note {
      margin-top: 16px;
      font-size: 12px;
      color: var(--muted);
      text-align: center;
      line-height: 1.45;
    }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <main class="shell">
    <div class="brand-row">
      <span class="brand-title">Loot Factory</span>
      <span class="uid-meta" id="uidDisplay">Telegram Shield</span>
    </div>

    <!-- Locked Gate for Normal Browsers Outside Telegram Mini App -->
    <section id="lockedGate" class="lock-panel hidden">
      <div class="lock-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
        </svg>
      </div>
      <div class="lock-title">Open inside Loot Factory Telegram Mini App</div>
      <p class="lock-copy">
        Direct browser access is blocked. Device verification requires a cryptographically signed Telegram Mini App session.
      </p>
      <div class="lock-steps">
        1. Open the <strong>Loot Factory</strong> bot inside Telegram.<br/>
        2. Tap <strong>Verify</strong> on the bottom keyboard.<br/>
        3. Tap <strong>Open Device Verification</strong> to launch this Mini App natively.
      </div>
    </section>

    <!-- Active Telegram Mini App Verification Flow -->
    <section id="verifyApp" class="hidden">
      <h1>Device Integrity Check</h1>
      <p class="subtitle">
        One-tap cryptographic hardware check to unlock signup rewards and protect the payout pool from multi-account abuse.
      </p>

      <div class="signal-table">
        <div class="signal-row"><span class="signal-key">Platform</span><span class="signal-val" id="sigPlatform">Scanning...</span></div>
        <div class="signal-row"><span class="signal-key">Display</span><span class="signal-val" id="sigScreen">Scanning...</span></div>
        <div class="signal-row"><span class="signal-key">Timezone</span><span class="signal-val" id="sigTz">Scanning...</span></div>
        <div class="signal-row"><span class="signal-key">CPU Cores</span><span class="signal-val" id="sigCores">Scanning...</span></div>
        <div class="signal-row"><span class="signal-key">Canvas Render</span><span class="signal-val" id="sigCanvas">Computing...</span></div>
      </div>

      <div class="hash-box">
        <div class="hash-head">
          <span class="hash-label">SHA-256 Device Hash</span>
          <button type="button" class="copy-btn" id="copyHashBtn">Copy Hash</button>
        </div>
        <div class="hash-code" id="hashPreview">Generating hardware signature...</div>
      </div>

      <div class="status-panel" id="statusPanel"></div>

      <button class="btn btn-primary" id="verifyBtn" disabled>Verify This Device</button>
      <button class="btn btn-secondary" id="closeBtn">Return to Loot Factory Bot</button>

      <p class="foot-note">
        Verified against Telegram initData HMAC-SHA256 &amp; hardware cluster records.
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

      const verifyBtn = document.getElementById('verifyBtn');
      const closeBtn = document.getElementById('closeBtn');
      const copyHashBtn = document.getElementById('copyHashBtn');
      const statusPanel = document.getElementById('statusPanel');
      const hashPreview = document.getElementById('hashPreview');

      uidEl.textContent = resolvedUid ? ('UID ' + resolvedUid) : 'UID Missing';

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
          ctx.fillText('LootFactory::Integrity#9.4', 10, 12);
          ctx.strokeStyle = '#38BDF8';
          ctx.beginPath();
          ctx.arc(195, 30, 16, 0, Math.PI * 1.65);
          ctx.stroke();
          return canvas.toDataURL();
        } catch (e) {
          return 'canvas-blocked';
        }
      }

      async function sha256Hex(str) {
        const bytes = new TextEncoder().encode(str);
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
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

      function showStatus(kind, message) {
        statusPanel.className = 'status-panel visible ' + kind;
        statusPanel.textContent = message;
      }

      async function initSignals() {
        const canvasRaw = getCanvasFingerprint();
        const canvasHash = (await sha256Hex(canvasRaw)).slice(0, 16);

        collectedSignals = {
          userAgent: navigator.userAgent || '',
          platform: navigator.platform || 'unknown',
          screen: {
            width: window.screen ? window.screen.width : 0,
            height: window.screen ? window.screen.height : 0,
            colorDepth: window.screen ? window.screen.colorDepth : 0,
            pixelRatio: window.devicePixelRatio || 1,
          },
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          language: navigator.language || 'en',
          hardwareConcurrency: navigator.hardwareConcurrency || 0,
          maxTouchPoints: navigator.maxTouchPoints || 0,
          canvasFingerprint: canvasHash,
        };

        document.getElementById('sigPlatform').textContent = collectedSignals.platform;
        document.getElementById('sigScreen').textContent =
          collectedSignals.screen.width + 'x' + collectedSignals.screen.height + ' @' + collectedSignals.screen.pixelRatio + 'x';
        document.getElementById('sigTz').textContent = collectedSignals.timezone;
        document.getElementById('sigCores').textContent = String(collectedSignals.hardwareConcurrency || 'N/A');
        document.getElementById('sigCanvas').textContent = canvasHash;

        const canonical = JSON.stringify({
          p: collectedSignals.platform,
          s: collectedSignals.screen,
          tz: collectedSignals.timezone,
          l: collectedSignals.language,
          hc: collectedSignals.hardwareConcurrency,
          tp: collectedSignals.maxTouchPoints,
          cf: collectedSignals.canvasFingerprint,
        });

        computedHash = await sha256Hex(canonical);
        hashPreview.textContent = computedHash;

        if (!resolvedUid) {
          showStatus('err', 'Telegram User ID missing inside WebApp context.');
          return;
        }
        verifyBtn.disabled = false;
      }

      verifyBtn.addEventListener('click', async function () {
        if (!computedHash || !resolvedUid) return;
        verifyBtn.disabled = true;
        verifyBtn.textContent = 'Verifying Signature...';

        try {
          const res = await fetch('/api/verify-device', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              uid: Number(resolvedUid),
              initData: tg.initData,
              device_hash: computedHash,
              signals: collectedSignals,
            }),
          });
          const data = await res.json();

          if (!res.ok || !data.ok) {
            showStatus('err', data.error || 'Verification failed.');
            verifyBtn.disabled = false;
            verifyBtn.textContent = 'Retry Verification';
            return;
          }

          if (data.isCluster) {
            showStatus(
              'warn',
              data.message || 'Device verified. Multi-account cluster noted (' + data.accountCount + ' linked accounts).'
            );
          } else {
            showStatus('ok', data.message || 'Device verified! Return to the bot to claim your reward.');
          }
          verifyBtn.textContent = 'Device Verified';
          closeBtn.style.display = 'block';
        } catch (err) {
          showStatus('err', 'Network error while verifying device.');
          verifyBtn.disabled = false;
          verifyBtn.textContent = 'Verify This Device';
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
