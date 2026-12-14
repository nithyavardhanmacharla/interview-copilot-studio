import React, { useEffect, useState } from 'react'
import {
  Activity,
  Camera,
  CheckCircle2,
  EyeOff,
  FlaskConical,
  KeyRound,
  Keyboard,
  MonitorSmartphone,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Volume2,
  Wifi,
  XCircle
} from 'lucide-react'
import {
  DEFAULT_HOTKEYS,
  HOTKEY_LABELS,
  LLM_PROVIDERS,
  SAMPLE_TEST_QUESTIONS,
  STT_MODEL_OPTIONS,
  STT_PROVIDERS
} from '../../../shared/constants'
import type {
  ApiKeysPayload,
  GeminiThinkingLevel,
  HotkeyAction,
  LLMProviderId,
  SelfCaptureProofResult,
  STTProviderId
} from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

type STTModelFieldKey =
  | 'groqModel'
  | 'openaiModel'
  | 'deepgramModel'
  | 'geminiTranscribeModel'
  | 'geminiLiveModel'

const STT_MODEL_FIELD_MAP: Record<
  Exclude<STTProviderId, 'web-speech' | 'local-whisper'>,
  STTModelFieldKey
> = {
  'groq-whisper': 'groqModel',
  'openai-whisper': 'openaiModel',
  deepgram: 'deepgramModel',
  'gemini-transcribe': 'geminiTranscribeModel',
  'gemini-live-transcribe': 'geminiLiveModel'
}

const KEY_FIELDS: { id: keyof ApiKeysPayload; label: string; placeholder: string }[] = [
  { id: 'gemini', label: 'Google Gemini API Key', placeholder: 'AIza...' },
  { id: 'groq', label: 'Groq API Key (LLM + Whisper)', placeholder: 'gsk_...' },
  { id: 'openai', label: 'OpenAI API Key (LLM + Whisper)', placeholder: 'sk-...' },
  { id: 'anthropic', label: 'Anthropic Claude API Key', placeholder: 'sk-ant-...' },
  { id: 'openrouter', label: 'OpenRouter API Key', placeholder: 'sk-or-...' },
  { id: 'deepgram', label: 'Deepgram API Key (Streaming STT)', placeholder: 'dg_...' }
]

function eventToAccelerator(e: React.KeyboardEvent): string | null {
  const mods: string[] = []
  if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')

  const key = e.key
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return null

  const keyMap: Record<string, string> = {
    ' ': 'Space',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Enter: 'Enter',
    Escape: 'Escape'
  }
  const normalizedKey = keyMap[key] || (key.length === 1 ? key.toUpperCase() : key)
  if (mods.length === 0) return null
  return [...mods, normalizedKey].join('+')
}

