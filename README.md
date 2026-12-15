# InterviewCopilot Studio (`AudioDisplayHost`)

A cross-platform (Windows 10/11 primary) real-time AI meeting & interview assistant desktop application built with Electron, React, TypeScript, and Tailwind CSS. Features dual system + microphone audio capture (`System + Mic`, `System Only`, or `Mic Only`), Voice Activity Detection (VAD), pluggable & diarized speech-to-text, multimodal screen/code analysis, interactive **Mermaid block diagrams** and **KaTeX math formulas**, local OCR/spreadsheet/BM25 RAG, fast multi-provider LLM streaming (BYOK + offline Ollama), encrypted local vault storage, Windows capture-exclusion controls, and an interactive LAN mobile teleprompter remote.

---

## Install on Windows (Pre-Built Installer)

1. Go to the [**Latest Releases**](https://github.com/nithyavardhanmacharla/interview-copilot-studio/releases/latest) page.
2. Download **`AudioDisplayHost-Setup-1.1.0.exe`**.
3. Run the installer to install per-user into `%LOCALAPPDATA%\Programs\AudioDisplayHost` with Desktop & Start Menu shortcuts.
4. Open the app (or click the amber/settings prompt directly inside **Live**) to add your API keys (encrypted locally via OS `safeStorage`) or connect a local **Ollama** instance for 100% offline use.

---

## Key Features (`v1.1.0`)

- **Always-On-Top Transparent Overlay:** Frameless dark-glass teleprompter UI with organized tabs (**Live**, **Transcript**, **Resume**, **Mock**, **History**, **Settings**), always-ready question input bar, Stop/Clear controls, **TL;DR + bold Main Points** formatting, Focus/Max Answer space, adjustable opacity (`30%`–`100%`), font sizing, auto-scroll, and system tray controls.
- **Interactive Block Diagrams & Math Formulas:** Automatically renders **Mermaid SVG block diagrams** (System Design, architecture flows, plus 1-click **Add Diagram** refine) with pan/zoom and SVG copy, and renders equations/Big-O complexities cleanly via **KaTeX** (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`).
- **Low-Latency Streaming, Custom APIs & Multi-Key Rotation:** Turbo default (`gemini-3.5-flash-lite` + minimal thinking), latest non-deprecated OpenAI (`gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.2-sol`, `gpt-6.3-astra`, `gpt-5.6-luna`, `gpt-5.6-sol`), Custom/Any OpenAI or Anthropic-compatible APIs (DeepSeek, xAI Grok, Mistral, LM Studio, etc.), multi-key encrypted pools per provider with automatic `429`/quota/stall rotation on the active model first, and lazy local Ollama fallback.
- **Windows Capture Protection & Focus Controls:** Electron `setContentProtection` + native Win32 FFI (`koffi` -> `user32.dll`) for `WDA_EXCLUDEFROMCAPTURE` (`0x11`), `WS_EX_TOOLWINDOW` (hidden from taskbar/Alt+Tab), `WS_EX_NOACTIVATE` passive stealth lock, click-through ghost mode, and built-in **Stealth Diagnostics & Screen-Share Proof Test**.
- **Flexible Dual-Channel Audio + Diarization + Noise Filter:** Zero-virtual-cable Windows WASAPI system audio loopback (`[Interviewer]`) + microphone (`[You]`) with live mode switcher (`System + Mic`, `System Audio`, `Mic Only`), speaker diarization labels (`[Interviewer 1]`, `[Interviewer 2]` on Deepgram), clickable speaker relabeling, ambient noise duration filter, and live dB meters.
- **Pluggable STT Pipeline:** Groq Whisper (`whisper-large-v3-turbo`), OpenAI Audio (`gpt-transcribe`), Google Gemini Transcribe / Live WSS, Deepgram Streaming WebSocket (`nova-3`), Local OpenAI-compatible Whisper, plus Browser Web Speech fallback.
- **Multimodal Coding & Multi-Monitor Screen Analysis:** Monitor selector, **Fast (`1280px` JPEG)** vs **Crisp OCR (`2560px` PNG)** capture quality, interactive cursor-display region snipper (`Ctrl+Shift+S`), multi-screenshot queue (`Ctrl+Shift+Enter`), plus an isolated **Python / JavaScript / TypeScript** local snippet test runner inside code blocks.
- **Local OCR, Spreadsheets & Smarter RAG:** Parses PDFs (with automatic Vision OCR for scanned PDFs), DOCX, Excel/CSV spreadsheets (`.xlsx`, `.xls`, `.csv`), image resumes (`.png`, `.jpg`, `.webp`), Markdown, and TXT files locally using hybrid BM25 + stemming/synonyms + bigram matching + TF-IDF retrieval.
- **Encrypted Storage, Incognito Mode & Wipe Controls:** AES-256-GCM vault encryption (key sealed by OS DPAPI `safeStorage`) for saved resumes and interview history, **Incognito Mode** (`Don't Save History`), and 2-step **Wipe Local Data**.
- **Interactive LAN Wi-Fi Companion Remote:** Built-in HTTP + WebSocket companion server with 6-digit PIN & QR code to view live answers (including offline Mermaid diagrams & KaTeX math) and remotely trigger **Ask**, **Stop**, **Listen/Pause**, **Snip**, **Capture Screen**, modes, and refines from your phone.
- **Offline Diagnostics & Update Checker:** 1-click **Ollama / Local Whisper** readiness checker and **GitHub Releases** update checker in Settings.

---

## Global Keyboard Shortcuts (Configurable in Settings)

| Action | Default Shortcut |
| --- | --- |
| Hide / Show Overlay | `Ctrl+Shift+H` |
| Passive Stealth ↔ Interactive Mode | `Ctrl+Shift+I` |
| Toggle Click-Through (Ghost) Mode | `Ctrl+Shift+G` |
| Toggle Headless Phone-Only Mode | `Ctrl+Shift+0` |
| Start / Pause Live Listening | `Ctrl+Shift+L` |
| Force-Generate Answer Now | `Ctrl+Shift+Space` |
| Interactive Region Snip (Vision) | `Ctrl+Shift+S` |
| Full-Screen Capture & Analyze | `Ctrl+Shift+F` |
| Solve All Queued Screenshots | `Ctrl+Shift+Enter` |
| Clear Answer & Question Buffer | `Ctrl+Shift+X` |
| Scroll Answer Down / Up | `Ctrl+Shift+J` / `Ctrl+Shift+K` |
| Switch Mode (STAR / Tech / Code / Design) | `Ctrl+Shift+1` .. `4` |
| Refine Answer: Shorter Bullets | `Ctrl+Shift+E` |
| Increase / Decrease Opacity | `Ctrl+Shift+Up` / `Down` |
| Nudge Overlay Left / Right | `Ctrl+Shift+Left` / `Right` |

---

## Build from Source

### Prerequisites
- Node.js `>= 20` and npm
- Windows 10/11 (primary target for WASAPI loopback and Win32 window flags)

### Commands
```bash
git clone https://github.com/nithyavardhanmacharla/interview-copilot-studio.git
cd interview-copilot-studio
npm install
npm run dev
```

### Type-Check & Build Windows Installer
```bash
npm run typecheck
npm run build
npm run package:win
```

The NSIS installer is generated in `dist/AudioDisplayHost Setup 1.1.0.exe`.

---

## Privacy & Security

- `contextIsolation: true`, `nodeIntegration: false`, strict typed preload IPC bridge.
- All API keys and the local AES-256-GCM vault key are encrypted locally using Electron `safeStorage` (OS credential vault).
- All documents, transcripts, and interview sessions are stored locally in `%APPDATA%\AudioDisplayHost\studio-store.json` (or skipped in **Incognito Mode**).
