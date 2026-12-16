import React from 'react'
import {
  BookOpen,
  Code2,
  Cpu,
  History,
  Layers,
  MessageSquare,
  Radio,
  Settings,
  Sparkles,
  UserCheck
} from 'lucide-react'
import { LANGUAGE_SIMPLICITY_OPTIONS } from '../../../shared/constants'
import type { ActiveTab, InterviewMode, LanguageSimplicity } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

const MODES: {
  id: InterviewMode
  label: string
  hint: string
  icon: React.ReactNode
}[] = [
  {
    id: 'behavioral',
    label: 'Behavioral',
    hint: 'STAR story format grounded in your resume',
    icon: <UserCheck className="h-3 w-3" />
  },
  {
    id: 'technical',
    label: 'Technical',
    hint: 'Direct answer + mechanism + likely follow-up',
    icon: <Cpu className="h-3 w-3" />
  },
  {
    id: 'coding',
    label: 'Coding',
    hint: 'Intuition, complexity, clean code & talking points',
    icon: <Code2 className="h-3 w-3" />
  },
  {
    id: 'system-design',
    label: 'System Design',
    hint: 'Scale, APIs, bottlenecks & tradeoffs',
    icon: <Layers className="h-3 w-3" />
  }
]

const TABS: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
  { id: 'live', label: 'Live', icon: <Sparkles className="h-3.5 w-3.5" /> },
  { id: 'transcript', label: 'Transcript', icon: <MessageSquare className="h-3.5 w-3.5" /> },
  { id: 'context', label: 'Resume', icon: <BookOpen className="h-3.5 w-3.5" /> },
  { id: 'mock', label: 'Mock', icon: <Radio className="h-3.5 w-3.5" /> },
  { id: 'history', label: 'History', icon: <History className="h-3.5 w-3.5" /> },
  { id: 'settings', label: 'Settings', icon: <Settings className="h-3.5 w-3.5" /> }
]

export const ModeSelector: React.FC = () => {
  const mode = useAppStore((s) => s.mode)
  const activeTab = useAppStore((s) => s.activeTab)
  const focusMode = useAppStore((s) => s.focusMode)
  const settings = useAppStore((s) => s.settings)
  const keyStatuses = useAppStore((s) => s.keyStatuses)
  const customKeyStatuses = useAppStore((s) => s.customKeyStatuses)
  const documents = useAppStore((s) => s.documents)
  const transcriptCount = useAppStore((s) => s.transcript.length)
  const setMode = useAppStore((s) => s.setMode)
  const setActiveTab = useAppStore((s) => s.setActiveTab)
  const saveSettings = useAppStore((s) => s.saveSettings)

  if (focusMode && activeTab === 'live') {
    return null
  }

  const activeCustomApi =
    settings.llm.provider === 'custom'
      ? settings.llm.customApis.find((a) => a.id === settings.llm.activeCustomApiId) ??
        settings.llm.customApis[0]
      : undefined
  const needsLlmKey =
    settings.llm.provider === 'custom'
      ? !activeCustomApi ||
        (activeCustomApi.needsKey &&
          !(customKeyStatuses.find((k) => k.id === activeCustomApi.id)?.configured ?? false))
      : settings.llm.provider !== 'ollama' &&
        !(keyStatuses.find((k) => k.provider === settings.llm.provider)?.configured ?? false)

  return (
    <div className="flex flex-col gap-1 border-b border-white/10 bg-slate-950/60 px-2.5 py-1">
      {/* Main Tabs */}
      <div className="no-scrollbar flex items-center gap-0.5 overflow-x-auto">
        {TABS.map((t) => {
          const active = activeTab === t.id
          return (
            <button
              key={t.id}
              onClick={() => {
                setActiveTab(t.id)
                if (t.id !== 'mock' && mode === 'mock') {
                  setMode('technical')
                }
              }}
              className={`relative flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                active
                  ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/35'
                  : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.id === 'transcript' && transcriptCount > 0 && (
                <span className="rounded-full bg-white/10 px-1 text-[9px] text-slate-300">
                  {transcriptCount}
                </span>
              )}
              {t.id === 'context' && documents.length > 0 && (
                <span
                  title={`${documents.length} context doc(s) loaded`}
                  className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                />
              )}
              {t.id === 'settings' && needsLlmKey && (
                <span
                  title="API key needed for active LLM provider"
                  className="h-1.5 w-1.5 rounded-full bg-amber-400"
                />
              )}
            </button>
          )
        })}
      </div>

      {/* Interview Answer Format & Language Simplicity Pills */}
      {(activeTab === 'live' || activeTab === 'transcript') && (
        <div className="no-scrollbar flex flex-nowrap items-center justify-between gap-2 overflow-x-auto">
          <div className="flex shrink-0 items-center gap-1">
            {MODES.map((m) => {
              const active = mode === m.id
              return (
                <button
                  key={m.id}
                  title={m.hint}
                  onClick={() => setMode(m.id)}
                  className={`flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition ${
                    active
                      ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40'
                      : 'bg-white/5 text-slate-400 hover:bg-white/10 hover:text-slate-200'
                  }`}
                >
                  {m.icon}
                  <span>{m.label}</span>
                </button>
              )
            })}
          </div>

          <div
            className="flex shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-slate-900/75 p-0.5"
            title="Language Simplicity Level for AI Answers"
          >
            {LANGUAGE_SIMPLICITY_OPTIONS.map((opt) => {
              const current = settings.persona.languageSimplicity ?? 'simple-spoken'
              const active = current === opt.id
              return (
                <button
                  key={opt.id}
                  title={`${opt.label}: ${opt.description}`}
                  onClick={() =>
                    void saveSettings({
                      ...settings,
                      persona: {
                        ...settings.persona,
                        languageSimplicity: opt.id as LanguageSimplicity
                      }
                    })
                  }
                  className={`rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold transition ${
                    active
                      ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
