import React, { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  KeyRound,
  Mic,
  MicOff,
  PlusCircle,
  Send,
  Sparkles,
  Trash2,
  User,
  Volume2,
  X
} from 'lucide-react'
import { getAudioCaptureMode, STT_PROVIDERS } from '../../../shared/constants'
import type { ApiKeysPayload, STTProviderId } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { AudioModeSelector } from './AudioModeSelector'

interface TranscriptViewProps {
  onToggleListening: () => Promise<void>
}

const REQUIRED_KEY_BY_STT: Partial<Record<STTProviderId, keyof ApiKeysPayload>> = {
  'groq-whisper': 'groq',
  'openai-whisper': 'openai',
  deepgram: 'deepgram',
  'gemini-transcribe': 'gemini',
  'gemini-live-transcribe': 'gemini'
}

function dbToPercent(db: number): number {
  return Math.max(0, Math.min(100, Math.round(((db + 60) / 60) * 100)))
}

export const TranscriptView: React.FC<TranscriptViewProps> = ({
  onToggleListening
}) => {
  const settings = useAppStore((s) => s.settings)
  const keyStatuses = useAppStore((s) => s.keyStatuses)
  const isListening = useAppStore((s) => s.isListening)
  const audioLevels = useAppStore((s) => s.audioLevels)
  const statusNotice = useAppStore((s) => s.statusNotice)
  const telemetry = useAppStore((s) => s.telemetry)
  const runtimeSttProvider = useAppStore((s) => s.runtimeSttProvider)
  const transcript = useAppStore((s) => s.transcript)
  const interviewerInterim = useAppStore((s) => s.interviewerInterim)
  const userInterim = useAppStore((s) => s.userInterim)

  const addTranscriptEntry = useAppStore((s) => s.addTranscriptEntry)
  const toggleTranscriptSpeaker = useAppStore((s) => s.toggleTranscriptSpeaker)
  const triggerAnswer = useAppStore((s) => s.triggerAnswer)
  const startNewSession = useAppStore((s) => s.startNewSession)
  const clearTranscript = useAppStore((s) => s.clearTranscript)
  const setStatusNotice = useAppStore((s) => s.setStatusNotice)
  const setActiveTab = useAppStore((s) => s.setActiveTab)

  const [manualText, setManualText] = useState('')
  const [speaker, setSpeaker] = useState<'interviewer' | 'user'>('interviewer')
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [transcript, interviewerInterim, userInterim])

  const handleAddSimulatedLine = async (): Promise<void> => {
    const trimmed = manualText.trim()
    if (!trimmed) return
    setManualText('')
    addTranscriptEntry({
      id: `manual_${Date.now()}`,
      speaker,
      text: trimmed,
      timestamp: Date.now(),
      isFinal: true,
      provider: 'manual'
    })
    if (speaker === 'interviewer') {
      await triggerAnswer({ questionOverride: trimmed })
    }
  }

  const sttMeta = STT_PROVIDERS.find((p) => p.id === settings.stt.provider)
  const requiredKey = REQUIRED_KEY_BY_STT[settings.stt.provider]
  const hasSttKey =
    !requiredKey ||
    (keyStatuses.find((k) => k.provider === requiredKey)?.configured ?? false)

  const configuredSttModel =
    settings.stt.provider === 'groq-whisper'
      ? settings.stt.groqModel
      : settings.stt.provider === 'openai-whisper'
        ? settings.stt.openaiModel
        : settings.stt.provider === 'deepgram'
          ? settings.stt.deepgramModel
          : settings.stt.provider === 'gemini-transcribe'
            ? settings.stt.geminiTranscribeModel
            : settings.stt.provider === 'gemini-live-transcribe'
              ? settings.stt.geminiLiveModel
              : settings.stt.provider === 'local-whisper'
                ? settings.stt.localWhisperModel
                : 'browser'

  const effectiveSttProvider =
    telemetry.activeSttProvider ?? runtimeSttProvider ?? settings.stt.provider
  const effectiveSttMeta = STT_PROVIDERS.find((p) => p.id === effectiveSttProvider)
  const activeSttModel =
    telemetry.activeSttModel ??
    (effectiveSttProvider === settings.stt.provider ? configuredSttModel : 'auto')
  const sttAutoSwitched =
    effectiveSttProvider !== settings.stt.provider ||
    (telemetry.activeSttModel !== null && telemetry.activeSttModel !== configuredSttModel)
  const audioMode = getAudioCaptureMode(settings.audio)

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-slate-900/60 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-200">
            Transcript ({transcript.length})
          </span>
          {settings.overlay.incognitoMode && (
            <span
              title="Incognito Mode active: this call will not be saved to History"
              className="rounded-full bg-purple-500/20 px-1.5 py-0.5 text-[9.5px] font-semibold text-purple-200 ring-1 ring-purple-400/35"
            >
              Incognito
            </span>
          )}
          <button
            onClick={() => setActiveTab('settings')}
            title="Click to configure STT engine in Settings"
            className="flex items-center gap-1 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/10"
          >
            <span>
              {effectiveSttMeta?.name ?? effectiveSttProvider} · {activeSttModel}
            </span>
            {sttAutoSwitched && (
              <span className="rounded bg-amber-500/20 px-1 text-[9px] font-semibold text-amber-300">
                AUTO
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => void onToggleListening()}
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
              isListening
                ? 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
            }`}
          >
            {isListening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            <span>{isListening ? 'Pause' : 'Listen'}</span>
          </button>

          {transcript.length > 0 && (
            <button
              onClick={clearTranscript}
              title="Clear visible transcript list"
              className="flex items-center gap-1 rounded-md bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/15"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            onClick={startNewSession}
            className="flex items-center gap-1 rounded-md bg-white/5 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/15"
          >
            <PlusCircle className="h-3.5 w-3.5" /> New Session
          </button>
        </div>
      </div>

      {/* Live Audio Source Mode & Channel Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-slate-950/50 px-3 py-1.5 text-[10px] text-slate-300">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Audio:
          </span>
          <AudioModeSelector compact />
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Volume2 className="h-3 w-3 text-sky-400" />
            <span className="text-slate-400">Sys:</span>
            {settings.audio.captureSystemAudio ? (
              <>
                <div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-all duration-75 ${
                      audioLevels.interviewerSpeaking ? 'bg-sky-400' : 'bg-sky-600/60'
                    }`}
                    style={{ width: `${dbToPercent(audioLevels.interviewerDb)}%` }}
                  />
                </div>
                <span className="w-9 font-mono text-slate-400">
                  {audioLevels.interviewerDb}dB
                </span>
              </>
            ) : (
              <span className="text-slate-500">Off</span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <Mic className="h-3 w-3 text-emerald-400" />
            <span className="text-slate-400">Mic:</span>
            {settings.audio.captureMicrophone ? (
              <>
                <div className="h-1.5 w-12 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-all duration-75 ${
                      audioLevels.userSpeaking ? 'bg-emerald-400' : 'bg-emerald-600/60'
                    }`}
                    style={{ width: `${dbToPercent(audioLevels.userDb)}%` }}
                  />
                </div>
                <span className="w-9 font-mono text-slate-400">
                  {audioLevels.userDb}dB
                </span>
              </>
            ) : (
              <span className="text-slate-500">Off</span>
            )}
          </div>

          <span className="hidden font-mono text-slate-500 sm:inline">
            VAD: {settings.audio.vadThresholdDb}dB
          </span>
        </div>
      </div>

      {/* Missing STT Key Warning or Active Capture / API Error Banner */}
      {!hasSttKey && (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
          <span className="flex items-center gap-1.5">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            API key for {sttMeta?.name ?? settings.stt.provider} is not configured.
          </span>
          <button
            onClick={() => setActiveTab('settings')}
            className="shrink-0 rounded bg-amber-500/25 px-2 py-0.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-500/40"
          >
            Add Key in Settings
          </button>
        </div>
      )}

      {statusNotice && (
        <div
          className={`flex items-start justify-between gap-2 border-b px-3 py-2 text-[11px] ${
            statusNotice.type === 'error'
              ? 'border-rose-500/35 bg-rose-500/15 text-rose-200'
              : 'border-sky-500/30 bg-sky-500/10 text-sky-200'
          }`}
        >
          <span className="flex items-start gap-1.5">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{statusNotice.text}</span>
          </span>
          <button
            onClick={() => setStatusNotice(null)}
            className="rounded p-0.5 hover:bg-white/10"
            title="Dismiss notice"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto px-3 py-2.5">
        {transcript.length === 0 && !interviewerInterim && !userInterim ? (
          <div className="py-8 text-center text-xs text-slate-400">
            <p className="mb-1.5">
              {isListening
                ? audioMode === 'system'
                  ? 'Listening to system audio [Interviewer]...'
                  : audioMode === 'mic'
                    ? 'Listening to microphone [You]...'
                    : 'Listening for system audio & microphone speech...'
                : 'No utterances captured yet.'}
            </p>
            <p className="text-[11px] text-slate-500">
              Click <span className="font-semibold text-emerald-300">Listen</span> (or press{' '}
              <code className="font-mono text-sky-300">Ctrl+Shift+L</code>) and speak/play audio above{' '}
              <code className="font-mono text-slate-300">{settings.audio.vadThresholdDb} dB</code>, or test with a simulated line below.
            </p>
          </div>
        ) : (
          transcript.map((item) => {
            const isInterviewer = item.speaker === 'interviewer'
            return (
              <div
                key={item.id}
                className={`group rounded-lg border px-2.5 py-2 text-xs ${
                  isInterviewer
                    ? 'border-sky-500/25 bg-sky-500/10'
                    : 'border-emerald-500/20 bg-emerald-500/10'
                }`}
              >
                <div className="mb-1 flex items-center justify-between text-[10px]">
                  <button
                    onClick={() => toggleTranscriptSpeaker(item.id)}
                    title="Click to switch speaker ([Interviewer] ↔ [You])"
                    className={`flex items-center gap-1 rounded px-1 py-0.5 font-bold uppercase tracking-wide transition hover:bg-white/10 ${
                      isInterviewer ? 'text-sky-300' : 'text-emerald-300'
                    }`}
                  >
                    {isInterviewer ? (
                      <Volume2 className="h-3 w-3" />
                    ) : (
                      <User className="h-3 w-3" />
                    )}
                    {isInterviewer
                      ? `[${item.speakerLabel || 'Interviewer'}]`
                      : '[You]'}
                  </button>
                  <div className="flex items-center gap-2 text-slate-400">
                    {typeof item.sttLatencyMs === 'number' && (
                      <span className="font-mono">{item.sttLatencyMs}ms</span>
                    )}
                    <span>{new Date(item.timestamp).toLocaleTimeString()}</span>
                    <button
                      onClick={() => void triggerAnswer({ questionOverride: item.text })}
                      title="Generate AI answer from this line"
                      className="flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-200 opacity-80 transition group-hover:opacity-100 hover:bg-sky-500/35"
                    >
                      <Sparkles className="h-2.5 w-2.5" /> Answer
                    </button>
                  </div>
                </div>
                <p className="leading-relaxed text-slate-100">{item.text}</p>
              </div>
            )
          })
        )}

        {interviewerInterim && (
          <div className="rounded-lg border border-dashed border-sky-400/30 bg-sky-500/5 px-2.5 py-1.5 text-xs italic text-sky-200/80">
            [Interviewer · live] {interviewerInterim}
          </div>
        )}
        {userInterim && (
          <div className="rounded-lg border border-dashed border-emerald-400/30 bg-emerald-500/5 px-2.5 py-1.5 text-xs italic text-emerald-200/80">
            [You · live] {userInterim}
          </div>
        )}
      </div>

      {/* Quick Manual / Simulated Line Input */}
      <div className="flex items-center gap-1.5 border-t border-white/10 bg-slate-950/80 px-3 py-2">
        <select
          value={speaker}
          onChange={(e) => setSpeaker(e.target.value as 'interviewer' | 'user')}
          className="rounded-md border border-white/15 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200 outline-none"
        >
          <option value="interviewer">Interviewer</option>
          <option value="user">You</option>
        </select>
        <input
          type="text"
          value={manualText}
          onChange={(e) => setManualText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleAddSimulatedLine()
          }}
          placeholder="Type simulated interviewer question or note..."
          className="flex-1 rounded-md border border-white/15 bg-slate-900/90 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-400/50"
        />
        <button
          onClick={() => void handleAddSimulatedLine()}
          className="flex items-center gap-1 rounded-md bg-sky-500/25 px-2.5 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/40"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
