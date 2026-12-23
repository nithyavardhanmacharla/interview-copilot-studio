import React, { useEffect, useRef, useState } from 'react'
import { Mic, Play, Send, Volume2, VolumeX } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'
import { MarkdownRenderer } from './MarkdownCodeBlock'

interface MockTurn {
  role: 'user' | 'assistant'
  content: string
}

interface MockPracticeViewProps {
  onToggleListening: () => Promise<void>
}

export const MockPracticeView: React.FC<MockPracticeViewProps> = ({
  onToggleListening
}) => {
  const settings = useAppStore((s) => s.settings)
  const isListening = useAppStore((s) => s.isListening)
  const transcript = useAppStore((s) => s.transcript)
  const documents = useAppStore((s) => s.documents)

  const [history, setHistory] = useState<MockTurn[]>([])
  const [answerDraft, setAnswerDraft] = useState('')
  const [ttsEnabled, setTtsEnabled] = useState(true)
  const [isStreaming, setIsStreaming] = useState(false)
  const [streamingText, setStreamingText] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [lastTranscriptCount, setLastTranscriptCount] = useState(0)

  const activeReqRef = useRef<string | null>(null)

  useEffect(() => {
    const unsub = window.copilotApi.onLlmStreamEvent((ev) => {
      if (ev.requestId !== activeReqRef.current) return
      if (ev.type === 'delta' && ev.text) {
        setStreamingText((prev) => prev + ev.text)
      } else if (ev.type === 'done') {
        setStreamingText((finalText) => {
          if (finalText) {
            setHistory((h) => [...h, { role: 'assistant', content: finalText }])
            if (ttsEnabled && 'speechSynthesis' in window) {
              window.speechSynthesis.cancel()
              const utter = new SpeechSynthesisUtterance(
                finalText.replace(/[*#`]/g, '').slice(0, 600)
              )
              utter.rate = 1.04
              const offline = useAppStore.getState().settings.llm.offline
              const voice = offline ? window.speechSynthesis.getVoices().find((v) => v.localService) : null
              if (voice) utter.voice = voice
              if (!offline || voice) window.speechSynthesis.speak(utter)
              else setErrorMsg('Offline speech requires a local system voice.')
            }
          }
          return ''
        })
        setIsStreaming(false)
        activeReqRef.current = null
      } else if (ev.type === 'error') {
        setErrorMsg(ev.error || 'Mock interviewer stream failed.')
        setIsStreaming(false)
        activeReqRef.current = null
      }
    })
    return unsub
  }, [ttsEnabled])

  useEffect(() => () => {
    window.speechSynthesis?.cancel()
    if (activeReqRef.current) void window.copilotApi.abortLlmStream(activeReqRef.current)
  }, [])

  // Pull spoken user mic lines since the last question
  useEffect(() => {
    if (transcript.length > lastTranscriptCount) {
      const newOnes = transcript
        .slice(lastTranscriptCount)
        .filter((t) => t.speaker === 'user')
        .map((t) => t.text)
      if (newOnes.length > 0) {
        setAnswerDraft((prev) => [prev, ...newOnes].filter(Boolean).join(' '))
      }
      setLastTranscriptCount(transcript.length)
    }
  }, [transcript, lastTranscriptCount])

  const sendTurn = async (userContent: string, nextHistory: MockTurn[]): Promise<void> => {
    const reqId = `mock_${Date.now()}`
    activeReqRef.current = reqId
    setIsStreaming(true)
    setStreamingText('')
    setErrorMsg(null)

    await window.copilotApi.startLlmStream({
      requestId: reqId,
      mode: 'mock',
      question: userContent,
      transcriptContext: '',
      mockHistory: nextHistory
    })
  }

  const handleStartMock = async (): Promise<void> => {
    const starterPrompt = `Begin a mock interview for a ${settings.persona.targetRole} candidate (${settings.persona.yearsExperience}). Ground your first question directly in the candidate's Resume and Job Description context.`
    const nextHistory: MockTurn[] = [{ role: 'user', content: starterPrompt }]
    setHistory([])
    setLastTranscriptCount(transcript.length)
    await sendTurn(starterPrompt, nextHistory)
  }

  const handleSubmitCandidateAnswer = async (): Promise<void> => {
    const trimmed = answerDraft.trim()
    if (!trimmed || isStreaming) return
    const nextHistory: MockTurn[] = [
      ...history,
      { role: 'user', content: trimmed }
    ]
    setHistory(nextHistory)
    setAnswerDraft('')
    setLastTranscriptCount(transcript.length)
    await sendTurn(trimmed, nextHistory)
  }

  return (
    <div className="flex h-full flex-col overflow-hidden text-xs">
      <div className="flex items-center justify-between border-b border-white/10 bg-slate-900/50 px-3 py-2">
        <div>
          <div className="font-semibold text-slate-100">Solo Prep Mock Interviewer</div>
          <div className="text-[10px] text-slate-400">
            Grounded in {documents.length} context doc(s) · {settings.persona.targetRole}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => {
              const next = !ttsEnabled
              setTtsEnabled(next)
              if (!next && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel()
              }
            }}
            title="Toggle Spoken Interviewer Voice (TTS)"
            className={`rounded-md p-1.5 ${
              ttsEnabled
                ? 'bg-sky-500/20 text-sky-300'
                : 'bg-white/5 text-slate-400'
            }`}
          >
            {ttsEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>
          <button
            disabled={isStreaming}
            onClick={() => void handleStartMock()}
            className="flex items-center gap-1 rounded-md bg-emerald-500/25 px-2.5 py-1 font-semibold text-emerald-100 hover:bg-emerald-500/35 disabled:opacity-40"
          >
            <Play className="h-3 w-3" /> {history.length === 0 ? 'Start Interview' : 'New Question'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="mx-3 mt-2 rounded border border-rose-500/35 bg-rose-500/15 px-2.5 py-1.5 text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="flex-1 space-y-2.5 overflow-y-auto px-3 py-2.5">
        {history.length === 0 && !streamingText && !isStreaming ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center text-slate-400">
            <p className="max-w-sm leading-relaxed">
              Practice solo before your real call. The AI interviewer uses your Resume and Job Description to ask realistic follow-ups and critique your spoken or typed answers.
            </p>
            <button
              onClick={() => void handleStartMock()}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-500/25 px-3.5 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/35"
            >
              <Play className="h-3.5 w-3.5" /> Start Mock Interview
            </button>
          </div>
        ) : (
          history.map((turn, idx) => (
            <div
              key={idx}
              className={`rounded-xl border px-3 py-2 ${
                turn.role === 'assistant'
                  ? 'border-sky-500/25 bg-sky-500/10'
                  : 'border-emerald-500/25 bg-emerald-500/10'
              }`}
            >
              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {turn.role === 'assistant' ? 'AI Interviewer & Feedback' : 'Your Response'}
              </div>
              {turn.role === 'assistant' ? (
                <MarkdownRenderer content={turn.content} fontSize={settings.overlay.fontSize - 1} />
              ) : (
                <p className="text-slate-100">{turn.content}</p>
              )}
            </div>
          ))
        )}

        {streamingText ? (
          <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2">
            <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-sky-300">
              AI Interviewer (speaking...)
            </div>
            <MarkdownRenderer content={streamingText} fontSize={settings.overlay.fontSize - 1} isStreaming />
          </div>
        ) : isStreaming ? (
          <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-200 animate-pulse">
            AI Interviewer is preparing the next question...
          </div>
        ) : null}
      </div>

      <div className="space-y-1.5 border-t border-white/10 bg-slate-950/80 px-3 py-2">
        <textarea
          rows={2}
          value={answerDraft}
          onChange={(e) => setAnswerDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void handleSubmitCandidateAnswer()
            }
          }}
          placeholder="Speak into your mic or type your answer (Enter to send, Shift+Enter for new line)..."
          className="w-full rounded-md border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-400/50"
        />
        <div className="flex items-center justify-between">
          <button
            onClick={() => void onToggleListening()}
            className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold ${
              isListening
                ? 'bg-rose-500/25 text-rose-200'
                : 'bg-white/10 text-slate-200 hover:bg-white/15'
            }`}
          >
            <Mic className="h-3.5 w-3.5" />
            {isListening ? 'Stop Mic Recording' : 'Record Answer via Mic'}
          </button>
          <button
            disabled={isStreaming || !answerDraft.trim()}
            onClick={() => void handleSubmitCandidateAnswer()}
            className="flex items-center gap-1 rounded-md bg-sky-500/25 px-3 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/40 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" /> Submit for Feedback
          </button>
        </div>
      </div>
    </div>
  )
}
