# InterviewCopilot Studio (`AudioDisplayHost`)

A cross-platform (Windows 10/11 primary) real-time AI meeting & interview assistant desktop application built with Electron, React, TypeScript, and Tailwind CSS. Features dual system + microphone audio capture, Voice Activity Detection (VAD), pluggable speech-to-text, multimodal screen/code analysis, local BM25/TF-IDF RAG, multi-provider LLM streaming (BYOK + offline Ollama), Windows capture-exclusion controls, and a LAN mobile teleprompter companion.

---

## Install on Windows (Pre-Built Installer)

1. Go to the [**Latest Releases**](https://github.com/nithyavardhanmacharla/interview-copilot-studio/releases/latest) page.
2. Download **`AudioDisplayHost-Setup-1.0.0.exe`**.
3. Run the installer to install per-user into `%LOCALAPPDATA%\Programs\AudioDisplayHost` with Desktop & Start Menu shortcuts.
4. Open **Settings** inside the app to add your API keys (encrypted locally via OS `safeStorage`) or connect a local **Ollama** instance for 100% offline use.

---

## Key Features

- **Always-On-Top Transparent Overlay:** Frameless dark-glass teleprompter UI with compact bar mode, adjustable opacity (`30%`–`100%`), font sizing, auto-scroll, and system tray controls.
- **Windows Capture Protection & Focus Controls:** Uses Electron `setContentProtection` + native Win32 FFI (`koffi` -> `user32.dll`) for `WDA_EXCLUDEFROMCAPTURE` (`0x11`), `WS_EX_TOOLWINDOW` (hidden from taskbar/Alt+Tab), `WS_EX_NOACTIVATE` passive stealth mode, click-through ghost mode, and built-in **Stealth Diagnostics** (live OS flag readout + screen-share self-test).
- **Dual-Channel Audio + VAD:** Zero-virtual-cable Windows WASAPI system audio loopback (`[Interviewer]`) + microphone (`[You]`), live dB meters, pre-roll WAV segmentation, and auto-question detection.
- **Pluggable STT Pipeline:** Groq Whisper (`whisper-large-v3-turbo`), OpenAI Whisper (`whisper-1`), Deepgram Streaming WebSocket (`nova-3`), Local OpenAI-compatible Whisper (`faster-whisper-server` / `whisper.cpp`), plus Browser Web Speech fallback.
- **Multimodal Coding & Screen Analysis:** Full-screen capture, interactive frozen-screen region snipper (`Ctrl+Shift+S`), and multi-screenshot queue (`Ctrl+Shift+Enter`).
- **Multi-Provider LLM Streaming:** Google Gemini (`gemini-4-hydrogen`, `gemini-4-argon`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.8-flash`, `gemini-3.5-flash-lite`, etc. with configurable `thinkingLevel`), Groq, OpenAI, Anthropic Claude, OpenRouter, and Local Ollama (`/api/tags` + vision models).
- **Local Personal Context & RAG:** Parse local PDF, DOCX, Markdown, and TXT files (Resume, JD, Project Notes) with overlapping chunking and hybrid BM25 + TF-IDF retrieval (optional Ollama embeddings).
- **Interview Modes & Post-Call Debrief:** Behavioral (STAR), Technical, Coding/DSA, System Design, Solo Mock Practice (with optional TTS), one-click refinements (`Shorter`, `Go Deeper`, `Give Example`, `Explain Simply`, `Add Code`), session history, and Markdown export.
- **Headless LAN Wi-Fi Companion:** Built-in local HTTP + WebSocket server with 6-digit PIN and scannable QR code to mirror live answers on a phone or tablet.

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

The NSIS installer is generated in `dist/AudioDisplayHost Setup 1.0.0.exe`.

---

## Privacy & Security

- `contextIsolation: true`, `nodeIntegration: false`, strict typed preload IPC bridge.
- All API keys are encrypted locally using Electron `safeStorage` (OS credential vault).
- All documents, transcripts, and interview sessions are stored locally in `%APPDATA%\AudioDisplayHost\studio-store.json`.
