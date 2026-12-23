import React, { useState } from 'react'
import {
  BookOpen, Camera, ChevronDown, Code2, Cpu, Crop, Highlighter, History,
  Layers, MessageSquare, Radio, Settings, Sparkles, Text, UserCheck,
  type LucideIcon
} from 'lucide-react'
import { LANGUAGE_SIMPLICITY_OPTIONS } from '../../../shared/constants'
import type { ActiveTab, InterviewMode, LanguageSimplicity } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

const MODES: { id: InterviewMode; label: string; hint: string; Icon: LucideIcon }[] = [
  { id: 'behavioral', label: 'Behavioral', hint: 'STAR stories grounded in your resume', Icon: UserCheck },
  { id: 'technical', label: 'Technical', hint: 'Direct answer, explanation and follow-up', Icon: Cpu },
  { id: 'coding', label: 'Coding', hint: 'Intuition, complexity, code and talking points', Icon: Code2 },
  { id: 'system-design', label: 'System Design', hint: 'Scale, APIs, bottlenecks and tradeoffs', Icon: Layers }
]

const TABS: { id: ActiveTab; label: string; Icon: LucideIcon }[] = [
  { id: 'live', label: 'Live', Icon: Sparkles },
  { id: 'transcript', label: 'Transcript', Icon: MessageSquare },
  { id: 'context', label: 'Resume', Icon: BookOpen },
  { id: 'mock', label: 'Mock', Icon: Radio },
  { id: 'history', label: 'History', Icon: History },
  { id: 'settings', label: 'Settings', Icon: Settings }
]

const toolButton = 'inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium transition-colors hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-teal-300'
const selectBox = 'relative inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-white/10 bg-white/[0.045] px-1.5 text-[11.5px] font-medium text-slate-200 hover:bg-white/10 focus-within:ring-1 focus-within:ring-teal-300 min-[440px]:px-2'
const nativePicker = 'absolute inset-0 h-full w-full cursor-pointer opacity-0 [color-scheme:dark]'

// Keep native keyboard selection and popup positioning, even in a short overlay.
function AnswerStyle() {
  const mode = useAppStore((s) => s.mode)
  const setMode = useAppStore((s) => s.setMode)
  const settings = useAppStore((s) => s.settings)
  const saveSettings = useAppStore((s) => s.saveSettings)
  const current = MODES.find((m) => m.id === mode)
  const tone = LANGUAGE_SIMPLICITY_OPTIONS.find((opt) => opt.id === settings.persona.languageSimplicity)
    ?? LANGUAGE_SIMPLICITY_OPTIONS[0]

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <label className={selectBox} title={current?.hint ?? 'Choose an answer format'}>
        {current && <current.Icon size={14} className="hidden shrink-0 text-teal-300 min-[415px]:block" />}
        <span className="truncate">{current?.label ?? 'Mock'}</span>
        <ChevronDown size={13} className="shrink-0 text-slate-400" />
        <select
          aria-label="Answer format"
          className={nativePicker}
          value={mode}
          onChange={(e) => setMode(e.target.value as InterviewMode)}
        >
          {!current && <option value="mock" disabled>Mock</option>}
          {MODES.map((m) => <option key={m.id} value={m.id} title={m.hint}>{m.label}</option>)}
        </select>
      </label>
      <label className={selectBox} title={tone.description}>
        <Text size={14} className="hidden shrink-0 text-slate-400 min-[415px]:block" />
        <span className="truncate min-[465px]:hidden">{tone.shortLabel}</span>
        <span className="hidden truncate min-[465px]:inline">{tone.label}</span>
        <ChevronDown size={13} className="shrink-0 text-slate-400" />
        <select
          aria-label="Answer language style"
          className={nativePicker}
          value={tone.id}
          onChange={(e) => void saveSettings({
            ...settings,
            persona: { ...settings.persona, languageSimplicity: e.target.value as LanguageSimplicity }
          })}
        >
          {LANGUAGE_SIMPLICITY_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id} title={opt.description}>{opt.label}</option>
          ))}
        </select>
      </label>
    </div>
  )
}

export function CaptureButtons({ compact = false }: { compact?: boolean }) {
  const hotkeys = useAppStore((s) => s.settings.hotkeys)
  const transitioning = useAppStore((s) => s.sessionTransitioning)
  const capture = async (region: boolean): Promise<void> => {
    const state = useAppStore.getState()
    if (state.sessionTransitioning) return
    try {
      if (region) {
        await window.copilotApi.openSnipper()
        return
      }
      const cap = await window.copilotApi.captureFullScreen()
      if (state.sessionEpoch !== useAppStore.getState().sessionEpoch) return
      state.addScreenshot(cap.dataUrl, 'Full Screen')
      await state.triggerAnswer({
        questionOverride: useAppStore.getState().currentQuestion || 'Analyze the full screen capture and provide the solution.',
        imagesOverride: useAppStore.getState().screenshotQueue.map((s) => s.dataUrl)
      })
    } catch (error) {
      if (state.sessionEpoch === useAppStore.getState().sessionEpoch) {
        state.setStatusNotice({ type: 'error', text: String(error) })
      }
    }
  }

  return (
    <>
      <button
        aria-label="Capture and analyze a region"
        title={`Snip a region and ask AI (${hotkeys.regionSnip.replace('CommandOrControl', 'Ctrl')})`}
        className={toolButton}
        disabled={transitioning}
        onClick={() => void capture(true)}
      >
        <Crop size={15} />
        {!compact && <span className="hidden min-[500px]:inline">Snip</span>}
      </button>
      <button
        aria-label="Capture and analyze the full screen"
        title={`Capture the screen and ask AI (${hotkeys.fullScreenAnalyze.replace('CommandOrControl', 'Ctrl')})`}
        className={toolButton}
        disabled={transitioning}
        onClick={() => void capture(false)}
      >
        <Camera size={15} />
        {!compact && <span className="hidden min-[500px]:inline">Screen</span>}
      </button>
    </>
  )
}

