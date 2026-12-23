import { DEFAULT_SETTINGS, GROQ_DEFAULT_MODEL, GROQ_WHISPER_MODEL } from '../../../shared/constants'
import { enterOffline, isLoopbackUrl, leaveOffline } from '../../../shared/offline'
import { useAppStore } from '../store/useAppStore'

const geminiProfiles = [
  {
    label: '⚡ Turbo', model: 'gemini-3.5-flash-lite', thinking: 'minimal',
    pause: 450, tokens: 1100, hint: 'Fast replies',
    active: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
  },
  {
    label: '⚖ Balanced', model: 'gemini-4-hydrogen', thinking: 'low',
    pause: 550, tokens: 1400, hint: 'Gemini 4 Hydrogen',
    active: 'border-sky-400/50 bg-sky-500/20 text-sky-100'
  },
  {
    label: '🧠 Deep', model: 'gemini-4-carbon', thinking: 'high',
    pause: null, tokens: 2000, hint: 'Hard coding / design',
    active: 'border-indigo-400/50 bg-indigo-500/20 text-indigo-100'
  }
] as const

const buttonStyle = 'rounded-lg border px-2 py-2 text-left transition disabled:opacity-40'
const inactive = 'border-white/10 bg-slate-950/60 text-slate-300 hover:bg-white/10'
const active = 'border-amber-400/60 bg-amber-500/20 text-amber-100'

export function SpeedProfiles() {
  const settings = useAppStore((s) => s.settings)
  const saveSettings = useAppStore((s) => s.saveSettings)
  const hasGroq = useAppStore((s) => s.keyStatuses.some((k) => k.provider === 'groq' && k.configured))
  const { audio, stt, llm } = settings
  const instantSelected = llm.provider === 'groq' && llm.models.groq === GROQ_DEFAULT_MODEL &&
    stt.provider === 'groq-whisper' && stt.groqModel === GROQ_WHISPER_MODEL
  const blocked = !isLoopbackUrl(llm.ollamaBaseUrl) || !isLoopbackUrl(stt.localWhisperUrl)

  return (
    <>
      <div className="mb-3 grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        <button
          disabled={llm.offline}
          onClick={() => {
            if (!hasGroq) {
              useAppStore.getState().setStatusNotice({ type: 'info', text: 'Add a Groq API key below to use Instant.' })
            }
            void saveSettings({
              ...settings,
              audio: {
                ...audio, vadThresholdDb: -54, silenceDurationMs: DEFAULT_SETTINGS.audio.silenceDurationMs,
                minSpeechDurationMs: 150, maxChunkDurationMs: DEFAULT_SETTINGS.audio.maxChunkDurationMs,
                autoQuestionLlmCheck: false
              },
              stt: { ...stt, provider: 'groq-whisper', groqModel: GROQ_WHISPER_MODEL },
              llm: { ...llm, provider: 'groq', models: { ...llm.models, groq: GROQ_DEFAULT_MODEL } }
            })
          }}
          aria-pressed={instantSelected}
          className={`${buttonStyle} ${instantSelected ? active : inactive}`}
        >
          <div className="font-semibold">⚡ Instant</div>
          <div className="text-[10px] text-slate-300">GPT-OSS 20B + Groq Whisper</div>
        </button>
        {geminiProfiles.map((profile) => (
          <button
            key={profile.model}
            disabled={llm.offline}
            onClick={() => void saveSettings({
              ...settings,
              audio: { ...audio, silenceDurationMs: profile.pause ?? audio.silenceDurationMs },
              llm: {
                ...llm, provider: 'gemini', models: { ...llm.models, gemini: profile.model },
                geminiThinkingLevel: profile.thinking, maxTokens: profile.tokens
              }
            })}
            className={`${buttonStyle} ${llm.provider === 'gemini' && llm.models.gemini === profile.model ? profile.active : inactive}`}
          >
            <div className="font-semibold">{profile.label}</div>
            <div className="text-[9.5px] text-slate-400">{profile.hint}</div>
          </button>
        ))}
        <button
          aria-pressed={llm.offline}
          onClick={() => void saveSettings(llm.offline ? leaveOffline(settings) : enterOffline(settings))}
          className={`${buttonStyle} ${llm.offline ? active : inactive}`}
        >
          <div className="font-semibold">{llm.offline ? 'Exit Offline' : '🔒 Offline'}</div>
          <div className="text-[9.5px] text-slate-400">
            {llm.offline ? 'Restore providers' : 'Ollama + Whisper'}
          </div>
        </button>
      </div>
      {llm.offline ? (
        <p role="status" className="mb-2 text-[10.5px] text-amber-200">
          {blocked
            ? 'Offline mode blocked a remote URL. Set Ollama here and Whisper in Audio to localhost or a loopback IP.'
            : 'Offline mode uses local Ollama and Whisper servers only. Exit Offline to restore your previous providers.'}
        </p>
      ) : llm.provider === 'ollama' && (
        <p className="mb-2 text-[10.5px] text-amber-200">
          Ollama is selected. Choose Offline to disable cloud speech and model fallback.
        </p>
      )}
    </>
  )
}
