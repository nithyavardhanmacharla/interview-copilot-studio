import React, { useEffect, useState } from 'react'
import {
  Activity,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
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
  DisplayInfo,
  GeminiThinkingLevel,
  HotkeyAction,
  LLMProviderId,
  OfflineReadinessResult,
  SelfCaptureProofResult,
  STTProviderId,
  UpdateCheckResult
} from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { AudioModeSelector } from './AudioModeSelector'

type SettingsSectionTab = 'ai' | 'audio' | 'stealth' | 'shortcuts'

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

const KEY_FIELDS: { id: keyof ApiKeysPayload; label: string; placeholder: string; note: string }[] = [
  { id: 'gemini', label: 'Google Gemini', placeholder: 'AIza...', note: 'Primary AI + Gemini Transcribe' },
  { id: 'groq', label: 'Groq Cloud', placeholder: 'gsk_...', note: 'Ultra-fast AI + Whisper STT' },
  { id: 'openai', label: 'OpenAI', placeholder: 'sk-...', note: 'GPT-4o + Whisper STT' },
  { id: 'anthropic', label: 'Anthropic Claude', placeholder: 'sk-ant-...', note: 'Claude Sonnet / Haiku' },
  { id: 'openrouter', label: 'OpenRouter', placeholder: 'sk-or-...', note: 'Multi-model gateway' },
  { id: 'deepgram', label: 'Deepgram', placeholder: 'dg_...', note: 'Live streaming STT' }
]