export const ModeSelector: React.FC = () => {
  const [showTools, setShowTools] = useState(false)
  const reading = useAppStore(s => s.activeTab === 'live' && !!(s.currentQuestion || s.isStreaming || s.currentAnswer))
  const mode = useAppStore((s) => s.mode)
  const activeTab = useAppStore((s) => s.activeTab)
  const focusMode = useAppStore((s) => s.focusMode)
  const settings = useAppStore((s) => s.settings)
  const keyStatuses = useAppStore((s) => s.keyStatuses)
  const customKeyStatuses = useAppStore((s) => s.customKeyStatuses)
  const documentCount = useAppStore((s) => s.documents.length)
  const transcriptCount = useAppStore((s) => s.transcript.length)
  const setMode = useAppStore((s) => s.setMode)
  const setActiveTab = useAppStore((s) => s.setActiveTab)
  const saveSettings = useAppStore((s) => s.saveSettings)

  if (focusMode && activeTab === 'live') return null

  const { llm, overlay } = settings
  const activeCustomApi = llm.customApis.find((a) => a.id === llm.activeCustomApiId) ?? llm.customApis[0]
  const needsLlmKey = llm.provider === 'custom'
    ? !activeCustomApi || (activeCustomApi.needsKey && !customKeyStatuses.some((k) => k.id === activeCustomApi.id && k.configured))
    : llm.provider !== 'ollama' && !keyStatuses.some((k) => k.provider === llm.provider && k.configured)

  return (
    <div className={`shrink-0 border-b border-white/10 bg-[#101929]/95 ${reading ? 'reading-tabs' : ''}`}>
      <nav aria-label="Workspace" className="flex h-8 items-stretch px-1 min-[440px]:px-2">
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id
          const hint = id === 'settings' && needsLlmKey ? 'Add an API key for your answer provider'
            : id === 'context' ? `${documentCount} context documents`
            : id === 'transcript' ? `${transcriptCount} transcript entries` : label
          return (
            <button
              key={id}
              title={hint}
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                setActiveTab(id)
                if (id !== 'mock' && mode === 'mock') setMode('technical')
              }}
              className={`relative flex flex-auto items-center justify-center gap-1 rounded-t-md text-[11.5px] font-medium transition-colors focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-teal-300 min-[420px]:text-xs ${active
                ? 'bg-teal-300/[0.07] text-teal-200 after:absolute after:inset-x-1.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-teal-300'
                : 'text-slate-400 hover:bg-white/[0.045] hover:text-slate-100'}`}
            >
              <Icon size={14} className="hidden min-[500px]:block" />
              {label}
              {id === 'transcript' && transcriptCount > 0 && (
                <span className="rounded-md bg-white/10 px-1 text-[10px] tabular-nums text-slate-200">
                  {transcriptCount > 99 ? '99+' : transcriptCount}
                </span>
              )}
              {id === 'context' && documentCount > 0 && (
                <span className="h-1.5 w-1.5 rounded-full bg-teal-300" aria-label={hint} />
              )}
              {id === 'settings' && needsLlmKey && (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-300" aria-label={hint} />
              )}
            </button>
          )
        })}
        {reading && <button className="toggle-answer-tools hidden items-center px-1 text-teal-200"
          title="Show or hide answer format and capture tools" aria-expanded={showTools}
          onClick={() => setShowTools(!showTools)}>
          <ChevronDown size={15} className={showTools ? 'rotate-180' : ''} />
        </button>}
      </nav>
      {(activeTab === 'live' || activeTab === 'transcript') && (
        <div className={`flex h-9 items-center justify-between gap-1.5 border-t border-white/[0.06] px-2 min-[440px]:px-3 ${showTools ? '' : 'answer-tools'}`}>
          <AnswerStyle />
          <div className="flex shrink-0 items-center gap-0.5 text-slate-300">
            <CaptureButtons />
            <button
              className={`${toolButton} ${overlay.cueMode ? 'bg-amber-300/10 text-amber-200' : ''}`}
              title={`Highlight bold cues and dim the rest (${settings.hotkeys.toggleCueMode.replace('CommandOrControl', 'Ctrl')})`}
              aria-label="Highlight answer cues"
              aria-pressed={overlay.cueMode}
              onClick={() => void saveSettings({
                ...settings, overlay: { ...overlay, cueMode: !overlay.cueMode }
              })}
            >
              <Highlighter size={15} />
              <span className="hidden min-[400px]:inline">Cue</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
