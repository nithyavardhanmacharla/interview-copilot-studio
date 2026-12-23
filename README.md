# InterviewCopilot Studio (`AudioDisplayHost`)

A cross-platform (Windows 10/11 primary) real-time AI meeting & interview assistant desktop application built with Electron, React, TypeScript, and Tailwind CSS. Features dual system + microphone audio capture (`System + Mic`, `System Only`, or `Mic Only`), Voice Activity Detection (VAD), pluggable & diarized speech-to-text, multimodal screen/code analysis, interactive **Mermaid block diagrams** and **KaTeX math formulas**, local OCR/spreadsheet/BM25 RAG, fast multi-provider LLM streaming (BYOK + offline Ollama), encrypted local vault storage, Windows capture-exclusion controls, and an interactive LAN mobile teleprompter remote.

---

## Install on Windows (Pre-Built Installer)

1. Go to the [**Latest Releases**](https://github.com/nithyavardhanmacharla/interview-copilot-studio/releases/latest) page.
2. Download the Windows x64 installer for the release you want to use.
3. Run the installer to install per-user into `%LOCALAPPDATA%\Programs\AudioDisplayHost` with Desktop & Start Menu shortcuts.
4. Open **Settings → AI & Keys** to configure your providers or select **Offline**.

---

## Changes in 1.1.3

**Start Groq during pauses** is on by default under Settings → Audio & Speech for Groq Whisper with automatic answers. Turning it off restores the usual wait before upload. The app uses the same transcription model, answer model, prompts, context, and answer length in either mode.

- When listening starts, an anonymous request can establish the Groq connection before speech ends. There is no background polling.
- For the question channel, the app can send the current clip to Groq Whisper during a pause. It retains the audio locally until the configured pause ends. If speech continues, the partial result is discarded. A cut-off clip or failed preview cannot redirect an unconfirmed question to another provider.
- In Live, a complete question ending in a question mark can start GPT-OSS 20B up to 210 ms before the pause ends. The answer is withheld from both Live and the companion until the turn is confirmed. A changed question, conversation, mode, attachment, settings or context invalidates the preview. Hold and mock interviews keep their normal behavior.
- Extra provider requests may be billed when you continue speaking. The saved pause length still controls when text appears. The timer is measured from the last detected speech frame to the first answer token, including the pause and provider latency. The first readable words can appear slightly later. Network load, longer questions and fallback attempts can increase latency.

## Changes in 1.1.2

- **Groq Whisper** (`whisper-large-v3-turbo`) and **GPT-OSS 20B** (`openai/gpt-oss-20b`) share one Groq key and are the defaults for new profiles. The old Groq Llama 3.3 selection migrates automatically. Choose **Instant** in Settings to apply the pair to another profile. With automatic fallback on, Groq sends screenshot questions to Qwen because GPT-OSS accepts text only.
- **Both** transcribes system audio and your microphone separately. System audio triggers automatic answers. Choose **Mic** to ask by voice, or **System** to leave the mic off. **Test mic** in Audio settings checks local signal strength for five seconds while listening is paused.
- **Focus** gives the answer more space. **Hold** keeps an answer visible while new speech collects below it. Press **Answer next** when ready. Use the arrows beside the question and tabs to expand long text and show the tools in short windows.
- The timer beside the input measures time from the last detected speech to the first answer text when available. For typed questions, it measures time from request to first text. Hover over the provider row for a breakdown.

## Changes in 1.1.1

- **Offline** uses loopback Ollama for answers and vision, and local Whisper for speech. Install both services separately and use local models. The app blocks remote provider fallback, redirects and update checks while Offline is active. A local server controls its own upstream connections. Use trusted services and leave the optional LAN companion off for single-device use.
- **Exit Offline** restores the previous provider pair. Earlier releases saved the Offline preset as an ordinary Ollama selection, so existing Ollama profiles start in Offline mode after the upgrade. Exit Offline if you previously paired Ollama with cloud speech.
- **Incognito** starts a separate session. Entering or leaving Incognito or Offline clears the active question, screenshots and transcript. Saved sessions remain in History. Pause cancels uncommitted speech. Wiping data cancels pending generation, transcription, imports and code execution.
- **Performance** improvements include ordered concurrent transcription, fewer provider checks, a reusable document search index and background vault writes. For automatic batch answers after silence, **End to end** measures the last voiced frame to the first answer token. Manual requests, live streams and forced chunk splits omit that measurement.
- **Run** executes snippets in local WebAssembly workers using CPython 3.12 and QuickJS, with a 3.5-second limit and optional stdin. Host files, network access, external packages and full Node.js APIs are unavailable. The JavaScript adapter supports console output, `readline()` and reading stdin via `require('fs').readFileSync(0, 'utf8')`.

## Key Features

- **Always-On-Top Transparent Overlay:** Frameless dark-glass teleprompter UI with organized tabs (**Live**, **Transcript**, **Resume**, **Mock**, **History**, **Settings**), always-ready question input bar, Stop/Clear controls, **TL;DR + bold Main Points** formatting, Focus/Max Answer space, adjustable opacity (`30%`–`100%`), font sizing, auto-scroll, and system tray controls.
- **Interactive Block Diagrams & Math Formulas:** Automatically renders **Mermaid SVG block diagrams** (System Design, architecture flows, plus 1-click **Add Diagram** refine) with pan/zoom and SVG copy, and renders equations/Big-O complexities cleanly via **KaTeX** (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`).
- **Streaming and provider choices** include GPT-OSS on Groq, Gemini, OpenAI, Anthropic, custom compatible APIs and local Ollama. The app rotates encrypted keys for the active model first on quota or connection problems.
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
- Node.js 24 and npm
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
npm test
npm run build
npx electron tests/electron-smoke.cjs
npx electron tests/reader-smoke.cjs
npm run package:win
```

The default Windows package command generates `dist/AudioDisplayHost Setup 1.1.3.exe`. Pass the path to a built `resources/app.asar` as the final argument of the Electron smoke test to check the packaged tabs and workers. It uses a temporary profile and synthetic settings.

---

## Privacy & Security

- The renderer uses Electron sandboxing, context isolation and a typed preload bridge. Node integration is disabled.
- Electron `safeStorage` seals API keys and the vault key. The encrypted vault in `%APPDATA%\AudioDisplayHost\studio-store.json` holds documents, sessions and custom API headers. Settings, including persona preferences and endpoint URLs, remain readable in this file. Keep credentials in key or header fields.
- If the OS key store is unavailable or an existing vault fails to open, the original file is preserved and new changes remain in memory. Restore access and restart to reopen it. Normal saves are grouped over 250 ms, with an immediate flush on wipe or normal shutdown. A crash can lose pending changes.
- Incognito skips session history. It does not prevent explicit document imports or sharing with configured providers and connected companion devices. Scanned document OCR uses the selected vision provider. Use Offline to restrict provider traffic to this computer.