const HOTKEY_GROUPS: { title: string; category: string }[] = [
  { title: 'Overlay & Window', category: 'Overlay & Stealth' },
  { title: 'Capture & AI', category: 'Capture & AI' },
  { title: 'Navigation & Modes', category: 'Navigation & Modes' }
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
  const wipeAllLocalData = useAppStore((s) => s.wipeAllLocalData)

  const [subTab, setSubTab] = useState<SettingsSectionTab>('ai')
  const [keyInputs, setKeyInputs] = useState<Partial<Record<keyof ApiKeysPayload, string>>>({})
  const [mics, setMics] = useState<{ deviceId: string; label: string }[]>([])
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [ollamaModels, setOllamaModels] = useState<string[]>([])
  const [ollamaStatus, setOllamaStatus] = useState<string | null>(null)
  const [offlineStatus, setOfflineStatus] = useState<OfflineReadinessResult | null>(null)
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckResult | null>(null)
  const [confirmWipe, setConfirmWipe] = useState(false)
  const [captureProof, setCaptureProof] = useState<SelfCaptureProofResult | null>(null)
  const [testingCapture, setTestingCapture] = useState(false)
  const [showAdvancedStealth, setShowAdvancedStealth] = useState(false)
  const [simLine, setSimLine] = useState('')
  const [rebindingAction, setRebindingAction] = useState<HotkeyAction | null>(null)

  useEffect(() => {
    void refreshStealthStatus()
    void window.copilotApi
      .listDisplays()
      .then((d) => setDisplays(d))
      .catch(() => {})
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
    setOllamaStatus('Connecting...')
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

  const SUB_TABS: { id: SettingsSectionTab; label: string; icon: React.ReactNode }[] = [
    { id: 'ai', label: 'AI & Keys', icon: <Cpu className="h-3.5 w-3.5" /> },
    { id: 'audio', label: 'Audio & Speech', icon: <Volume2 className="h-3.5 w-3.5" /> },
    { id: 'stealth', label: 'Stealth & Window', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
    { id: 'shortcuts', label: 'Phone & Shortcuts', icon: <Keyboard className="h-3.5 w-3.5" /> }
  ]

  return (
    <div className="flex h-full flex-col overflow-hidden text-xs">
      {/* Sub-Navigation Strip */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-white/10 bg-slate-900/60 px-3 py-2">
        {SUB_TABS.map((t) => {
          const active = subTab === t.id
          return (
            <button
              key={t.id}
              onClick={() => setSubTab(t.id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                active
                  ? 'bg-sky-500/20 text-sky-100 ring-1 ring-sky-400/40'
                  : 'bg-white/[0.03] text-slate-400 hover:bg-white/10 hover:text-slate-200'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          )
        })}
      </div>

      {/* Scrollable Active Settings Body */}
      <div className="flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3">
        {/* TAB 1: AI & KEYS */}
        {subTab === 'ai' && (
          <>
            <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="mb-2.5 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
                  <Cpu className="h-4 w-4 text-sky-400" />
                  AI Model & Speed Profile
                </h3>
                <span
                  className={`text-[10px] font-semibold ${
                    encryptionAvailable ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {encryptionAvailable
                    ? 'OS Encrypted Keys'
                    : 'Local Fallback Storage'}
                </span>
              </div>

              {/* Speed Profile Cards */}
              <div className="mb-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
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
                        maxTokens: 1100
                      }
                    })
                  }
                  className={`rounded-lg border px-2 py-2 text-left transition ${
                    settings.llm.provider === 'gemini' &&
                    settings.llm.models.gemini === 'gemini-3.5-flash-lite'
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                      : 'border-white/10 bg-slate-950/60 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <div className="font-semibold">⚡ Turbo</div>
                  <div className="text-[9.5px] text-slate-400">Fastest instant replies</div>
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
                  className={`rounded-lg border px-2 py-2 text-left transition ${
                    settings.llm.provider === 'gemini' &&
                    settings.llm.models.gemini === 'gemini-4-hydrogen'
                      ? 'border-sky-400/50 bg-sky-500/20 text-sky-100'
                      : 'border-white/10 bg-slate-950/60 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <div className="font-semibold">⚖ Balanced</div>
                  <div className="text-[9.5px] text-slate-400">Gemini 4 Hydrogen</div>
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
                  className={`rounded-lg border px-2 py-2 text-left transition ${
                    settings.llm.provider === 'gemini' &&
                    settings.llm.models.gemini === 'gemini-4-carbon'
                      ? 'border-indigo-400/50 bg-indigo-500/20 text-indigo-100'
                      : 'border-white/10 bg-slate-950/60 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <div className="font-semibold">🧠 Deep</div>
                  <div className="text-[9.5px] text-slate-400">Hard coding / design</div>
                </button>

                <button
                  onClick={() =>
                    void saveSettings({
                      ...settings,
                      llm: {
                        ...settings.llm,
                        provider: 'ollama'
                      }
                    })
                  }
                  className={`rounded-lg border px-2 py-2 text-left transition ${
                    settings.llm.provider === 'ollama'
                      ? 'border-amber-400/50 bg-amber-500/20 text-amber-100'
                      : 'border-white/10 bg-slate-950/60 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <div className="font-semibold">🔒 Offline</div>
                  <div className="text-[9.5px] text-slate-400">Local Ollama (no key)</div>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[10px] text-slate-400">Provider</label>
                  <select
                    value={settings.llm.provider}
                    onChange={(e) =>
                      void saveSettings({
                        ...settings,
                        llm: { ...settings.llm, provider: e.target.value as LLMProviderId }
                      })
                    }
                    className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100"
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
                      className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100"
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
                      className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100"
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
                      Gemini Thinking Depth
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
                      className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100"
                    >
                      <option value="minimal">Minimal — Instant answers (3.5/3.6/3.1 Flash-Lite)</option>
                      <option value="low">Low — Fast + solid quality (Gemini 4 & 3.x)</option>
                      <option value="medium">Medium — Deeper reasoning</option>
                      <option value="high">High — Complex algorithms & design</option>
                      <option value="xhigh">XHigh — Maximum reasoning (Hydrogen / Neon)</option>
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
                      Detect Local Models
                    </button>
                    {ollamaStatus && (
                      <span className="text-[10px] text-slate-300">{ollamaStatus}</span>
                    )}
                  </div>
                )}
              </div>

              <label className="mt-2.5 flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-2.5 py-1.5">
                <div>
                  <div className="text-[11px] font-medium text-slate-200">
                    Auto-Switch Backup Models if Slow or Rate-Limited
                  </div>
                  <div className="text-[9.5px] text-slate-400">
                    Automatically fails over after ~6.5s wait or API errors so you never get stuck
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

              <label className="mt-1.5 flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-2.5 py-1.5">
                <div>
                  <div className="text-[11px] font-medium text-slate-200">
                    Include Visual Block Diagrams (System Design & Architecture)
                  </div>
                  <div className="text-[9.5px] text-slate-400">
                    Renders Mermaid block diagrams automatically alongside system & pipeline answers
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.overlay.includeDiagrams !== false}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      overlay: { ...settings.overlay, includeDiagrams: e.target.checked }
                    })
                  }
                  className="ml-2 shrink-0 accent-sky-400"
                />
              </label>
            </section>

            {/* Encrypted API Keys */}
            <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-slate-100">
                <KeyRound className="h-4 w-4 text-amber-400" />
                Saved API Keys (Stored Locally & Encrypted)
              </h3>
              <div className="space-y-1.5">
                {KEY_FIELDS.map((field) => {
                  const st = keyStatuses.find((k) => k.provider === field.id)
                  const draftVal = keyInputs[field.id] ?? ''
                  return (
                    <div
                      key={field.id}
                      className="flex flex-wrap items-center gap-1.5 rounded-lg border border-white/10 bg-slate-950/60 px-2.5 py-1.5"
                    >
                      <div className="min-w-[140px] flex-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
                          <span>{field.label}</span>
                          {st?.configured ? (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                              Saved {st.maskedPreview}
                            </span>
                          ) : (
                            <span className="rounded bg-white/5 px-1.5 py-0.5 text-[9px] text-slate-500">
                              Not set
                            </span>
                          )}
                        </div>
                        <div className="text-[9.5px] text-slate-400">{field.note}</div>
                      </div>
                      <input
                        type="password"
                        value={draftVal}
                        onChange={(e) =>
                          setKeyInputs((prev) => ({ ...prev, [field.id]: e.target.value }))
                        }
                        placeholder={field.placeholder}
                        className="w-36 rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-sky-400/50 sm:w-44"
                      />
                      <button
                        onClick={async () => {
                          await saveApiKey(field.id, draftVal)
                          setKeyInputs((prev) => ({ ...prev, [field.id]: '' }))
                          setStatusNotice({
                            type: 'info',
                            text: draftVal.trim()
                              ? `${field.label} key encrypted & saved.`
                              : `${field.label} key cleared.`
                          })
                        }}
                        className="rounded bg-sky-500/25 px-2.5 py-1 text-[10.5px] font-semibold text-sky-100 hover:bg-sky-500/40"
                      >
                        {draftVal.trim() ? 'Save' : st?.configured ? 'Clear' : 'Save'}
                      </button>
                    </div>
                  )
                })}
              </div>
            </section>

            {/* Quick Pipeline Test */}
            <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <h3 className="mb-2 flex items-center gap-1.5 font-semibold text-slate-100">
                <FlaskConical className="h-4 w-4 text-indigo-400" />
                Quick Answer Test (Verify Speed & Setup)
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
                    Try {sample.label}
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
                  placeholder="Or type any test question..."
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

            {/* Offline Setup Check & App Updates */}
            <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-100">
                  Offline Setup & App Updates
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() =>
                      void window.copilotApi.checkOfflineReadiness().then(setOfflineStatus)
                    }
                    className="rounded bg-white/10 px-2.5 py-1 text-[10.5px] font-medium text-slate-200 hover:bg-white/20"
                  >
                    Check Ollama / Local Whisper
                  </button>
                  <button
                    onClick={() =>
                      void window.copilotApi.checkForUpdates().then(setUpdateStatus)
                    }
                    className="rounded bg-sky-500/20 px-2.5 py-1 text-[10.5px] font-medium text-sky-200 hover:bg-sky-500/35"
                  >
                    Check Updates
                  </button>
                </div>
              </div>

              {offlineStatus && (
                <div className="mb-2 space-y-1 rounded-lg border border-white/10 bg-slate-950/60 p-2 text-[10.5px]">
                  <div className="flex justify-between">
                    <span className="text-slate-300">Ollama ({offlineStatus.ollama.baseUrl}):</span>
                    <span
                      className={
                        offlineStatus.ollama.reachable ? 'text-emerald-300' : 'text-amber-300'
                      }
                    >
                      {offlineStatus.ollama.reachable
                        ? `${offlineStatus.ollama.models.length} model(s), ${offlineStatus.ollama.visionModels.length} vision`
                        : offlineStatus.ollama.error || 'Offline'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-300">Local Whisper ({offlineStatus.localWhisper.url}):</span>
                    <span
                      className={
                        offlineStatus.localWhisper.reachable ? 'text-emerald-300' : 'text-slate-400'
                      }
                    >
                      {offlineStatus.localWhisper.reachable
                        ? `Reachable (HTTP ${offlineStatus.localWhisper.statusCode ?? 200})`
                        : offlineStatus.localWhisper.error || 'Not running'}
                    </span>
                  </div>
                </div>
              )}

              {updateStatus && (
                <div className="rounded-lg border border-white/10 bg-slate-950/60 p-2 text-[10.5px] text-slate-300">
                  {updateStatus.error ? (
                    <span className="text-amber-300">
                      Installed v{updateStatus.currentVersion} · Check error: {updateStatus.error}
                    </span>
                  ) : updateStatus.updateAvailable ? (
                    <span className="text-emerald-300">
                      New version v{updateStatus.latestVersion} available (current v{updateStatus.currentVersion}) —{' '}
                      <a
                        href={updateStatus.releaseUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="underline"
                      >
                        Download Release
                      </a>
                    </span>
                  ) : (
                    <span>
                      Up to date (v{updateStatus.currentVersion}
                      {updateStatus.latestVersion ? `, latest GitHub v${updateStatus.latestVersion}` : ''})
                    </span>
                  )}
                </div>
              )}
            </section>
          </>
        )}

        {/* TAB 2: AUDIO & SPEECH */}
        {subTab === 'audio' && (
          <section className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
              <Volume2 className="h-4 w-4 text-sky-400" />
              Audio Input, Capture Mode & Speech-to-Text
            </h3>

            {/* Live Level Readouts */}
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-slate-950/70 p-2.5">
              <div className={settings.audio.captureSystemAudio ? '' : 'opacity-45'}>
                <div className="mb-1 flex justify-between text-[10px] text-sky-300">
                  <span>System Audio [Interviewer]</span>
                  <span className="font-mono">
                    {settings.audio.captureSystemAudio ? `${audioLevels.interviewerDb} dB` : 'Off'}
                  </span>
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
              <div className={settings.audio.captureMicrophone ? '' : 'opacity-45'}>
                <div className="mb-1 flex justify-between text-[10px] text-emerald-300">
                  <span>Microphone [You]</span>
                  <span className="font-mono">
                    {settings.audio.captureMicrophone ? `${audioLevels.userDb} dB` : 'Off'}
                  </span>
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

            <div>
              <label className="mb-1 block text-[10px] font-medium text-slate-300">
                What Should AudioDisplayHost Listen To?
              </label>
              <AudioModeSelector />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2">
                <label className="mb-1 block text-[10px] text-slate-400">Microphone Device</label>
                <select
                  value={settings.audio.micDeviceId}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      audio: { ...settings.audio, micDeviceId: e.target.value }
                    })
                  }
                  className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100"
                >
                  <option value="default">System Default Microphone</option>
                  {mics.map((m) => (
                    <option key={m.deviceId} value={m.deviceId}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-2">
                <label className="mb-1 block text-[10px] text-slate-400">Speech-to-Text Engine</label>
                <select
                  value={settings.stt.provider}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      stt: { ...settings.stt, provider: e.target.value as STTProviderId }
                    })
                  }
                  className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100"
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
                          Speech Model
                        </label>
                        <select
                          value={settings.stt[fieldKey]}
                          onChange={(e) =>
                            void saveSettings({
                              ...settings,
                              stt: { ...settings.stt, [fieldKey]: e.target.value }
                            })
                          }
                          className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100"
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
                          Spoken Language (or auto)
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
                          className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-100"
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

              <label className="flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-2.5 py-2">
                <div>
                  <div className="text-[11px] text-slate-200">Auto-Answer Questions</div>
                  <div className="text-[9.5px] text-slate-400">Trigger AI when interviewer pauses</div>
                </div>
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

              <label className="flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-2.5 py-2">
                <div>
                  <div className="text-[11px] text-slate-200">Smart Question Check</div>
                  <div className="text-[9.5px] text-slate-400">Filter small talk vs real questions</div>
                </div>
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

              <label className="col-span-2 flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-2.5 py-2">
                <div>
                  <div className="text-[11px] text-slate-200">
                    Multi-Speaker Labels (Diarization)
                  </div>
                  <div className="text-[9.5px] text-slate-400">
                    Labels multiple panelists ([Interviewer 1], [Interviewer 2]) on Deepgram & OpenAI Diarize
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.stt.enableDiarization}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      stt: { ...settings.stt, enableDiarization: e.target.checked }
                    })
                  }
                  className="ml-2 shrink-0 accent-sky-400"
                />
              </label>

              <label className="col-span-2 flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-2.5 py-2">
                <div>
                  <div className="text-[11px] text-slate-200">
                    Auto-Switch Speech Engine on Failure
                  </div>
                  <div className="text-[9.5px] text-slate-400">
                    Automatically rotates to healthy STT backups if the active speech endpoint disconnects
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
                  <span>Voice Sensitivity (Quiet vs Loud)</span>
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
                  <span>Pause Before Capturing</span>
                  <span className="font-mono">{(settings.audio.silenceDurationMs / 1000).toFixed(2)}s</span>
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

              <div className="col-span-2">
                <label className="mb-1 flex justify-between text-[10px] text-slate-400">
                  <span>Ignore Short Blips / Key Clicks Shorter Than</span>
                  <span className="font-mono">{settings.audio.minSpeechDurationMs ?? 350} ms</span>
                </label>
                <input
                  type="range"
                  min={150}
                  max={1000}
                  step={50}
                  value={settings.audio.minSpeechDurationMs ?? 350}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      audio: { ...settings.audio, minSpeechDurationMs: Number(e.target.value) }
                    })
                  }
                  className="w-full accent-sky-400"
                />
              </div>
            </div>
          </section>
        )}

        {/* TAB 3: STEALTH & WINDOW */}
        {subTab === 'stealth' && (
          <section className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Screen-Share Hiding & Focus Lock
              </h3>
              <button
                onClick={() => void refreshStealthStatus()}
                className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[10px] text-slate-200 hover:bg-white/20"
              >
                <RefreshCw className="h-3 w-3" /> Refresh Status
              </button>
            </div>

            {/* Plain-English Privacy Switches */}
            <div className="space-y-1.5 text-[11px]">
              <label className="flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2">
                <div>
                  <div className="font-medium text-slate-100">Hide from Screen Sharing & Recording</div>
                  <div className="text-[10px] text-slate-400">
                    Excludes this overlay window from Zoom, Teams, Meet, OBS, and screenshot pickers
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.overlay.contentProtection}
                  onChange={async (e) => {
                    const status = await window.copilotApi.setContentProtection(e.target.checked)
                    setStealthStatus(status)
                  }}
                  className="ml-2 shrink-0 accent-emerald-400"
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2">
                <div>
                  <div className="font-medium text-slate-100">Auto-Lock Passive Mode When Listening</div>
                  <div className="text-[10px] text-slate-400">
                    Prevents accidental clicks or focus-stealing from browser interview portals
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.overlay.autoPassiveOnListen}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      overlay: { ...settings.overlay, autoPassiveOnListen: e.target.checked }
                    })
                  }
                  className="ml-2 shrink-0 accent-sky-400"
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2">
                <div>
                  <div className="font-medium text-slate-100">Hide System Tray Icon</div>
                  <div className="text-[10px] text-slate-400">
                    Restore anytime using <code className="font-mono text-sky-300">Ctrl+Shift+H</code>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={stealthStatus?.trayHidden ?? settings.overlay.stealthTrayHidden}
                  onChange={async (e) => {
                    const status = await window.copilotApi.setTrayHidden(e.target.checked)
                    setStealthStatus(status)
                  }}
                  className="ml-2 shrink-0 accent-emerald-400"
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2">
                <div>
                  <div className="font-medium text-slate-100">Incognito Mode (Don&apos;t Save History)</div>
                  <div className="text-[10px] text-slate-400">
                    Skips saving transcripts and Q&amp;A sessions to disk (all saved vault data is AES-256 encrypted)
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.overlay.incognitoMode}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      overlay: { ...settings.overlay, incognitoMode: e.target.checked }
                    })
                  }
                  className="ml-2 shrink-0 accent-purple-400"
                />
              </label>
            </div>

            {/* Multi-Monitor & Capture Quality */}
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-slate-950/60 p-2.5 text-[11px]">
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Target Screen Monitor</label>
                <select
                  value={settings.overlay.targetDisplayId || 'active'}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      overlay: { ...settings.overlay, targetDisplayId: e.target.value }
                    })
                  }
                  className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                >
                  <option value="active">Display With Overlay Window</option>
                  <option value="cursor">Display Under Mouse Cursor</option>
                  {displays.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label} ({d.width}x{d.height})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Screenshot Clarity</label>
                <select
                  value={settings.overlay.captureResolution || 'fast'}
                  onChange={(e) =>
                    void saveSettings({
                      ...settings,
                      overlay: {
                        ...settings.overlay,
                        captureResolution: e.target.value as 'fast' | 'crisp'
                      }
                    })
                  }
                  className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                >
                  <option value="fast">Fast (1280px JPEG · quick upload)</option>
                  <option value="crisp">Crisp OCR (Up to 2560px PNG · tiny fonts)</option>
                </select>
              </div>
            </div>

            {/* Wipe Local Vault Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-[11px]">
              <span className="text-slate-300">Local Encrypted Vault &amp; History</span>
              {!confirmWipe ? (
                <button
                  onClick={() => setConfirmWipe(true)}
                  className="rounded bg-rose-500/20 px-2.5 py-1 text-[10.5px] font-semibold text-rose-200 hover:bg-rose-500/35"
                >
                  Wipe Local Data...
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => {
                      void wipeAllLocalData(false)
                      setConfirmWipe(false)
                    }}
                    className="rounded bg-rose-500/30 px-2 py-1 text-[10px] font-semibold text-rose-100 hover:bg-rose-500/45"
                  >
                    Clear Sessions &amp; Resume
                  </button>
                  <button
                    onClick={() => {
                      void wipeAllLocalData(true)
                      setConfirmWipe(false)
                    }}
                    className="rounded bg-rose-600/40 px-2 py-1 text-[10px] font-semibold text-white hover:bg-rose-600/60"
                  >
                    + Also Clear API Keys
                  </button>
                  <button
                    onClick={() => setConfirmWipe(false)}
                    className="rounded bg-white/10 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/20"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>

            {/* Quick Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={testingCapture}
                onClick={() => void handleRunCaptureProof()}
                className="flex items-center gap-1.5 rounded-md bg-sky-500/25 px-3 py-1.5 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/40 disabled:opacity-50"
              >
                <Camera className="h-3.5 w-3.5" />
                {testingCapture ? 'Testing Capture...' : 'Verify Screen-Share Hiding'}
              </button>

              <button
                onClick={async () => {
                  const nextMode =
                    stealthStatus?.interactionMode === 'passive' ? 'interactive' : 'passive'
                  const status = await window.copilotApi.setInteractionMode(nextMode)
                  setStealthStatus(status)
                }}
                className="rounded-md border border-amber-400/35 bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                {stealthStatus?.interactionMode === 'passive'
                  ? 'Unlock Interactive Mode'
                  : 'Lock Passive Stealth'}
              </button>

              <button
                onClick={() => void window.copilotApi.setHeadlessMode(true)}
                className="ml-auto flex items-center gap-1 rounded-md bg-purple-500/20 px-2.5 py-1.5 text-[11px] text-purple-200 hover:bg-purple-500/35"
              >
                <EyeOff className="h-3.5 w-3.5" /> Phone-Only Hidden Mode
              </button>
            </div>

            {captureProof && (
              <div className="rounded-lg border border-white/15 bg-slate-950/80 p-2.5">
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
                      ? 'Invisible in Screen Capture ✅'
                      : `Status: ${captureProof.stealthAfter.displayAffinityLabel}`}
                  </span>
                </div>
                <img
                  src={captureProof.thumbnailDataUrl}
                  alt="Screen-share proof thumbnail"
                  className="max-h-40 w-full rounded border border-white/10 object-contain"
                />
              </div>
            )}

            {/* Collapsible Low-Level Win32 Verification */}
            <div className="border-t border-white/10 pt-2">
              <button
                onClick={() => setShowAdvancedStealth((v) => !v)}
                className="flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-slate-200"
              >
                {showAdvancedStealth ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                Advanced Win32 OS Flags & Focus-Leak Counter
              </button>

              {showAdvancedStealth && (
                <div className="mt-2 space-y-2">
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    <FlagBadge
                      ok={stealthStatus?.displayAffinity === 0x11}
                      label="Capture Exclusion"
                      detail={stealthStatus?.displayAffinityLabel ?? 'Checking...'}
                    />
                    <FlagBadge
                      ok={Boolean(stealthStatus?.isToolWindow && stealthStatus?.isAppWindowRemoved)}
                      label="Alt+Tab / Picker Hidden"
                      detail={stealthStatus?.isToolWindow ? 'WS_EX_TOOLWINDOW' : 'Visible'}
                    />
                    <FlagBadge
                      ok={Boolean(stealthStatus?.isNoActivate)}
                      label="Non-Activating Lock"
                      detail={stealthStatus?.isNoActivate ? 'WS_EX_NOACTIVATE' : 'Interactive'}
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
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-slate-950/70 px-2.5 py-1.5 text-[10.5px] text-slate-300">
                    <span>
                      HWND: <code className="font-mono text-sky-300">{stealthStatus?.hwndHex ?? '—'}</code> ·
                      Focus Steals:{' '}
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
                    <button
                      onClick={async () => {
                        const status = await window.copilotApi.resetFocusCounter()
                        setStealthStatus(status)
                      }}
                      className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[10px] text-slate-200 hover:bg-white/20"
                    >
                      <RotateCcw className="h-3 w-3" /> Reset Counter
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* TAB 4: PHONE & SHORTCUTS */}
        {subTab === 'shortcuts' && (
          <>
            <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
                  <MonitorSmartphone className="h-4 w-4 text-sky-400" />
                  Second-Screen Phone / Tablet Companion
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
                    ? `${companionStatus.connectedClients} connected`
                    : 'Stopped'}
                </span>
              </div>
              <p className="mb-2.5 text-[11px] text-slate-400">
                Read live AI answers privately on your phone or tablet over the same Wi-Fi network.
              </p>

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
                  {companionStatus?.running ? 'Stop Phone Server' : 'Start Phone Server'}
                </button>
                {companionStatus?.running && (
                  <button
                    onClick={async () => {
                      const next = await window.copilotApi.rotateCompanionPin()
                      setCompanionStatus(next)
                    }}
                    className="rounded-md bg-white/10 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/20"
                  >
                    New PIN ({companionStatus.pin})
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

            {/* Grouped Keyboard Shortcuts */}
            <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
                  <Keyboard className="h-4 w-4 text-sky-400" />
                  Global Keyboard Shortcuts (Click to Change)
                </h3>
                <button
                  onClick={() => void handleResetHotkeys()}
                  className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[10px] text-slate-200 hover:bg-white/20"
                >
                  <Activity className="h-3 w-3" /> Reset Defaults
                </button>
              </div>

              <div className="space-y-3">
                {HOTKEY_GROUPS.map((group) => {
                  const actions = (Object.keys(HOTKEY_LABELS) as HotkeyAction[]).filter(
                    (a) => HOTKEY_LABELS[a].category === group.category
                  )
                  return (
                    <div key={group.title}>
                      <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        {group.title}
                      </div>
                      <div className="space-y-1">
                        {actions.map((action) => {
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
                                  ? 'Press shortcut (Esc cancel)...'
                                  : settings.hotkeys[action] || 'Unset'}
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
