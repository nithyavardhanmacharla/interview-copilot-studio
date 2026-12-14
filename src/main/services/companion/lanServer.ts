import crypto from 'crypto'
import http from 'http'
import os from 'os'
import QRCode from 'qrcode'
import { WebSocket, WebSocketServer } from 'ws'
import type { CompanionSnapshot, CompanionStatus } from '../../../shared/types'

function getLocalIpv4Addresses(): string[] {
  const ifaces = os.networkInterfaces()
  const addrs: string[] = []
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        addrs.push(info.address)
      }
    }
  }
  return addrs.length > 0 ? addrs : ['127.0.0.1']
}

function generateSixDigitPin(): string {
  return String(crypto.randomInt(100000, 999999))
}

function buildMobileHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <title>Teleprompter Companion</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #090b10;
      color: #e6ebf5;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 10;
      background: rgba(13, 16, 24, 0.94);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid rgba(255,255,255,0.08);
      padding: 10px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .badge {
      font-size: 11px;
      font-weight: 600;
      padding: 3px 8px;
      border-radius: 999px;
      background: rgba(56, 189, 248, 0.14);
      color: #7dd3fc;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .status-dot {
      width: 8px; height: 8px; border-radius: 50%;
      display: inline-block; margin-right: 6px;
      background: #ef4444;
    }
    .status-dot.ok { background: #10b981; }
    main {
      flex: 1;
      padding: 14px;
      max-width: 820px;
      width: 100%;
      margin: 0 auto;
    }
    .pin-card {
      margin: 48px auto;
      max-width: 340px;
      background: #121622;
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 14px;
      padding: 20px;
      text-align: center;
    }
    input[type="text"] {
      width: 100%;
      padding: 12px;
      margin: 12px 0;
      border-radius: 10px;
      border: 1px solid rgba(255,255,255,0.15);
      background: #0b0e16;
      color: #fff;
      font-size: 20px;
      text-align: center;
      letter-spacing: 0.25em;
    }
    button {
      background: #2563eb;
      color: #fff;
      border: none;
      padding: 10px 16px;
      border-radius: 10px;
      font-weight: 600;
      font-size: 14px;
      cursor: pointer;
    }
    .question-box {
      background: rgba(59, 130, 246, 0.12);
      border: 1px solid rgba(96, 165, 250, 0.28);
      border-radius: 12px;
      padding: 10px 12px;
      font-size: 14px;
      color: #dbeafe;
      margin-bottom: 12px;
    }
    .answer-box {
      background: #111520;
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 14px;
      padding: 14px 16px;
      font-size: 16px;
      line-height: 1.55;
      margin-bottom: 14px;
    }
    .answer-box h1, .answer-box h2, .answer-box h3 {
      margin: 12px 0 6px;
      color: #93c5fd;
      font-size: 15px;
    }
    .answer-box pre {
      background: #080a0f;
      border: 1px solid rgba(255,255,255,0.1);
      border-radius: 10px;
      padding: 12px;
      overflow-x: auto;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 13px;
      line-height: 1.45;
      color: #e2e8f0;
    }
    .answer-box code {
      background: rgba(255,255,255,0.08);
      padding: 1px 5px;
      border-radius: 4px;
      font-family: ui-monospace, Consolas, monospace;
      font-size: 0.9em;
    }
    .answer-box pre code { background: none; padding: 0; }
    .answer-box ul { padding-left: 18px; margin: 6px 0; }
    .answer-box li { margin-bottom: 6px; }
    .transcript-box {
      background: #0d1018;
      border: 1px solid rgba(255,255,255,0.07);
      border-radius: 12px;
      padding: 10px 12px;
      font-size: 13px;
      color: #94a3b8;
      max-height: 240px;
      overflow-y: auto;
    }
    .t-row { margin-bottom: 6px; }
    .t-tag { font-weight: 700; margin-right: 6px; }
    .t-int { color: #38bdf8; }
    .t-you { color: #34d399; }
    .meta { font-size: 11px; color: #64748b; }
  </style>
</head>
<body>
  <header>
    <div style="display:flex;align-items:center;gap:8px;">
      <span id="dot" class="status-dot"></span>
      <strong style="font-size:14px;">Companion Teleprompter</strong>
      <span id="modeBadge" class="badge">waiting</span>
    </div>
    <span id="latencyMeta" class="meta">Disconnected</span>
  </header>
  <main>
    <div id="authView" class="pin-card" style="display:none;">
      <h3 style="margin-top:0;">Enter 6-Digit Pairing PIN</h3>
      <p style="font-size:13px;color:#94a3b8;">Shown in AudioDisplayHost Settings &rarr; Headless Companion</p>
      <input id="pinInput" type="text" maxlength="6" inputmode="numeric" placeholder="000000" />
      <button onclick="submitPin()">Connect</button>
      <p id="pinErr" style="color:#f87171;font-size:12px;min-height:18px;"></p>
    </div>
    <div id="liveView" style="display:none;">
      <div id="questionBox" class="question-box">Waiting for question...</div>
      <div id="answerBox" class="answer-box"><em>Live AI responses will stream here in real time.</em></div>
      <div class="transcript-box" id="transcriptBox"></div>
    </div>
  </main>
  <script>
    const params = new URLSearchParams(location.search);
    let pin = params.get('pin') || localStorage.getItem('adh_pin') || '';
    let ws = null;

    function escapeHtml(s) {
      return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    }

    function renderMiniMarkdown(md) {
      if (!md) return '<em>Waiting for response...</em>';
      const codeBlocks = [];
      let text = md.replace(/\`\`\`([\\w+-]*)\\n([\\s\\S]*?)\`\`\`/g, function(_, lang, code) {
        const idx = codeBlocks.length;
        codeBlocks.push('<pre><code>' + escapeHtml(code) + '</code></pre>');
        return '@@CODEBLOCK_' + idx + '@@';
      });
      text = escapeHtml(text);
      text = text.replace(/\`([^\`]+)\`/g, '<code>$1</code>');
      text = text.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
      text = text.replace(/^### (.+)$/gm, '<h3>$1</h3>');
      text = text.replace(/^## (.+)$/gm, '<h2>$1</h2>');
      text = text.replace(/^# (.+)$/gm, '<h1>$1</h1>');
      text = text.replace(/^[\\-\\*] (.+)$/gm, '<li>$1</li>');
      text = text.replace(/(<li>[\\s\\S]*?<\\/li>)/g, '<ul>$1</ul>').replace(/<\\/ul>\\s*<ul>/g, '');
      text = text.replace(/\\n/g, '<br/>');
      text = text.replace(/@@CODEBLOCK_(\\d+)@@/g, function(_, i) { return codeBlocks[Number(i)] || ''; });
      return text;
    }

    function showAuth(msg) {
      document.getElementById('authView').style.display = 'block';
      document.getElementById('liveView').style.display = 'none';
      document.getElementById('pinErr').textContent = msg || '';
    }

    function submitPin() {
      pin = document.getElementById('pinInput').value.trim();
      connectWs();
    }

    function connectWs() {
      if (!pin || pin.length !== 6) {
        showAuth('');
        return;
      }
      localStorage.setItem('adh_pin', pin);
      document.getElementById('authView').style.display = 'none';
      document.getElementById('liveView').style.display = 'block';

      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(proto + '://' + location.host + '/?pin=' + encodeURIComponent(pin));

      ws.onopen = () => {
        document.getElementById('dot').classList.add('ok');
        document.getElementById('latencyMeta').textContent = 'Connected';
      };

      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          document.getElementById('modeBadge').textContent = data.mode || 'live';
          document.getElementById('questionBox').textContent = data.question || 'Listening...';
          document.getElementById('answerBox').innerHTML = renderMiniMarkdown(data.answerMarkdown || '');
          const metaParts = [];
          if (data.isStreaming) metaParts.push('Streaming...');
          if (data.ttftMs) metaParts.push('TTFT ' + data.ttftMs + 'ms');
          if (data.sttLatencyMs) metaParts.push('STT ' + data.sttLatencyMs + 'ms');
          document.getElementById('latencyMeta').textContent = metaParts.join(' · ') || 'Synced';

          const tBox = document.getElementById('transcriptBox');
          const rows = (data.transcript || []).slice(-12);
          tBox.innerHTML = rows.map(r => {
            const cls = r.speaker === 'interviewer' ? 't-int' : 't-you';
            const tag = r.speaker === 'interviewer' ? '[Interviewer]' : '[You]';
            return '<div class="t-row"><span class="t-tag ' + cls + '">' + tag + '</span>' + escapeHtml(r.text) + '</div>';
          }).join('');
          tBox.scrollTop = tBox.scrollHeight;
        } catch {}
      };

      ws.onclose = (ev) => {
        document.getElementById('dot').classList.remove('ok');
        if (ev.code === 4001) {
          localStorage.removeItem('adh_pin');
          showAuth('Invalid PIN. Please re-enter.');
          return;
        }
        document.getElementById('latencyMeta').textContent = 'Reconnecting...';
        setTimeout(connectWs, 2000);
      };
    }

    if (pin && pin.length === 6) {
      connectWs();
    } else {
      showAuth('');
    }
  </script>
</body>
</html>`
}

export class LanCompanionServer {
  private server: http.Server | null = null
  private wss: WebSocketServer | null = null
  private clients = new Set<WebSocket>()
  private port = 45812
  private pin = generateSixDigitPin()
  private running = false
  private lastError: string | undefined
  private latestSnapshot: CompanionSnapshot = {
    mode: 'technical',
    question: '',
    answerMarkdown: '',
    isStreaming: false,
    transcript: []
  }

  async start(port: number): Promise<CompanionStatus> {
    if (this.running && this.port === port) {
      return this.getStatus()
    }
    await this.stop()

    this.port = port || 45812
    this.pin = generateSixDigitPin()
    this.lastError = undefined

    const html = buildMobileHtml()

    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        const reqUrl = new URL(req.url || '/', `http://localhost:${this.port}`)
        if (reqUrl.pathname === '/api/snapshot') {
          if (reqUrl.searchParams.get('pin') !== this.pin) {
            res.writeHead(401, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ error: 'Unauthorized' }))
            return
          }
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(this.latestSnapshot))
          return
        }

        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store'
        })
        res.end(html)
      })

      const wss = new WebSocketServer({ server })

      wss.on('connection', (ws, req) => {
        const reqUrl = new URL(req.url || '/', `http://localhost:${this.port}`)
        const clientPin = reqUrl.searchParams.get('pin')
        if (clientPin !== this.pin) {
          ws.close(4001, 'Invalid PIN')
          return
        }
        this.clients.add(ws)
        ws.send(JSON.stringify(this.latestSnapshot))
        ws.on('close', () => {
          this.clients.delete(ws)
        })
      })

      server.on('error', async (err) => {
        this.running = false
        this.lastError = err.message
        resolve(await this.getStatus())
      })

      server.listen(this.port, '0.0.0.0', async () => {
        this.server = server
        this.wss = wss
        this.running = true
        this.lastError = undefined
        resolve(await this.getStatus())
      })
    })
  }

  async stop(): Promise<CompanionStatus> {
    for (const client of this.clients) {
      try {
        client.close()
      } catch {
        // ignore
      }
    }
    this.clients.clear()

    if (this.wss) {
      await new Promise<void>((resolve) => {
        this.wss?.close(() => resolve())
      })
      this.wss = null
    }

    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server?.close(() => resolve())
      })
      this.server = null
    }

    this.running = false
    return this.getStatus()
  }

  regeneratePin(): string {
    this.pin = generateSixDigitPin()
    for (const client of this.clients) {
      try {
        client.close(4001, 'PIN rotated')
      } catch {
        // ignore
      }
    }
    this.clients.clear()
    return this.pin
  }

  hasClients(): boolean {
    return this.running && this.clients.size > 0
  }

  broadcastSnapshot(snapshot: CompanionSnapshot): void {
    this.latestSnapshot = snapshot
    if (!this.running || this.clients.size === 0) return
    const payload = JSON.stringify(snapshot)
    for (const client of this.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload)
      }
    }
  }

  async getStatus(): Promise<CompanionStatus> {
    const ips = getLocalIpv4Addresses()
    const urls = ips.map((ip) => `http://${ip}:${this.port}/?pin=${this.pin}`)
    const primaryUrl = urls[0] ?? `http://127.0.0.1:${this.port}/?pin=${this.pin}`
    let qrDataUrl = ''
    if (this.running) {
      try {
        qrDataUrl = await QRCode.toDataURL(primaryUrl, {
          width: 220,
          margin: 1,
          color: {
            dark: '#f8fafc',
            light: '#0f172a'
          }
        })
      } catch {
        qrDataUrl = ''
      }
    }

    return {
      running: this.running,
      port: this.port,
      pin: this.pin,
      urls,
      qrDataUrl,
      connectedClients: this.clients.size,
      error: this.lastError
    }
  }
}
