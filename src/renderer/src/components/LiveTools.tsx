import { useState } from 'react'
import { ChevronUp, Clock3, Expand, KeyRound, Zap } from 'lucide-react'
import { GROQ_DEFAULT_MODEL, GROQ_WHISPER_MODEL, LLM_PROVIDERS, STT_PROVIDERS } from '../../../shared/constants'
import { useAppStore } from '../store/useAppStore'

export function KeySetup() {
  const provider = useAppStore(s => s.settings.llm.provider)
  const custom = useAppStore(s => s.settings.llm.customApis.find(a => a.id === s.settings.llm.activeCustomApiId) ?? s.settings.llm.customApis[0])
  const keys = useAppStore(s => s.keyStatuses)
  const customKeys = useAppStore(s => s.customKeyStatuses)
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  if (provider === 'ollama' || (provider === 'custom'
    ? custom && (!custom.needsKey || customKeys.some(k => k.id === custom.id && k.configured))
    : keys.some(k => k.provider === provider && k.configured))) return null
  const name = provider === 'custom' ? custom?.name || 'Custom API' : LLM_PROVIDERS.find(p => p.id === provider)?.name
  const save = async () => {
    if (!value.trim() || saving) return
    const s = useAppStore.getState()
    setSaving(true)
    try {
      if (provider === 'custom' && custom) await s.saveCustomApiKey(custom.id, value.trim())
      else if (provider !== 'custom') await s.saveApiKey(provider, value.trim())
      setValue('')
      s.setStatusNotice({ type: 'info', text: name + (keys[0]?.encryptionAvailable === false ? ' key saved in memory only.' : ' key saved locally.') })
    } catch (e) {
      s.setStatusNotice({ type: 'error', text: String(e) })
    } finally { setSaving(false) }
  }
  return <form className="reader-setup" onSubmit={e => { e.preventDefault(); void save() }}>
    <div className="flex items-center gap-2">
      <KeyRound size={15} />Connect {name}
      <button type="button" className="ml-auto text-teal-200" onClick={() => useAppStore.getState().setActiveTab('settings')}>Settings</button>
    </div>
    {(provider !== 'custom' || custom) && <div className="mt-2 flex gap-2">
      <input type="password" autoComplete="off" aria-label="API key" placeholder="Paste API key" value={value}
        className="min-w-0 flex-1 rounded-md bg-black/30 px-2 py-1.5" onChange={e => setValue(e.target.value)} />
      <button disabled={saving || !value.trim()} className="reader-primary">Save key</button>
    </div>}
  </form>
}

export function ProviderBar() {
  const settings = useAppStore(s => s.settings)
  const telemetry = useAppStore(s => s.telemetry)
  const runtime = useAppStore(s => s.runtimeSttProvider)
  const hasQuestion = useAppStore(s => !!s.currentQuestion && !s.activeImageCount)
  const hasAnswer = useAppStore(s => !!s.currentAnswer)
  const keys = useAppStore(s => s.keyStatuses)
  const [open, setOpen] = useState(false)
  const { llm, stt } = settings
  const active = telemetry.activeLlmProvider ?? llm.provider
  const activeStt = runtime ?? telemetry.activeSttProvider ?? stt.provider
  const custom = llm.customApis.find(a => a.id === llm.activeCustomApiId) ?? llm.customApis[0]
  const model = telemetry.activeLlmModel ?? (active === 'custom' ? custom?.model
    : active === 'openrouter' ? llm.openrouterCustomModel || llm.models.openrouter : llm.models[active])
  const label = model === GROQ_DEFAULT_MODEL ? 'GPT-OSS 20B' : model || active
  const audio = STT_PROVIDERS.find(p => p.id === activeStt)?.name ?? activeStt
  const time = hasAnswer ? telemetry.speechToAnswerMs ?? telemetry.ttftMs : null
  const details = [active + ' / ' + label, 'Transcription ' + (telemetry.sttLatencyMs ?? '–') + ' ms',
    'First token ' + (telemetry.ttftMs ?? '–') + ' ms', 'Total generation ' + (telemetry.totalMs ?? '–') + ' ms',
    ...telemetry.ragSources].join('\n')
  const change = async (choice: 'groq' | 'whisper' | 'flash' | 'hydrogen') => {
    const s = useAppStore.getState()
    setOpen(false)
    if (s.settings.llm.offline) return
    const next = structuredClone(s.settings)
    if (choice === 'whisper') {
      next.stt.provider = 'groq-whisper'
      next.stt.groqModel = GROQ_WHISPER_MODEL
      next.audio.silenceDurationMs = 450
      next.audio.maxChunkDurationMs = 6500
      next.audio.autoQuestionLlmCheck = false
    } else if (choice === 'groq') {
      next.llm.provider = 'groq'
      next.llm.models.groq = GROQ_DEFAULT_MODEL
    } else {
      next.llm.provider = 'gemini'
      next.llm.models.gemini = choice === 'flash' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen'
      next.llm.geminiThinkingLevel = choice === 'flash' ? 'minimal' : 'low'
    }
    await s.saveSettings(next)
    const after = useAppStore.getState()
    if (choice !== 'whisper' && hasQuestion && after.sessionEpoch === s.sessionEpoch &&
        after.activeRequestId === s.activeRequestId && after.settings.llm.models[next.llm.provider] === next.llm.models[next.llm.provider] &&
        after.currentQuestion === s.currentQuestion && !after.settings.llm.offline &&
        after.settings.llm.provider === next.llm.provider) {
      await after.triggerAnswer({ questionOverride: s.currentQuestion, imagesOverride: [], keepQueue: true })
    }
  }
  return <div className="reader-foot" title={details}>
    <button className="flex min-w-0 items-center gap-1" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Change providers">
      <Zap size={12} className="shrink-0 text-teal-300" />
      <span className="truncate">{audio} · {label}</span>
      <ChevronUp size={13} className="shrink-0" />
    </button>
    {hasAnswer && telemetry.ragSources.length > 0 && <span className="truncate" title={telemetry.ragSources.join(', ')}>+{telemetry.ragSources.length} sources</span>}
    {time != null && <span className="ml-auto flex shrink-0 items-center gap-1 tabular-nums"
      title={telemetry.speechToAnswerMs != null ? 'End of speech to first word' : 'Time to first word'}>
      <Clock3 size={11} />{(time / 1000).toFixed(2)}s
    </span>}
    <button title="Expand window" className={time == null ? 'ml-auto' : ''} onClick={() => void window.copilotApi.setWindowSize(640, 720)}><Expand size={12} /></button>
    {open && <><button className="fixed inset-0 z-20 cursor-default" aria-label="Close provider menu" onClick={() => setOpen(false)} />
      <div className="reader-menu" onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}>
        {!llm.offline && keys.some(k => k.provider === 'groq' && k.configured) && <>
          <button onClick={() => void change('groq')}>{hasQuestion ? 'Retry with ' : ''}GPT-OSS 20B</button>
          <button onClick={() => void change('whisper')}>Use Groq Whisper</button>
        </>}
        {!llm.offline && keys.some(k => k.provider === 'gemini' && k.configured) && <>
          <button onClick={() => void change('flash')}>{hasQuestion ? 'Retry with ' : ''}Gemini Flash Lite</button>
          <button onClick={() => void change('hydrogen')}>{hasQuestion ? 'Retry with ' : ''}Gemini Hydrogen</button>
        </>}
        <button onClick={() => useAppStore.getState().setActiveTab('settings')}>Provider settings</button>
      </div></>}
  </div>
}
