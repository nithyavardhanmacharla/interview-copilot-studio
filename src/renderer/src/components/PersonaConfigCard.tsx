import React, { useEffect, useState } from 'react'
import { UserCog } from 'lucide-react'
import { LANGUAGE_SIMPLICITY_OPTIONS } from '../../../shared/constants'
import type { LanguageSimplicity, ProgrammingLanguage } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

const LANGUAGES: ProgrammingLanguage[] = ['Python', 'C++', 'Java', 'TypeScript', 'C']

interface PersonaConfigCardProps {
  showEmbeddingsToggle?: boolean
}

/**
 * Reusable editor for Language Simplicity, Custom Instructions / Persona,
 * banned words, and coding/role preferences (shared by Settings & Resume Hub).
 */
export const PersonaConfigCard: React.FC<PersonaConfigCardProps> = ({
  showEmbeddingsToggle = false
}) => {
  const settings = useAppStore((s) => s.settings)
  const saveSettings = useAppStore((s) => s.saveSettings)
  const setStatusNotice = useAppStore((s) => s.setStatusNotice)

  const [personaDraft, setPersonaDraft] = useState(settings.persona)
  const [savedMsg, setSavedMsg] = useState(false)

  useEffect(() => {
    setPersonaDraft(settings.persona)
  }, [settings.persona])

  const isDirty = JSON.stringify(personaDraft) !== JSON.stringify(settings.persona)

  const handleSave = async (): Promise<void> => {
    await saveSettings({
      ...settings,
      persona: personaDraft
    })
    setSavedMsg(true)
    setStatusNotice({
      type: 'info',
      text: 'Custom instructions & persona saved locally.'
    })
    setTimeout(() => setSavedMsg(false), 1800)
  }

  return (
    <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-semibold text-slate-100">
          <UserCog className="h-4 w-4 text-amber-400" />
          Custom Instructions, Persona &amp; Language Simplicity
        </h3>
        <span className="text-[10px] text-slate-400">Saved locally &amp; applied to every answer</span>
      </div>

      {/* 3-Level Language Simplicity Selector */}
      <div className="mb-2.5">
        <label className="mb-1 block text-[10px] font-medium text-slate-300">
          Language Simplicity Level
        </label>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
          {LANGUAGE_SIMPLICITY_OPTIONS.map((opt) => {
            const active = (personaDraft.languageSimplicity ?? 'simple-spoken') === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  const nextPersona = {
                    ...personaDraft,
                    languageSimplicity: opt.id as LanguageSimplicity
                  }
                  setPersonaDraft(nextPersona)
                  void saveSettings({
                    ...settings,
                    persona: nextPersona
                  })
                }}
                className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                  active
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-100'
                    : 'border-white/10 bg-slate-950/60 text-slate-300 hover:bg-white/10'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span>{opt.label}</span>
                  {opt.id === 'simple-spoken' && (
                    <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[8.5px] text-amber-200">
                      Default
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[9.5px] leading-snug text-slate-400">
                  {opt.description}
                </div>
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="col-span-2">
          <label className="mb-1 block text-[10px] font-medium text-slate-300">
            Custom Instructions / Speaking Style Prompt
          </label>
          <textarea
            rows={3}
            value={personaDraft.toneInstructions}
            onChange={(e) =>
              setPersonaDraft({ ...personaDraft, toneInstructions: e.target.value })
            }
            placeholder="e.g. Answer in plain spoken English, explain trade-offs simply, mention my FastAPI and Redis work when relevant, keep answers quick to read..."
            className="w-full rounded border border-white/15 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-100 outline-none focus:border-sky-400/50"
          />
        </div>

        <div className="col-span-2">
          <label className="mb-1 block text-[10px] text-slate-400">
            Words / Phrases to Avoid (comma-separated)
          </label>
          <input
            type="text"
            value={personaDraft.avoidPhrases}
            onChange={(e) => setPersonaDraft({ ...personaDraft, avoidPhrases: e.target.value })}
            placeholder="furthermore, utilize, mitigate, leverage, comprehensive..."
            className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 outline-none focus:border-sky-400/50"
          />
        </div>

        <div>
          <label className="mb-1 block text-[10px] text-slate-400">
            Preferred Coding Language
          </label>
          <select
            value={personaDraft.preferredLanguage}
            onChange={(e) =>
              setPersonaDraft({
                ...personaDraft,
                preferredLanguage: e.target.value as ProgrammingLanguage
              })
            }
            className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[10px] text-slate-400">Years of Experience</label>
          <input
            type="text"
            value={personaDraft.yearsExperience}
            onChange={(e) =>
              setPersonaDraft({ ...personaDraft, yearsExperience: e.target.value })
            }
            placeholder="e.g. 4 years"
            className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
          />
        </div>

        <div className="col-span-2">
          <label className="mb-1 block text-[10px] text-slate-400">Target Job Title / Role</label>
          <input
            type="text"
            value={personaDraft.targetRole}
            onChange={(e) => setPersonaDraft({ ...personaDraft, targetRole: e.target.value })}
            placeholder="e.g. Senior Backend Engineer"
            className="w-full rounded border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
          />
        </div>

        {showEmbeddingsToggle && (
          <div className="col-span-2 flex items-center justify-between rounded border border-white/10 bg-slate-950/60 px-2.5 py-1.5">
            <div>
              <div className="text-[11px] font-medium text-slate-200">
                Optional Local Ollama Vector Search Boost
              </div>
              <div className="text-[10px] text-slate-400">
                Only enable if Ollama is running with nomic-embed-text
              </div>
            </div>
            <input
              type="checkbox"
              checked={personaDraft.useOllamaEmbeddings}
              onChange={(e) =>
                setPersonaDraft({
                  ...personaDraft,
                  useOllamaEmbeddings: e.target.checked
                })
              }
              className="h-4 w-4 accent-sky-400"
            />
          </div>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-end gap-2">
        {savedMsg && <span className="text-[11px] text-emerald-400">Saved!</span>}
        <button
          type="button"
          onClick={() => void handleSave()}
          className={`rounded-md px-3 py-1 text-[11px] font-semibold transition ${
            isDirty
              ? 'bg-amber-500/30 text-amber-100 ring-1 ring-amber-400/50 hover:bg-amber-500/45'
              : 'bg-sky-500/25 text-sky-100 hover:bg-sky-500/40'
          }`}
        >
          {isDirty ? 'Save Custom Instructions' : 'Save Style Preferences'}
        </button>
      </div>
    </section>
  )
}