export const SettingsView: React.FC = () => {
  const settings = useAppStore((s) => s.settings)
  const keyStatuses = useAppStore((s) => s.keyStatuses)
  const stealthStatus = useAppStore((s) => s.stealthStatus)
  const companionStatus = useAppStore((s) => s.companionStatus)
  const hotkeyStatuses = useAppStore((s) => s.hotkeyStatuses)
  const audioLevels = useAppStore((s) => s.audioLevels)

  const saveSettings = useAppStore((s) => s.saveSettings)
  const saveApiKey = useAppStore((s) => s.saveApiKey)
  const refreshStealthStatus = useAppStore((s) => s.refreshStealthStatus)
  const setStealthStatus = useAppStore((s) => s.setStealthStatus)
  const setCompanionStatus = useAppStore((s) => s.setCompanionStatus)
  const setHotkeyStatuses = useAppStore((s) => s.setHotkeyStatuses)
  const triggerAnswer = useAppStore((s) => s.triggerAnswer)
  const setMode = useAppStore((s) => s.setMode)
  const setStatusNotice = useAppStore((s) => s.setStatusNotice)

  const [keyInputs, setKeyInputs] = useState<Partial<Record<keyof ApiKeysPayload, string>>>({})
  const [mics, setMics] = useState<{ deviceId: string; label: string }[]>([])
  const [ollamaModels, setOllamaModels] = useState<string[]>([])
  const [ollamaStatus, setOllamaStatus] = useState<string | null>(null)
  const [captureProof, setCaptureProof] = useState<SelfCaptureProofResult | null>(null)
  const [testingCapture, setTestingCapture] = useState(false)
  const [simLine, setSimLine] = useState('')
  const [rebindingAction, setRebindingAction] = useState<HotkeyAction | null>(null)

  useEffect(() => {
    void refreshStealthStatus()
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then((devices) => {
        const audioInputs = devices
          .filter((d) => d.kind === 'audioinput')
          .map((d, idx) => ({
            deviceId: d.deviceId || 'default',
            label: d.label || `Microphone ${idx + 1}`
          }))
        setMics(audioInputs)
      })
      .catch(() => {})
  }, [refreshStealthStatus])

  const encryptionAvailable = keyStatuses[0]?.encryptionAvailable ?? true
  const currentProviderMeta =
    LLM_PROVIDERS.find((p) => p.id === settings.llm.provider) ?? LLM_PROVIDERS[0]

  const modelOptions =
    settings.llm.provider === 'ollama' && ollamaModels.length > 0
      ? ollamaModels
      : currentProviderMeta.models

  const handleRefreshOllama = async (): Promise<void> => {
    setOllamaStatus('Fetching...')
    try {
      const tags = await window.copilotApi.getOllamaTags(settings.llm.ollamaBaseUrl)
      setOllamaModels(tags)
      setOllamaStatus(
        tags.length > 0 ? `Found ${tags.length} local model(s)` : 'Connected (0 models pulled)'
      )
      if (tags.length > 0 && !tags.includes(settings.llm.models.ollama)) {
        await saveSettings({
          ...settings,
          llm: {
            ...settings.llm,
            models: { ...settings.llm.models, ollama: tags[0] }
          }
        })
      }
    } catch (err) {
      setOllamaStatus(err instanceof Error ? err.message : 'Ollama unreachable')
    }
  }

  const handleRunCaptureProof = async (): Promise<void> => {
    setTestingCapture(true)
    try {
      const res = await window.copilotApi.runCaptureProof()
      setCaptureProof(res)
      setStealthStatus(res.stealthAfter)
    } finally {
      setTestingCapture(false)
    }
  }

  const handleToggleCompanion = async (): Promise<void> => {
    const next = companionStatus?.running
      ? await window.copilotApi.stopCompanion()
      : await window.copilotApi.startCompanion(settings.overlay.companionPort)
    setCompanionStatus(next)
  }

  const handleRebindKey = async (
    action: HotkeyAction,
    e: React.KeyboardEvent
  ): Promise<void> => {
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') {
      setRebindingAction(null)
      return
    }
    const accel = eventToAccelerator(e)
    if (!accel) return
    const nextHotkeys = { ...settings.hotkeys, [action]: accel }
    const statuses = await window.copilotApi.updateHotkeys(nextHotkeys)
    setHotkeyStatuses(statuses)
    useAppStore.setState((s) => ({
      settings: { ...s.settings, hotkeys: nextHotkeys }
    }))
    setRebindingAction(null)
  }

  const handleResetHotkeys = async (): Promise<void> => {
    const statuses = await window.copilotApi.updateHotkeys(DEFAULT_HOTKEYS)
    setHotkeyStatuses(statuses)
    await saveSettings({ ...settings, hotkeys: { ...DEFAULT_HOTKEYS } })
  }

  const FlagBadge: React.FC<{ ok: boolean; label: string; detail: string }> = ({
    ok,
    label,
    detail
  }) => (
    <div
      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 ${
        ok
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
          : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
      }`}
    >
      <div className="flex items-center gap-1.5">
        {ok ? (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
        ) : (
          <XCircle className="h-3.5 w-3.5 text-rose-400" />
        )}
        <span className="font-medium">{label}</span>
      </div>
      <span className="font-mono text-[10px] opacity-85">{detail}</span>
    </div>
  )

  return (
    <div className="h-full space-y-4 overflow-y-auto px-3.5 py-3 text-xs">
      {/* 1. Stealth Diagnostics & Self-Test Panel */}
      <section className="rounded-xl border border-emerald-500/25 bg-white/[0.03] p-3">
        <div className="mb-2.5 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            Stealth Diagnostics & Capture Exclusion (Win32)
          </h3>
          <button
            onClick={() => void refreshStealthStatus()}
            className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[10px] text-slate-200 hover:bg-white/20"
          >
            <RefreshCw className="h-3 w-3" /> Query OS
          </button>
        </div>

        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <FlagBadge
            ok={stealthStatus?.displayAffinity === 0x11}
            label="Capture Exclusion"
            detail={stealthStatus?.displayAffinityLabel ?? 'Checking...'}
          />
          <FlagBadge
            ok={Boolean(stealthStatus?.isToolWindow && stealthStatus?.isAppWindowRemoved)}
            label="Alt+Tab / Picker Hidden"
            detail={stealthStatus?.isToolWindow ? 'WS_EX_TOOLWINDOW' : 'Visible in Taskbar'}
          />
          <FlagBadge
            ok={Boolean(stealthStatus?.isNoActivate)}
            label="Non-Activating Lock"
            detail={stealthStatus?.isNoActivate ? 'WS_EX_NOACTIVATE' : 'Interactive Mode'}
          />
          <FlagBadge
            ok={Boolean(stealthStatus?.clickThroughEnabled || stealthStatus?.isExTransparent)}
            label="Click-Through Ghost"
            detail={
              stealthStatus?.clickThroughEnabled || stealthStatus?.isExTransparent
                ? 'Active'
                : 'Disabled'
            }
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-slate-950/70 px-2.5 py-1.5 text-[10.5px] text-slate-300">
          <span>
            HWND: <code className="font-mono text-sky-300">{stealthStatus?.hwndHex ?? '—'}</code> ·
            TopMost: <strong className="text-emerald-300">{stealthStatus?.isTopMost ? 'Yes' : 'No'}</strong>
          </span>
          <span>
            Passive Focus Steals:{' '}
            <strong
              className={
                (stealthStatus?.focusStealCount ?? 0) === 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }
            >
              {stealthStatus?.focusStealCount ?? 0}
            </strong>
          </span>
        </div>

        {/* Stealth Quick Controls */}
        <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px]">
          <label className="flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2.5 py-1.5">
            <span>Capture Protection</span>
            <input
              type="checkbox"
              checked={settings.overlay.contentProtection}
              onChange={async (e) => {
                const status = await window.copilotApi.setContentProtection(e.target.checked)
                setStealthStatus(status)
              }}
              className="accent-emerald-400"
            />
          </label>
          <label className="flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2.5 py-1.5">
            <span>Stealth Tray Hidden</span>
            <input
              type="checkbox"
              checked={stealthStatus?.trayHidden ?? settings.overlay.stealthTrayHidden}
              onChange={async (e) => {
                const status = await window.copilotApi.setTrayHidden(e.target.checked)
                setStealthStatus(status)
              }}
              className="accent-emerald-400"
            />
          </label>
          <label className="flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2.5 py-1.5">
            <span>Auto-Passive on Listen</span>
            <input
              type="checkbox"
              checked={settings.overlay.autoPassiveOnListen}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  overlay: { ...settings.overlay, autoPassiveOnListen: e.target.checked }
                })
              }
              className="accent-sky-400"
            />
          </label>
          <button
            onClick={async () => {
              const nextMode =
                stealthStatus?.interactionMode === 'passive' ? 'interactive' : 'passive'
              const status = await window.copilotApi.setInteractionMode(nextMode)
              setStealthStatus(status)
            }}
            className="rounded border border-amber-400/35 bg-amber-500/15 px-2.5 py-1.5 font-semibold text-amber-200 hover:bg-amber-500/25"
          >
            {stealthStatus?.interactionMode === 'passive'
              ? 'Switch to Interactive'
              : 'Lock Passive Stealth'}
          </button>
        </div>

        {/* Self-Capture Proof & Focus-Leak Test */}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            disabled={testingCapture}
            onClick={() => void handleRunCaptureProof()}
            className="flex items-center gap-1.5 rounded-md bg-sky-500/25 px-3 py-1.5 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/40 disabled:opacity-50"
          >
            <Camera className="h-3.5 w-3.5" />
            {testingCapture ? 'Capturing Desktop...' : 'Run Screen-Share Test'}
          </button>
          <button
            onClick={async () => {
              const status = await window.copilotApi.resetFocusCounter()
              setStealthStatus(status)
            }}
            className="flex items-center gap-1 rounded-md bg-white/10 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-white/20"
          >
            <RotateCcw className="h-3 w-3" /> Reset Focus Counter
          </button>
          <button
            onClick={() => void window.copilotApi.setHeadlessMode(true)}
            className="ml-auto flex items-center gap-1 rounded-md bg-purple-500/20 px-2.5 py-1.5 text-[11px] text-purple-200 hover:bg-purple-500/35"
          >
            <EyeOff className="h-3 w-3" /> Headless Mode (Ctrl+Shift+0)
          </button>
        </div>

        <p className="mt-1.5 text-[10px] text-slate-400">
          Focus-Leak Test: Reset counter, press <code className="font-mono text-sky-300">Ctrl+Shift+I</code> to lock Passive Stealth, press <code className="font-mono text-sky-300">Ctrl+Shift+J/K</code> or <code className="font-mono text-sky-300">Ctrl+Shift+1</code>, then unlock and verify Focus Steals stayed at 0.
        </p>

        {captureProof && (
          <div className="mt-2.5 rounded-lg border border-white/15 bg-slate-950/80 p-2">
            <div className="mb-1.5 flex items-center justify-between text-[10.5px]">
              <span className="font-semibold text-slate-200">
                Desktop Capture Proof ({new Date(captureProof.capturedAt).toLocaleTimeString()})
              </span>
              <span
                className={
                  captureProof.stealthAfter.displayAffinity === 0x11
                    ? 'font-semibold text-emerald-400'
                    : 'font-semibold text-amber-400'
                }
              >
                {captureProof.stealthAfter.displayAffinity === 0x11
                  ? 'Overlay Excluded (0x11 Verified)'
                  : `Affinity: ${captureProof.stealthAfter.displayAffinityLabel}`}
              </span>
            </div>
            <img
              src={captureProof.thumbnailDataUrl}
              alt="Screen-share proof thumbnail"
              className="max-h-40 w-full rounded border border-white/10 object-contain"
            />
          </div>
        )}
      </section>

      {/* 2. Headless Local Wi-Fi Phone Companion */}
      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
            <MonitorSmartphone className="h-4 w-4 text-sky-400" />
            Headless Local Wi-Fi Companion (Phone / Tablet)
          </h3>
          <span
            className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              companionStatus?.running
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            <Wifi className="h-3 w-3" />
            {companionStatus?.running
              ? `${companionStatus.connectedClients} device(s)`
              : 'Stopped'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="number"
            value={settings.overlay.companionPort}
            onChange={(e) =>
              void saveSettings({
                ...settings,
                overlay: {
                  ...settings.overlay,
                  companionPort: Number(e.target.value) || 45812
                }
              })
            }
            className="w-24 rounded border border-white/15 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100"
          />
          <button
            onClick={() => void handleToggleCompanion()}
            className={`rounded-md px-3 py-1 font-semibold ${
              companionStatus?.running
                ? 'bg-rose-500/25 text-rose-100 hover:bg-rose-500/35'
                : 'bg-emerald-500/25 text-emerald-100 hover:bg-emerald-500/35'
            }`}
          >
            {companionStatus?.running ? 'Stop Companion Server' : 'Start Companion Server'}
          </button>
          {companionStatus?.running && (
            <button
              onClick={async () => {
                const next = await window.copilotApi.rotateCompanionPin()
                setCompanionStatus(next)
              }}
              className="rounded-md bg-white/10 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/20"
            >
              Rotate PIN ({companionStatus.pin})
            </button>
          )}
        </div>

        {companionStatus?.error && (
          <p className="mt-1.5 text-[11px] text-rose-300">{companionStatus.error}</p>
        )}

        {companionStatus?.running && companionStatus.qrDataUrl && (
          <div className="mt-2.5 flex items-center gap-3 rounded-lg border border-white/10 bg-slate-950/75 p-2.5">
            <img
              src={companionStatus.qrDataUrl}
              alt="Companion QR Code"
              className="h-28 w-28 rounded border border-white/10"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-1 font-semibold text-sky-300">
                <QrCode className="h-3.5 w-3.5" /> Scan on Same Wi-Fi
              </div>
              <div className="font-mono text-[11px] text-slate-200">
                PIN: <strong className="text-emerald-300">{companionStatus.pin}</strong>
              </div>
              {companionStatus.urls.map((u) => (
                <div key={u} className="truncate font-mono text-[10px] text-slate-400">
                  {u}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 3. Diagnostics & Test Pipeline Simulator */}
      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-slate-100">
          <FlaskConical className="h-4 w-4 text-indigo-400" />
          Diagnostics & Pipeline Test Simulator
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {SAMPLE_TEST_QUESTIONS.map((sample) => (
            <button
              key={sample.label}
              onClick={() => {
                setMode(sample.mode)
                void triggerAnswer({ questionOverride: sample.question })
              }}
              className="rounded-md border border-indigo-400/30 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-100 hover:bg-indigo-500/30"
            >
              Test {sample.label}
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-1.5">
          <input
            type="text"
            value={simLine}
            onChange={(e) => setSimLine(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && simLine.trim()) {
                void triggerAnswer({ questionOverride: simLine })
              }
            }}
            placeholder="Simulated interviewer question to test RAG + LLM streaming..."
            className="flex-1 rounded border border-white/15 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-100 outline-none"
          />
          <button
            onClick={() => {
              if (simLine.trim()) {
                void triggerAnswer({ questionOverride: simLine })
              }
            }}
            className="rounded bg-sky-500/25 px-3 py-1 font-semibold text-sky-100 hover:bg-sky-500/40"
          >
            Run Test
          </button>
        </div>
      </section>

      {/* 4. LLM Router & Encrypted API Keys */}
      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
            <KeyRound className="h-4 w-4 text-amber-400" />
            LLM Provider & Encrypted Keys
          </h3>
          <span
            className={`text-[10px] font-semibold ${
              encryptionAvailable ? 'text-emerald-400' : 'text-amber-300'
            }`}
          >
            {encryptionAvailable
              ? 'OS safeStorage Active'
              : 'Warning: OS Encryption Unavailable (Base64 Fallback)'}
          </span>
        </div>

        {/* Latency vs Reasoning Speed Presets */}
        <div className="mb-2.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-white/10 bg-slate-950/60 p-2">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Speed Profile:
          </span>
          <button
            onClick={() =>
              void saveSettings({
                ...settings,
                audio: { ...settings.audio, silenceDurationMs: 850 },
                llm: {
                  ...settings.llm,
                  provider: 'gemini',
                  models: { ...settings.llm.models, gemini: 'gemini-3.5-flash-lite' },
                  geminiThinkingLevel: 'minimal',
                  maxTokens: 900
                }
              })
            }
            className="rounded bg-emerald-500/20 px-2 py-1 text-[10.5px] font-semibold text-emerald-200 hover:bg-emerald-500/35"
          >
            ⚡ Turbo (Minimal Thinking)
          </button>
          <button
            onClick={() =>
              void saveSettings({
                ...settings,
                audio: { ...settings.audio, silenceDurationMs: 950 },
                llm: {
                  ...settings.llm,
                  provider: 'gemini',
                  models: { ...settings.llm.models, gemini: 'gemini-4-hydrogen' },
                  geminiThinkingLevel: 'low',
                  maxTokens: 1400
                }
              })
            }
            className="rounded bg-sky-500/20 px-2 py-1 text-[10.5px] font-semibold text-sky-200 hover:bg-sky-500/35"
          >
            ⚖ Balanced (4 Hydrogen Low)
          </button>
          <button
            onClick={() =>
              void saveSettings({
                ...settings,
                llm: {
                  ...settings.llm,
                  provider: 'gemini',
                  models: { ...settings.llm.models, gemini: 'gemini-4-carbon' },
                  geminiThinkingLevel: 'high',
                  maxTokens: 2000
                }
              })
            }
            className="rounded bg-indigo-500/20 px-2 py-1 text-[10.5px] font-semibold text-indigo-200 hover:bg-indigo-500/35"
          >
            Deep Reasoning (4 Carbon)
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[10px] text-slate-400">Active LLM Provider</label>
            <select
              value={settings.llm.provider}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  llm: { ...settings.llm, provider: e.target.value as LLMProviderId }
                })
              }
              className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            >
              {LLM_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[10px] text-slate-400">Model</label>
            {settings.llm.provider === 'openrouter' ? (
              <input
                type="text"
                value={settings.llm.openrouterCustomModel}
                onChange={(e) =>
                  void saveSettings({
                    ...settings,
                    llm: { ...settings.llm, openrouterCustomModel: e.target.value }
                  })
                }
                placeholder="anthropic/claude-3.7-sonnet"
                className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
              />
            ) : (
              <select
                value={settings.llm.models[settings.llm.provider]}
                onChange={(e) =>
                  void saveSettings({
                    ...settings,
                    llm: {
                      ...settings.llm,
                      models: {
                        ...settings.llm.models,
                        [settings.llm.provider]: e.target.value
                      }
                    }
                  })
                }
                className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
              >
                {modelOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}
          </div>

          {settings.llm.provider === 'gemini' && (
            <div className="col-span-2">
              <label className="mb-1 block text-[10px] text-slate-400">
                Gemini Reasoning / Thinking Level (Gemini 4 & 3.x)
              </label>
              <select
                value={settings.llm.geminiThinkingLevel}
                onChange={(e) =>
                  void saveSettings({
                    ...settings,
                    llm: {
                      ...settings.llm,
                      geminiThinkingLevel: e.target.value as GeminiThinkingLevel
                    }
                  })
                }
                className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
              >
                <option value="minimal">Minimal — Near-Zero Thinking / Lowest Latency (3.5/3.6/3.1 Flash-Lite)</option>
                <option value="low">Low — Fast TTFT (Gemini 4 & 3.x)</option>
                <option value="medium">Medium — Balanced Speed & Depth</option>
                <option value="high">High — Deep Coding & System Design Reasoning</option>
                <option value="xhigh">XHigh — Maximum Reasoning (Hydrogen / Neon)</option>
              </select>
            </div>
          )}

          {settings.llm.provider === 'ollama' && (
            <div className="col-span-2 flex items-center gap-1.5">
              <input
                type="text"
                value={settings.llm.ollamaBaseUrl}
                onChange={(e) =>
                  void saveSettings({
                    ...settings,
                    llm: { ...settings.llm, ollamaBaseUrl: e.target.value }
                  })
                }
                className="flex-1 rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
              />
              <button
                onClick={() => void handleRefreshOllama()}
                className="rounded bg-emerald-500/25 px-2.5 py-1 text-[11px] font-semibold text-emerald-100"
              >
                Fetch /api/tags
              </button>
              {ollamaStatus && (
                <span className="text-[10px] text-slate-300">{ollamaStatus}</span>
              )}
            </div>
          )}
        </div>

        <label className="mt-2.5 flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2.5 py-1.5">
          <div>
            <div className="text-[11px] font-medium text-slate-200">
              Auto-Switch LLM Model / Provider on Failure
            </div>
            <div className="text-[9.5px] text-slate-400">
              Automatically falls back across same-provider models, other keyed providers, or local Ollama if rate-limited or unavailable
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.llm.autoFallback}
            onChange={(e) =>
              void saveSettings({
                ...settings,
                llm: { ...settings.llm, autoFallback: e.target.checked }
              })
            }
            className="ml-2 shrink-0 accent-sky-400"
          />
        </label>

        {/* API Key Storage List */}
        <div className="mt-3 space-y-1.5">
          {KEY_FIELDS.map((field) => {
            const st = keyStatuses.find((k) => k.provider === field.id)
            const draftVal = keyInputs[field.id] ?? ''
            return (
              <div key={field.id} className="flex items-center gap-1.5">
                <div className="w-44 shrink-0">
                  <div className="text-[10.5px] font-medium text-slate-200">{field.label}</div>
                  <div className="font-mono text-[9.5px] text-slate-400">
                    {st?.configured ? `Saved (${st.maskedPreview})` : 'Not set'}
                  </div>
                </div>
                <input
                  type="password"
                  value={draftVal}
                  onChange={(e) =>
                    setKeyInputs((prev) => ({ ...prev, [field.id]: e.target.value }))
                  }
                  placeholder={field.placeholder}
                  className="flex-1 rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none"
                />
                <button
                  onClick={async () => {
                    await saveApiKey(field.id, draftVal)
                    setKeyInputs((prev) => ({ ...prev, [field.id]: '' }))
                    setStatusNotice({
                      type: 'info',
                      text: draftVal.trim()
                        ? `${field.label} encrypted & saved.`
                        : `${field.label} cleared.`
                    })
                  }}
                  className="rounded bg-sky-500/25 px-2.5 py-1 text-[10.5px] font-semibold text-sky-100 hover:bg-sky-500/40"
                >
                  {draftVal.trim() ? 'Save' : 'Clear'}
                </button>
              </div>
            )
          })}
        </div>
      </section>

      {/* 5. Dual Audio, VAD & STT Pipeline */}
      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-slate-100">
          <Volume2 className="h-4 w-4 text-sky-400" />
          Dual Audio Capture, VAD & Speech-to-Text
        </h3>

        {/* Live Level Readouts */}
        <div className="mb-2.5 grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-slate-950/70 p-2">
          <div>
            <div className="mb-1 flex justify-between text-[10px] text-sky-300">
              <span>System Audio [Interviewer]</span>
              <span className="font-mono">{audioLevels.interviewerDb} dB</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-sky-400 transition-all duration-75"
                style={{
                  width: `${Math.max(0, Math.min(100, ((audioLevels.interviewerDb + 60) / 60) * 100))}%`
                }}
              />
            </div>
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[10px] text-emerald-300">
              <span>Microphone [You]</span>
              <span className="font-mono">{audioLevels.userDb} dB</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-emerald-400 transition-all duration-75"
                style={{
                  width: `${Math.max(0, Math.min(100, ((audioLevels.userDb + 60) / 60) * 100))}%`
                }}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="col-span-2">
            <label className="mb-1 block text-[10px] text-slate-400">STT Provider Engine</label>
            <select
              value={settings.stt.provider}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  stt: { ...settings.stt, provider: e.target.value as STTProviderId }
                })
              }
              className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            >
              {STT_PROVIDERS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[10px] text-slate-400">
              {STT_PROVIDERS.find((s) => s.id === settings.stt.provider)?.keyHint ??
                STT_PROVIDERS.find((s) => s.id === settings.stt.provider)?.description}
            </p>
          </div>

          {settings.stt.provider !== 'web-speech' &&
            settings.stt.provider !== 'local-whisper' && (() => {
              const sttId = settings.stt.provider as Exclude<
                STTProviderId,
                'web-speech' | 'local-whisper'
              >
              const fieldKey = STT_MODEL_FIELD_MAP[sttId]
              const models = STT_MODEL_OPTIONS[sttId]
              return (
                <>
                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">
                      Transcript Model
                    </label>
                    <select
                      value={settings.stt[fieldKey]}
                      onChange={(e) =>
                        void saveSettings({
                          ...settings,
                          stt: { ...settings.stt, [fieldKey]: e.target.value }
                        })
                      }
                      className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                    >
                      {models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] text-slate-400">
                      Language Hint (or auto)
                    </label>
                    <input
                      type="text"
                      value={settings.stt.language}
                      onChange={(e) =>
                        void saveSettings({
                          ...settings,
                          stt: { ...settings.stt, language: e.target.value }
                        })
                      }
                      placeholder="en (or auto)"
                      className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                    />
                  </div>
                </>
              )
            })()}

          {settings.stt.provider === 'local-whisper' && (
            <div className="col-span-2 grid grid-cols-2 gap-2">
              <input
                type="text"
                value={settings.stt.localWhisperUrl}
                onChange={(e) =>
                  void saveSettings({
                    ...settings,
                    stt: { ...settings.stt, localWhisperUrl: e.target.value }
                  })
                }
                placeholder="http://localhost:8000/v1/audio/transcriptions"
                className="rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px]"
              />
              <div>
                <input
                  type="text"
                  list="local-whisper-models"
                  value={settings.stt.localWhisperModel}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      stt: { ...settings.stt, localWhisperModel: e.target.value }
                    })
                  }
                  placeholder="Systran/faster-whisper-small"
                  className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px]"
                />
                <datalist id="local-whisper-models">
                  {STT_MODEL_OPTIONS['local-whisper'].map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
            </div>
          )}

          <div className="col-span-2">
            <label className="mb-1 block text-[10px] text-slate-400">Microphone Input Device</label>
            <select
              value={settings.audio.micDeviceId}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  audio: { ...settings.audio, micDeviceId: e.target.value }
                })
              }
              className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            >
              <option value="default">System Default Microphone</option>
              {mics.map((m) => (
                <option key={m.deviceId} value={m.deviceId}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2 py-1.5">
            <span>Capture System Loopback</span>
            <input
              type="checkbox"
              checked={settings.audio.captureSystemAudio}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  audio: { ...settings.audio, captureSystemAudio: e.target.checked }
                })
              }
              className="accent-sky-400"
            />
          </label>
          <label className="flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2 py-1.5">
            <span>Capture Microphone</span>
            <input
              type="checkbox"
              checked={settings.audio.captureMicrophone}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  audio: { ...settings.audio, captureMicrophone: e.target.checked }
                })
              }
              className="accent-emerald-400"
            />
          </label>

          <label className="flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2 py-1.5">
            <span>Auto-Trigger on Question</span>
            <input
              type="checkbox"
              checked={settings.audio.autoTriggerAnswer}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  audio: { ...settings.audio, autoTriggerAnswer: e.target.checked }
                })
              }
              className="accent-sky-400"
            />
          </label>
          <label className="flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2 py-1.5">
            <span>Fast LLM Question Filter</span>
            <input
              type="checkbox"
              checked={settings.audio.autoQuestionLlmCheck}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  audio: { ...settings.audio, autoQuestionLlmCheck: e.target.checked }
                })
              }
              className="accent-sky-400"
            />
          </label>
          <label className="col-span-2 flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2 py-1.5">
            <div>
              <div className="text-[11px] text-slate-200">
                Auto-Switch STT Model / Engine on Failure
              </div>
              <div className="text-[9.5px] text-slate-400">
                Rotates backup STT models (including Gemini Live → Batch Whisper) automatically on errors or disconnects
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.stt.autoFallback}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  stt: { ...settings.stt, autoFallback: e.target.checked }
                })
              }
              className="ml-2 shrink-0 accent-sky-400"
            />
          </label>

          <div>
            <label className="mb-1 flex justify-between text-[10px] text-slate-400">
              <span>VAD Threshold</span>
              <span className="font-mono">{settings.audio.vadThresholdDb} dB</span>
            </label>
            <input
              type="range"
              min={-60}
              max={-15}
              step={1}
              value={settings.audio.vadThresholdDb}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  audio: { ...settings.audio, vadThresholdDb: Number(e.target.value) }
                })
              }
              className="w-full accent-sky-400"
            />
          </div>

          <div>
            <label className="mb-1 flex justify-between text-[10px] text-slate-400">
              <span>Silence Pause Segment</span>
              <span className="font-mono">{settings.audio.silenceDurationMs} ms</span>
            </label>
            <input
              type="range"
              min={500}
              max={3000}
              step={50}
              value={settings.audio.silenceDurationMs}
              onChange={(e) =>
                void saveSettings({
                  ...settings,
                  audio: { ...settings.audio, silenceDurationMs: Number(e.target.value) }
                })
              }
              className="w-full accent-sky-400"
            />
          </div>
        </div>
      </section>

      {/* 6. Global Keyboard Shortcuts */}
      <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
            <Keyboard className="h-4 w-4 text-sky-400" />
            Global Keyboard Shortcuts
          </h3>
          <button
            onClick={() => void handleResetHotkeys()}
            className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[10px] text-slate-200 hover:bg-white/20"
          >
            <Activity className="h-3 w-3" /> Reset Defaults
          </button>
        </div>

        <div className="space-y-1">
          {(Object.keys(HOTKEY_LABELS) as HotkeyAction[]).map((action) => {
            const info = HOTKEY_LABELS[action]
            const status = hotkeyStatuses[action]
            const isRebinding = rebindingAction === action
            return (
              <div
                key={action}
                className="flex items-center justify-between gap-2 rounded border border-white/10 bg-slate-950/60 px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="truncate text-[11px] text-slate-200">{info.label}</div>
                  {status && !status.registered && (
                    <div className="text-[9.5px] text-rose-400">{status.error}</div>
                  )}
                </div>
                <button
                  onClick={() => setRebindingAction(action)}
                  onKeyDown={(e) => {
                    if (isRebinding) void handleRebindKey(action, e)
                  }}
                  className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] ${
                    isRebinding
                      ? 'animate-pulse border-amber-400 bg-amber-500/20 text-amber-100'
                      : status?.registered === false
                        ? 'border-rose-400/40 bg-rose-500/15 text-rose-200'
                        : 'border-white/15 bg-white/5 text-sky-300 hover:border-sky-400/50'
                  }`}
                >
                  {isRebinding
                    ? 'Press keys (Esc cancel)...'
                    : settings.hotkeys[action] || 'Unset'}
                </button>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
