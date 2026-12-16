import crypto from 'crypto'
import { readFileSync } from 'fs'
import http from 'http'
import os from 'os'
import QRCode from 'qrcode'
import { WebSocket, WebSocketServer } from 'ws'
import type {
  CompanionRemoteCommand,
  CompanionSnapshot,
  CompanionStatus
} from '../../../shared/types'

const vendorAssetCache = new Map<string, Buffer>()

function readVendorAsset(modulePath: string): Buffer | null {
  const cached = vendorAssetCache.get(modulePath)
  if (cached) return cached
  try {
    const resolved = require.resolve(modulePath)
    const buf = readFileSync(resolved)
    vendorAssetCache.set(modulePath, buf)
    return buf
  } catch {
    return null
  }
}

const VALID_REMOTE_ACTIONS = new Set([
  'ask',
  'stop',
  'clear',
  'refine',
  'mode',
  'toggle-listen',
  'snip',
  'full-screen'
])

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
  <link rel="stylesheet" href="/vendor/katex.min.css" />
  <script defer src="/vendor/katex.min.js"></script>
  <script defer src="/vendor/auto-render.min.js"></script>
  <script defer src="/vendor/mermaid.min.js"></script>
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
      padding: 12px 14px 28px;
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
    .pin-input {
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
      padding: 8px 12px;
      border-radius: 9px;
      font-weight: 600;
      font-size: 12.5px;
      cursor: pointer;
    }
    .ctrl-panel {
      background: #10141f;
      border: 1px solid rgba(255,255,255,0.1);
      border-radius: 12px;
      padding: 10px;
      margin-bottom: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .btn-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .cbtn {
      background: rgba(255,255,255,0.08);
      color: #e2e8f0;
      border: 1px solid rgba(255,255,255,0.12);
      padding: 6px 10px;
      border-radius: 8px;
      font-size: 12px;
    }
    .cbtn:active { transform: scale(0.97); }
    .cbtn-sky { background: rgba(14,165,233,0.22); border-color: rgba(56,189,248,0.4); color: #e0f2fe; }
    .cbtn-green { background: rgba(16,185,129,0.2); border-color: rgba(52,211,153,0.4); color: #d1fae5; }
    .cbtn-red { background: rgba(244,63,94,0.2); border-color: rgba(251,113,133,0.4); color: #ffe4e6; }
    .ask-row {
      display: flex;
      gap: 6px;
    }
    .ask-input {
      flex: 1;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid rgba(255,255,255,0.15);
      background: #090c14;
      color: #f8fafc;
      font-size: 13px;
    }
    .question-box {
      background: rgba(59, 130, 246, 0.12);
      border: 1px solid rgba(96, 165, 250, 0.28);
      border-radius: 12px;
      padding: 10px 12px;
      font-size: 14px;
      color: #dbeafe;
      margin-bottom: 10px;
    }
    .answer-box {
      background: #111520;
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 14px;
      padding: 14px 16px;
      font-size: 16px;
      line-height: 1.55;
      margin-bottom: 12px;
    }
    .answer-box strong {
      color: #fcd34d;
      font-weight: 600;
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
    .answer-box .diagram-card {
      background: #080b12;
      border: 1px solid rgba(56,189,248,0.28);
      border-radius: 12px;
      padding: 10px;
      margin: 10px 0;
      overflow-x: auto;
    }
    .answer-box .diagram-card svg { max-width: 100%; height: auto; }
    .katex-display {
      overflow-x: auto;
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid rgba(56,189,248,0.22);
      background: rgba(15,23,42,0.7);
    }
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
      <strong style="font-size:14px;">Phone Companion</strong>
      <span id="modeBadge" class="badge">waiting</span>
    </div>
    <span id="latencyMeta" class="meta">Disconnected</span>
  </header>
  <main>
    <div id="authView" class="pin-card" style="display:none;">
      <h3 style="margin-top:0;">Enter 6-Digit Pairing PIN</h3>
      <p style="font-size:13px;color:#94a3b8;">Shown in AudioDisplayHost Settings &rarr; Phone &amp; Shortcuts</p>
      <input id="pinInput" class="pin-input" type="text" maxlength="6" inputmode="numeric" placeholder="000000" />
      <button onclick="submitPin()">Connect</button>
      <p id="pinErr" style="color:#f87171;font-size:12px;min-height:18px;"></p>
    </div>
    <div id="liveView" style="display:none;">
      <div class="ctrl-panel">
        <div class="ask-row">
          <input id="remoteAskInput" class="ask-input" type="text" placeholder="Type prompt or question for AI..." onkeydown="if(event.key==='Enter') sendCustomAsk()" />
          <button class="cbtn cbtn-sky" onclick="sendCustomAsk()">Ask</button>
        </div>
        <div class="btn-row">
          <button class="cbtn cbtn-green" onclick="sendCmd({action:'toggle-listen'})">Listen/Pause</button>
          <button class="cbtn cbtn-sky" onclick="sendCmd({action:'ask'})">Answer Last</button>
          <button class="cbtn cbtn-red" onclick="sendCmd({action:'stop'})">Stop</button>
          <button class="cbtn" onclick="sendCmd({action:'full-screen'})">Capture Screen</button>
          <button class="cbtn" onclick="sendCmd({action:'snip'})">Snip</button>
          <button class="cbtn" onclick="sendCmd({action:'clear'})">Clear</button>
        </div>
        <div class="btn-row">
          <button class="cbtn" onclick="sendCmd({action:'mode',mode:'behavioral'})">STAR</button>
          <button class="cbtn" onclick="sendCmd({action:'mode',mode:'technical'})">Tech</button>
          <button class="cbtn" onclick="sendCmd({action:'mode',mode:'coding'})">Code</button>
          <button class="cbtn" onclick="sendCmd({action:'mode',mode:'system-design'})">Design</button>
          <button class="cbtn" onclick="sendCmd({action:'refine',refineAction:'simple'})">Simpler</button>
          <button class="cbtn" onclick="sendCmd({action:'refine',refineAction:'shorter'})">Shorter</button>
          <button class="cbtn" onclick="sendCmd({action:'refine',refineAction:'deeper'})">Deeper</button>
          <button class="cbtn" onclick="sendCmd({action:'refine',refineAction:'add-code'})">+Code</button>
          <button class="cbtn" onclick="sendCmd({action:'refine',refineAction:'add-diagram'})">+Diagram</button>
        </div>
      </div>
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

    function sendCmd(payload) {
      if (!ws || ws.readyState !== 1) return;
      ws.send(JSON.stringify(Object.assign({ type: 'cmd' }, payload)));
      document.getElementById('latencyMeta').textContent = 'Sent: ' + payload.action;
    }

    function sendCustomAsk() {
      const inp = document.getElementById('remoteAskInput');
      const q = (inp.value || '').trim();
      if (!q) {
        sendCmd({ action: 'ask' });
        return;
      }
      inp.value = '';
      sendCmd({ action: 'ask', question: q });
    }

    let mermaidInited = false;
    function ensureMermaidInit() {
      if (mermaidInited || !window.mermaid) return false;
      window.mermaid.initialize({
        startOnLoad: false,
        suppressErrorRendering: true,
        securityLevel: 'strict',
        theme: 'dark',
        flowchart: { curve: 'basis', htmlLabels: false }
      });
      mermaidInited = true;
      return true;
    }

    function renderMiniMarkdown(md, isStreaming) {
      if (!md) return '<em>Waiting for response...</em>';
      const codeBlocks = [];
      const mathBlocks = [];
      let text = md.replace(/\`\`\`([\\w+-]*)\\n([\\s\\S]*?)\`\`\`/g, function(_, lang, code) {
        const idx = codeBlocks.length;
        const cleanLang = (lang || '').trim().toLowerCase();
        if (cleanLang === 'mermaid' && !isStreaming) {
          codeBlocks.push('<div class="diagram-card"><div class="mermaid-pending" data-mermaid="' + escapeHtml(code).replace(/"/g, '&quot;') + '"><pre><code>' + escapeHtml(code) + '</code></pre></div></div>');
        } else {
          codeBlocks.push('<pre><code>' + escapeHtml(code) + '</code></pre>');
        }
        return '@@CODEBLOCK_' + idx + '@@';
      });
      text = text.replace(/\\$\\$([\\s\\S]*?)\\$\\$|\\\\\\[([\\s\\S]*?)\\\\\\]/g, function(_, d1, d2) {
        const idx = mathBlocks.length;
        const inner = (d1 !== undefined ? d1 : d2) || '';
        mathBlocks.push('$$' + escapeHtml(inner) + '$$');
        return '@@MATHBLOCK_' + idx + '@@';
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
      text = text.replace(/@@MATHBLOCK_(\\d+)@@/g, function(_, i) { return mathBlocks[Number(i)] || ''; });
      text = text.replace(/@@CODEBLOCK_(\\d+)@@/g, function(_, i) { return codeBlocks[Number(i)] || ''; });
      return text;
    }

    async function enhanceAnswerVisuals(ansBox) {
      try {
        if (window.renderMathInElement) {
          window.renderMathInElement(ansBox, {
            delimiters: [
              { left: '$$', right: '$$', display: true },
              { left: '\\\\[', right: '\\\\]', display: true },
              { left: '$', right: '$', display: false },
              { left: '\\\\(', right: '\\\\)', display: false }
            ],
            throwOnError: false,
            strict: false
          });
        }
      } catch {}
      try {
        if (ensureMermaidInit()) {
          const pending = ansBox.querySelectorAll('.mermaid-pending');
          for (let i = 0; i < pending.length; i++) {
            const el = pending[i];
            const src = el.getAttribute('data-mermaid') || '';
            if (!src.trim()) continue;
            try {
              const id = 'mob_mmd_' + Date.now() + '_' + i;
              const out = await window.mermaid.render(id, src);
              el.innerHTML = out.svg;
            } catch {}
          }
        }
      } catch {}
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
          const ansEl = document.getElementById('answerBox');
          ansEl.innerHTML = renderMiniMarkdown(data.answerMarkdown || '', Boolean(data.isStreaming));
          void enhanceAnswerVisuals(ansEl);
          const metaParts = [];
          if (data.isStreaming) metaParts.push('Streaming...');
          if (data.ttftMs) metaParts.push('TTFT ' + data.ttftMs + 'ms');
          if (data.sttLatencyMs) metaParts.push('STT ' + data.sttLatencyMs + 'ms');
          document.getElementById('latencyMeta').textContent = metaParts.join(' · ') || 'Synced';

          const tBox = document.getElementById('transcriptBox');
          const rows = (data.transcript || []).slice(-12);
          tBox.innerHTML = rows.map(r => {
            const cls = r.speaker === 'interviewer' ? 't-int' : 't-you';
            const tag = r.speakerLabel ? '[' + escapeHtml(r.speakerLabel) + ']' : (r.speaker === 'interviewer' ? '[Interviewer]' : '[You]');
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
  private commandHandler?: (cmd: CompanionRemoteCommand) => void
  private latestSnapshot: CompanionSnapshot = {
    mode: 'technical',
    question: '',
    answerMarkdown: '',
    isStreaming: false,
    transcript: []
  }

  setCommandHandler(handler: (cmd: CompanionRemoteCommand) => void): void {
    this.commandHandler = handler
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
        if (reqUrl.pathname === '/vendor/mermaid.min.js') {
          const js = readVendorAsset('mermaid/dist/mermaid.min.js')
          if (!js) {
            res.writeHead(404)
            res.end()
            return
          }
          res.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'public, max-age=3600'
          })
          res.end(js)
          return
        }
        if (reqUrl.pathname === '/vendor/katex.min.js') {
          const js = readVendorAsset('katex/dist/katex.min.js')
          res.writeHead(js ? 200 : 404, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'public, max-age=3600'
          })
          res.end(js ?? '')
          return
        }
        if (reqUrl.pathname === '/vendor/auto-render.min.js') {
          const js = readVendorAsset('katex/dist/contrib/auto-render.min.js')
          res.writeHead(js ? 200 : 404, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'public, max-age=3600'
          })
          res.end(js ?? '')
          return
        }
        if (reqUrl.pathname === '/vendor/katex.min.css') {
          const css = readVendorAsset('katex/dist/katex.min.css')
          res.writeHead(css ? 200 : 404, {
            'Content-Type': 'text/css; charset=utf-8',
            'Cache-Control': 'public, max-age=3600'
          })
          res.end(css ?? '')
          return
        }
        if (reqUrl.pathname.startsWith('/vendor/fonts/')) {
          const fileName = reqUrl.pathname.slice('/vendor/fonts/'.length)
          if (/^[A-Za-z0-9_.-]+\.(woff2?|ttf)$/.test(fileName)) {
            const fontBuf = readVendorAsset(`katex/dist/fonts/${fileName}`)
            if (fontBuf) {
              res.writeHead(200, {
                'Content-Type': fileName.endsWith('.woff2') ? 'font/woff2' : 'application/octet-stream',
                'Cache-Control': 'public, max-age=86400'
              })
              res.end(fontBuf)
              return
            }
          }
          res.writeHead(404)
          res.end()
          return
        }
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

        ws.on('message', (rawMsg) => {
          try {
            const parsed = JSON.parse(rawMsg.toString()) as {
              type?: string
              action?: string
              refineAction?: CompanionRemoteCommand['refineAction']
              mode?: CompanionRemoteCommand['mode']
              question?: string
            }
            if (
              parsed.type === 'cmd' &&
              parsed.action &&
              VALID_REMOTE_ACTIONS.has(parsed.action)
            ) {
              this.commandHandler?.({
                action: parsed.action as CompanionRemoteCommand['action'],
                refineAction: parsed.refineAction,
                mode: parsed.mode,
                question: typeof parsed.question === 'string' ? parsed.question.slice(0, 2000) : undefined
              })
            }
          } catch {
            // ignore invalid remote payload
          }
        })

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
    const mergedSnapshot: CompanionSnapshot = {
      ...snapshot,
      transcript:
        snapshot.transcript.length > 0
          ? snapshot.transcript
          : this.latestSnapshot.transcript
    }
    this.latestSnapshot = mergedSnapshot
    if (!this.running || this.clients.size === 0) return
    const payload = JSON.stringify(mergedSnapshot)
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
