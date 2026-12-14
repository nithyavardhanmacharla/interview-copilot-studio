import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowDownCircle,
  Check,
  Copy,
  Edit3,
  Eraser,
  Layers,
  Minus,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Zap
} from 'lucide-react'
import type { RefineAction } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { MarkdownRenderer } from './MarkdownCodeBlock'

const REFINE_BUTTONS: { action: RefineAction; label: string }[] = [
  { action: 'shorter', label: 'Shorter' },
  { action: 'deeper', label: 'Go Deeper' },
  { action: 'example', label: 'Give Example' },
  { action: 'simple', label: 'Explain Simply' },
  { action: 'add-code', label: 'Add Code' }
]

export const LiveAnswerView: React.FC = () => {
  const settings = useAppStore((s) => s.settings)
  const mode = useAppStore((s) => s.mode)
  const currentQuestion = useAppStore((s) => s.currentQuestion)
  const currentAnswer = useAppStore((s) => s.currentAnswer)
  const isStreaming = useAppStore((s) => s.isStreaming)
  const telemetry = useAppStore((s) => s.telemetry)
  const screenshotQueue = useAppStore((s) => s.screenshotQueue)
  const scrollTrigger = useAppStore((s) => s.scrollTrigger)
  const statusNotice = useAppStore((s) => s.statusNotice)

  const saveSettings = useAppStore((s) => s.saveSettings)
  const setCurrentQuestion = useAppStore((s) => s.setCurrentQuestion)
  const triggerAnswer = useAppStore((s) => s.triggerAnswer)
  const clearActiveBuffer = useAppStore((s) => s.clearActiveBuffer)
  const removeScreenshot = useAppStore((s) => s.removeScreenshot)
  const clearScreenshots = useAppStore((s) => s.clearScreenshots)
  const addScreenshot = useAppStore((s) => s.addScreenshot)

  const [editingQ, setEditingQ] = useState(false)
  const [draftQ, setDraftQ] = useState('')
  const [copiedAnswer, setCopiedAnswer] = useState(false)

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setDraftQ(currentQuestion)
  }, [currentQuestion])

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

  const toggleQuickTurbo = async (): Promise<void> => {
    if (isTurboActive) {
      await saveSettings({
        ...settings,
        llm: {
          ...settings.llm,
          provider: 'gemini',
          models: { ...settings.llm.models, gemini: 'gemini-4-hydrogen' },
          geminiThinkingLevel: 'low'
        }
      })
    } else {
      await saveSettings({
        ...settings,
        llm: {
          ...settings.llm,
          provider: 'gemini',
          models: { ...settings.llm.models, gemini: 'gemini-3.5-flash-lite' },
          geminiThinkingLevel: 'minimal'
        }
      })
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Detected Question Pill / Prompt Bar */}
      <div className="border-b border-white/10 bg-slate-900/50 px-3 py-2">
        {editingQ ? (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setEditingQ(false)
                  setCurrentQuestion(draftQ)
                  void triggerAnswer({ questionOverride: draftQ })
                } else if (e.key === 'Escape') {
                  setEditingQ(false)
                }
              }}
              placeholder="Type or edit detected interviewer question..."
              autoFocus
              className="flex-1 rounded-md border border-sky-400/40 bg-slate-950/90 px-2.5 py-1 text-xs text-slate-100 outline-none"
            />
            <button
              onClick={() => {
                setEditingQ(false)
                setCurrentQuestion(draftQ)
                void triggerAnswer({ questionOverride: draftQ })
              }}
              className="flex items-center gap-1 rounded-md bg-sky-500/25 px-2.5 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/40"
            >
              <Send className="h-3 w-3" /> Re-run
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div
              onClick={() => setEditingQ(true)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 hover:border-sky-400/35"
              title="Click to edit detected question & re-run"
            >
              <Edit3 className="h-3 w-3 shrink-0 text-sky-400" />
              <span className="truncate text-xs text-slate-200">
                {currentQuestion || 'Waiting for interviewer question or type here...'}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                onClick={() => void triggerAnswer({ questionOverride: currentQuestion })}
                disabled={isStreaming}
                title="Re-run current question"
                className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isStreaming ? 'animate-spin text-sky-400' : ''}`} />
              </button>
              <button
                onClick={() => void adjustFontSize(-1)}
                title="Decrease Font Size"
                className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                onClick={() => void adjustFontSize(1)}
                title="Increase Font Size"
                className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15"
              >
                <Plus className="h-3 w-3" />
              </button>
              <button
                onClick={() => void toggleAutoScroll()}
                title="Toggle Auto-Scroll"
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
        )}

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
                title="Clear Queue"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Status / Error Banner */}
      {statusNotice && (
        <div
          className={`mx-3 mt-2 rounded-lg border px-3 py-1.5 text-xs ${
            statusNotice.type === 'error'
              ? 'border-rose-500/35 bg-rose-500/15 text-rose-200'
              : 'border-sky-500/35 bg-sky-500/15 text-sky-200'
          }`}
        >
          {statusNotice.text}
        </div>
      )}

      {/* Streaming Answer Teleprompter Body */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto px-3.5 py-3"
      >
        {currentAnswer ? (
          <MarkdownRenderer
            content={currentAnswer}
            fontSize={settings.overlay.fontSize}
            isStreaming={isStreaming}
          />
        ) : isStreaming ? (
          <div className="flex items-center gap-2 py-8 text-xs text-sky-300">
            <Sparkles className="h-4 w-4 animate-pulse" />
            <span>Retrieving personal context & streaming response...</span>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <div className="rounded-full border border-white/10 bg-white/[0.04] p-3 text-sky-400">
              <Zap className="h-5 w-5" />
            </div>
            <div className="max-w-sm space-y-1">
              <p className="text-sm font-medium text-slate-200">
                Ready for Live Assistance ({mode.toUpperCase()})
              </p>
              <p className="text-xs leading-relaxed text-slate-400">
                Click <strong>Listen</strong> (<code className="font-mono text-sky-300">Ctrl+Shift+L</code>) for dual system + mic audio, press{' '}
                <code className="font-mono text-sky-300">Ctrl+Shift+S</code> to snip a coding prompt, or click the question bar above to test a prompt.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              <button
                onClick={() => void handleQueueFullScreen()}
                className="rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/10"
              >
                + Queue Screenshot
              </button>
              <button
                onClick={() => setEditingQ(true)}
                className="rounded-md border border-sky-400/25 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-200 hover:bg-sky-500/20"
              >
                Ask Custom Question
              </button>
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

      {/* Subtle Telemetry Footer */}
      <footer className="flex items-center justify-between gap-2 border-t border-white/10 bg-slate-950/90 px-3 py-1 font-mono text-[10px] text-slate-400">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            onClick={() => void toggleQuickTurbo()}
            title="Toggle Ultra-Fast Gemini 3.5 Flash-Lite (Minimal Thinking) vs Balanced Gemini 4 Hydrogen"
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
              ? ` · RAG: ${telemetry.ragSources.join(', ')}`
              : ''}
          </span>
        </div>
        <span className="shrink-0">
          STT: {telemetry.sttLatencyMs !== null ? `${telemetry.sttLatencyMs}ms` : '—'} · TTFT:{' '}
          {telemetry.ttftMs !== null ? `${telemetry.ttftMs}ms` : '—'}
          {telemetry.totalMs !== null ? ` · Tot: ${telemetry.totalMs}ms` : ''}
        </span>
      </footer>
    </div>
  )
}
