import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowDownCircle,
  BookOpen,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Crop,
  Eraser,
  KeyRound,
  Layers,
  Minus,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap
} from 'lucide-react'
import { LLM_PROVIDERS, SAMPLE_TEST_QUESTIONS } from '../../../shared/constants'
import type { ApiKeysPayload, RefineAction } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { AudioModeSelector } from './AudioModeSelector'
import { MarkdownRenderer } from './MarkdownCodeBlock'

const REFINE_BUTTONS: { action: RefineAction; label: string }[] = [
  { action: 'shorter', label: 'Shorter' },
  { action: 'deeper', label: 'Go Deeper' },
  { action: 'example', label: 'Give Example' },
  { action: 'simple', label: 'Explain Simply' },
  { action: 'add-code', label: 'Add Code' },
  { action: 'add-diagram', label: 'Add Diagram' }
]

export const LiveAnswerView: React.FC = () => {
  const settings = useAppStore((s) => s.settings)
  const keyStatuses = useAppStore((s) => s.keyStatuses)
  const documents = useAppStore((s) => s.documents)
  const mode = useAppStore((s) => s.mode)
  const currentQuestion = useAppStore((s) => s.currentQuestion)
  const currentAnswer = useAppStore((s) => s.currentAnswer)
  const isStreaming = useAppStore((s) => s.isStreaming)
  const activeRequestId = useAppStore((s) => s.activeRequestId)
  const streamingStatusText = useAppStore((s) => s.streamingStatusText)
  const telemetry = useAppStore((s) => s.telemetry)
  const screenshotQueue = useAppStore((s) => s.screenshotQueue)
  const scrollTrigger = useAppStore((s) => s.scrollTrigger)
  const statusNotice = useAppStore((s) => s.statusNotice)

  const saveSettings = useAppStore((s) => s.saveSettings)
  const saveApiKey = useAppStore((s) => s.saveApiKey)
  const setMode = useAppStore((s) => s.setMode)
  const setActiveTab = useAppStore((s) => s.setActiveTab)
  const setCurrentQuestion = useAppStore((s) => s.setCurrentQuestion)
  const setStatusNotice = useAppStore((s) => s.setStatusNotice)
  const triggerAnswer = useAppStore((s) => s.triggerAnswer)
  const clearActiveBuffer = useAppStore((s) => s.clearActiveBuffer)
  const removeScreenshot = useAppStore((s) => s.removeScreenshot)
  const clearScreenshots = useAppStore((s) => s.clearScreenshots)
  const addScreenshot = useAppStore((s) => s.addScreenshot)

  const [draftQ, setDraftQ] = useState(currentQuestion)
  const [quickKey, setQuickKey] = useState('')
  const [savingKey, setSavingKey] = useState(false)
  const [copiedAnswer, setCopiedAnswer] = useState(false)
  const [waitElapsedMs, setWaitElapsedMs] = useState(0)

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const questionInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setDraftQ(currentQuestion)
  }, [currentQuestion])

  useEffect(() => {
    if (!isStreaming || currentAnswer) {
      setWaitElapsedMs(0)
      return
    }
    const started = Date.now()
    const timer = window.setInterval(() => {
      setWaitElapsedMs(Date.now() - started)
    }, 200)
    return () => window.clearInterval(timer)
  }, [isStreaming, currentAnswer])

  useEffect(() => {
    if (settings.overlay.autoScroll && isStreaming && scrollContainerRef.current) {
      const el = scrollContainerRef.current
      el.scrollTop = el.scrollHeight
    }
  }, [currentAnswer, isStreaming, settings.overlay.autoScroll])

  useEffect(() => {
    if (scrollTrigger.seq === 0 || !scrollContainerRef.current) return
    const delta = scrollTrigger.direction === 'down' ? 160 : -160
    scrollContainerRef.current.scrollBy({ top: delta, behavior: 'smooth' })
  }, [scrollTrigger])

  const adjustFontSize = async (delta: number): Promise<void> => {
    const nextSize = Math.max(11, Math.min(22, settings.overlay.fontSize + delta))
    await saveSettings({
      ...settings,
      overlay: { ...settings.overlay, fontSize: nextSize }
    })
  }

  const toggleAutoScroll = async (): Promise<void> => {
    await saveSettings({
      ...settings,
      overlay: { ...settings.overlay, autoScroll: !settings.overlay.autoScroll }
    })
  }

  const handleQueueFullScreen = async (): Promise<void> => {
    const cap = await window.copilotApi.captureFullScreen()
    addScreenshot(cap.dataUrl, `Capture ${screenshotQueue.length + 1}`)
  }

  const handleCopyFullAnswer = async (): Promise<void> => {
    if (!currentAnswer) return
    await navigator.clipboard.writeText(currentAnswer)
    setCopiedAnswer(true)
    setTimeout(() => setCopiedAnswer(false), 1600)
  }

  const submitDraftQuestion = async (): Promise<void> => {
    const trimmed = draftQ.trim()
    if (!trimmed && screenshotQueue.length === 0) {
      questionInputRef.current?.focus()
      return
    }
    setCurrentQuestion(trimmed)
    await triggerAnswer({ questionOverride: trimmed })
  }

  const stopGeneration = async (): Promise<void> => {
    if (activeRequestId) {
      await window.copilotApi.abortLlmStream(activeRequestId)
    }
    useAppStore.setState({
      isStreaming: false,
      activeRequestId: null,
      streamingStatusText: null
    })
  }

  const activeModel =
    settings.llm.provider === 'openrouter'
      ? settings.llm.openrouterCustomModel || settings.llm.models.openrouter
      : settings.llm.models[settings.llm.provider]

  const resolvedProvider = telemetry.activeLlmProvider ?? settings.llm.provider
  const resolvedModel = telemetry.activeLlmModel ?? activeModel
  const llmAutoSwitched =
    resolvedProvider !== settings.llm.provider || resolvedModel !== activeModel

  const isTurboActive =
    settings.llm.provider === 'gemini' &&
    settings.llm.models.gemini === 'gemini-3.5-flash-lite' &&
    settings.llm.geminiThinkingLevel === 'minimal'

  const applyGeminiPreset = async (
    model: string,
    thinkingLevel: 'minimal' | 'low'
  ): Promise<void> => {
    await saveSettings({
      ...settings,
      llm: {
        ...settings.llm,
        provider: 'gemini',
        models: { ...settings.llm.models, gemini: model },
        geminiThinkingLevel: thinkingLevel
      }
    })
  }

  const toggleQuickTurbo = async (): Promise<void> => {
    await applyGeminiPreset(
      isTurboActive ? 'gemini-4-hydrogen' : 'gemini-3.5-flash-lite',
      isTurboActive ? 'low' : 'minimal'
    )
  }

  const switchToTurboAndRerun = async (): Promise<void> => {
    await applyGeminiPreset('gemini-3.5-flash-lite', 'minimal')
    if (draftQ.trim() || currentQuestion.trim()) {
      await triggerAnswer({ questionOverride: draftQ.trim() || currentQuestion.trim() })
    }
  }

  const activeProviderMeta =
    LLM_PROVIDERS.find((p) => p.id === settings.llm.provider) ?? LLM_PROVIDERS[0]
  const needsLlmKey =
    settings.llm.provider !== 'ollama' &&
    !(keyStatuses.find((k) => k.provider === settings.llm.provider)?.configured ?? false)

  const handleSaveInlineKey = async (): Promise<void> => {
    const trimmed = quickKey.trim()
    if (!trimmed || settings.llm.provider === 'ollama') return
    setSavingKey(true)
    try {
      await saveApiKey(settings.llm.provider as keyof ApiKeysPayload, trimmed)
      setQuickKey('')
      setStatusNotice({
        type: 'info',
        text: `${activeProviderMeta.name} API key saved and encrypted locally.`
      })
    } finally {
      setSavingKey(false)
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Always-Ready Question Input & Reader Controls */}
      <div className="border-b border-white/10 bg-slate-900/55 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <div className="relative flex min-w-0 flex-1 items-center">
            <input
              ref={questionInputRef}
              type="text"
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void submitDraftQuestion()
                }
              }}
              placeholder="Ask anything, paste a prompt, or let Listen auto-fill..."
              className="w-full rounded-md border border-white/15 bg-slate-950/90 py-1.5 pl-2.5 pr-7 text-xs text-slate-100 placeholder-slate-500 outline-none transition focus:border-sky-400/60"
            />
            {draftQ && (
              <button
                onClick={() => {
                  setDraftQ('')
                  setCurrentQuestion('')
                }}
                title="Clear question text"
                className="absolute right-1.5 rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-slate-200"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {isStreaming ? (
            <button
              onClick={() => void stopGeneration()}
              title="Stop generating response"
              className="flex shrink-0 items-center gap-1 rounded-md bg-rose-500/25 px-2.5 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-500/40"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              onClick={() => void submitDraftQuestion()}
              title="Generate answer (Enter)"
              className="flex shrink-0 items-center gap-1 rounded-md bg-sky-500/25 px-2.5 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/40"
            >
              <Send className="h-3 w-3" />
              <span>Ask</span>
            </button>
          )}

          <div className="hidden shrink-0 items-center gap-1 sm:flex">
            <button
              onClick={() => void handleQueueFullScreen()}
              title="Capture & attach screen to queue"
              className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
            >
              <Camera className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => void adjustFontSize(-1)}
              title="Smaller answer text"
              className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15"
            >
              <Minus className="h-3 w-3" />
            </button>
            <button
              onClick={() => void adjustFontSize(1)}
              title="Larger answer text"
              className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15"
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              onClick={() => void toggleAutoScroll()}
              title="Auto-scroll while AI writes"
              className={`rounded-md p-1.5 ${
                settings.overlay.autoScroll
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'bg-white/5 text-slate-400'
              }`}
            >
              <ArrowDownCircle className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Multi-Screenshot Queue Bar */}
        {screenshotQueue.length > 0 && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-indigo-400/30 bg-indigo-500/10 px-2.5 py-1.5">
            <div className="flex items-center gap-1.5 overflow-x-auto">
              <Layers className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
              {screenshotQueue.map((shot) => (
                <div
                  key={shot.id}
                  className="group relative h-8 w-12 shrink-0 overflow-hidden rounded border border-white/20"
                >
                  <img
                    src={shot.dataUrl}
                    alt={shot.label}
                    className="h-full w-full object-cover"
                  />
                  <button
                    onClick={() => removeScreenshot(shot.id)}
                    className="absolute inset-0 flex items-center justify-center bg-slate-950/75 opacity-0 transition group-hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3 text-rose-400" />
                  </button>
                </div>
              ))}
              <button
                onClick={() => void handleQueueFullScreen()}
                className="rounded border border-dashed border-white/20 px-2 py-1 text-[10px] text-slate-300 hover:border-sky-400"
              >
                + Add Screen
              </button>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                onClick={() =>
                  void triggerAnswer({
                    questionOverride:
                      draftQ.trim() ||
                      currentQuestion ||
                      `Solve all ${screenshotQueue.length} queued screenshots together.`
                  })
                }
                className="rounded bg-indigo-500/35 px-2.5 py-1 text-[11px] font-semibold text-indigo-100 hover:bg-indigo-500/50"
              >
                Solve All ({screenshotQueue.length})
              </button>
              <button
                onClick={clearScreenshots}
                className="rounded p-1 text-slate-400 hover:text-rose-300"
                title="Clear screenshot queue"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Dismissible Status / Error Banner */}
      {statusNotice && (
        <div
          className={`mx-3 mt-2 flex items-start justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs ${
            statusNotice.type === 'error'
              ? 'border-rose-500/35 bg-rose-500/15 text-rose-200'
              : 'border-sky-500/35 bg-sky-500/15 text-sky-200'
          }`}
        >
          <span>{statusNotice.text}</span>
          <button
            onClick={() => setStatusNotice(null)}
            className="rounded p-0.5 hover:bg-white/10"
            title="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Streaming Answer Teleprompter Body */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-3.5 py-3">
        {currentAnswer ? (
          <MarkdownRenderer
            content={currentAnswer}
            fontSize={settings.overlay.fontSize}
            isStreaming={isStreaming}
          />
        ) : isStreaming ? (
          <div className="flex flex-col gap-2 py-8 text-xs text-sky-300">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 shrink-0 animate-pulse" />
              <span>
                {streamingStatusText || `Waiting on ${resolvedProvider}/${resolvedModel}...`}
              </span>
              <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                {(waitElapsedMs / 1000).toFixed(1)}s
              </span>
            </div>
            {waitElapsedMs >= 2000 && !isTurboActive && (
              <div className="flex flex-wrap items-center gap-2 pl-6 text-[11px] text-amber-300/90">
                <span>Slow first token on {resolvedModel} — auto-switch triggers at ~6.5s.</span>
                <button
                  onClick={() => void switchToTurboAndRerun()}
                  className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-200 hover:bg-emerald-500/35"
                >
                  ⚡ Switch to Turbo & Re-run
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-md space-y-3 py-3 text-xs">
            {/* Inline Key Setup if active provider has no key yet */}
            {needsLlmKey ? (
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-3">
                <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-amber-200">
                  <KeyRound className="h-4 w-4 text-amber-300" />
                  Step 1: Add your {activeProviderMeta.name} API Key
                </div>
                <p className="mb-2 text-[11px] text-amber-100/80">
                  Keys are stored encrypted locally on your device. You can also use free offline Ollama in Settings.
                </p>
                <div className="flex gap-1.5">
                  <input
                    type="password"
                    value={quickKey}
                    onChange={(e) => setQuickKey(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSaveInlineKey()
                    }}
                    placeholder="Paste API key here..."
                    className="flex-1 rounded-md border border-amber-400/30 bg-slate-950/90 px-2.5 py-1 text-xs text-slate-100 outline-none focus:border-amber-300"
                  />
                  <button
                    disabled={savingKey || !quickKey.trim()}
                    onClick={() => void handleSaveInlineKey()}
                    className="rounded-md bg-amber-500/30 px-3 py-1 font-semibold text-amber-100 hover:bg-amber-500/45 disabled:opacity-45"
                  >
                    {savingKey ? 'Saving...' : 'Save Key'}
                  </button>
                </div>
                <div className="mt-2 flex items-center justify-between text-[10.5px]">
                  <button
                    onClick={() => setActiveTab('settings')}
                    className="text-sky-300 hover:underline"
                  >
                    Choose a different AI provider or Ollama →
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2">
                <span className="flex items-center gap-1.5 font-medium text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  AI Ready ({resolvedProvider} · {resolvedModel})
                </span>
                <button
                  onClick={() => setActiveTab('context')}
                  className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[10.5px] text-slate-200 hover:bg-white/20"
                >
                  <BookOpen className="h-3 w-3 text-sky-300" />
                  {documents.length > 0 ? `${documents.length} Resume/Notes` : 'Add Resume'}
                </button>
              </div>
            )}

            {/* Quick Start Actions */}
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-semibold text-slate-200">
                  Ready for Live Assistance ({mode.replace('-', ' ').toUpperCase()})
                </span>
                <AudioModeSelector compact />
              </div>
              <p className="mb-2.5 text-[11px] leading-relaxed text-slate-400">
                Click <strong className="text-emerald-300">Listen</strong> to hear your call automatically, type any question above, or capture a coding problem on screen.
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => void window.copilotApi.openSnipper()}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-sky-400/30 bg-sky-500/15 px-2.5 py-2 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/25"
                >
                  <Crop className="h-3.5 w-3.5" /> Snip Region (Ctrl+Shift+S)
                </button>
                <button
                  onClick={() => void handleQueueFullScreen()}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-2 text-[11px] font-medium text-slate-200 hover:bg-white/10"
                >
                  <Camera className="h-3.5 w-3.5" /> Queue Full Screen
                </button>
              </div>
            </div>

            {/* 1-Click Sample Prompts */}
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                <Zap className="h-3.5 w-3.5 text-amber-400" />
                Try a Sample Question
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {SAMPLE_TEST_QUESTIONS.map((sample) => (
                  <button
                    key={sample.label}
                    onClick={() => {
                      setMode(sample.mode)
                      setDraftQ(sample.question)
                      void triggerAnswer({ questionOverride: sample.question })
                    }}
                    className="rounded-lg border border-white/10 bg-slate-950/60 px-2.5 py-1.5 text-left text-[10.5px] text-slate-300 transition hover:border-sky-400/40 hover:bg-sky-500/10 hover:text-sky-100"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Quick Follow-Up / Refine Action Strip */}
      {currentAnswer && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/10 bg-slate-950/65 px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {REFINE_BUTTONS.map((btn) => (
              <button
                key={btn.action}
                disabled={isStreaming}
                onClick={() =>
                  void triggerAnswer({
                    questionOverride: currentQuestion,
                    refineAction: btn.action,
                    previousAnswer: currentAnswer
                  })
                }
                className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10.5px] font-medium text-slate-300 transition hover:border-sky-400/40 hover:bg-sky-500/15 hover:text-sky-100 disabled:opacity-40"
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => void handleCopyFullAnswer()}
              className="flex items-center gap-1 rounded-md bg-white/5 px-2 py-0.5 text-[10.5px] text-slate-300 hover:bg-white/15"
            >
              {copiedAnswer ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{copiedAnswer ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              onClick={() => void clearActiveBuffer()}
              title="Clear Current Answer (Ctrl+Shift+X)"
              className="flex items-center gap-1 rounded-md bg-white/5 px-2 py-0.5 text-[10.5px] text-slate-400 hover:bg-rose-500/20 hover:text-rose-200"
            >
              <Eraser className="h-3 w-3" />
              <span>Clear</span>
            </button>
          </div>
        </div>
      )}

      {/* Clean Status & Latency Footer */}
      <footer className="flex items-center justify-between gap-2 border-t border-white/10 bg-slate-950/90 px-3 py-1 font-mono text-[10px] text-slate-400">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            onClick={() => void toggleQuickTurbo()}
            title="Toggle Ultra-Fast Gemini 3.5 Flash-Lite (Minimal Thinking) vs Gemini 4 Hydrogen"
            className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold transition ${
              isTurboActive
                ? 'bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/40'
                : 'bg-white/5 text-slate-300 hover:bg-white/10'
            }`}
          >
            ⚡ {isTurboActive ? 'Turbo' : 'Fast Mode'}
          </button>
          <span className="truncate">
            {resolvedProvider}/{resolvedModel}
            {llmAutoSwitched && (
              <span
                title={`Auto-switched from ${settings.llm.provider}/${activeModel}`}
                className="ml-1 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-semibold text-amber-300"
              >
                AUTO
              </span>
            )}
            {telemetry.ragSources.length > 0
              ? ` · Resume/Notes: ${telemetry.ragSources.join(', ')}`
              : ''}
          </span>
        </div>
        <span className="shrink-0">
          Voice: {telemetry.sttLatencyMs !== null ? `${telemetry.sttLatencyMs}ms` : '—'} · First Word:{' '}
          {telemetry.ttftMs !== null ? `${(telemetry.ttftMs / 1000).toFixed(2)}s` : '—'}
        </span>
      </footer>
    </div>
  )
}
