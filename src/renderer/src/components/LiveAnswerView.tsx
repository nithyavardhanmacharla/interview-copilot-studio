import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownToLine, ArrowRight, AudioLines, BookOpen, Camera, Check, ChevronDown,
  Code2, Copy, Cpu, Ellipsis, Eraser, Layers, Minus, Pencil, Pin, Plus, SendHorizontal,
  Square, UserCheck, X
} from 'lucide-react'
import { SAMPLE_TEST_QUESTIONS } from '../../../shared/constants'
import type { RefineAction } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { extractText, MarkdownRenderer } from './MarkdownCodeBlock'
import { separateSpokenSections } from './readerMarkdown'
import { KeySetup, ProviderBar } from './LiveTools'
import '../styles/live.css'

const SPOKEN_SECTIONS = {
  p({ children }: React.PropsWithChildren) {
    const lead = extractText(children).trimStart()
    const style = /^(?:Start saying|TL;DR|1\. One-Line Intuition):/i.test(lead) ? 'reader-lead'
      : /^Simple example:/i.test(lead) ? 'reader-example'
        : /^Key points:/i.test(lead) ? 'reader-points' : undefined
    return <p className={style}>{children}</p>
  },
  strong({ children }: React.PropsWithChildren) {
    const label = extractText(children).trim()
    if (/^(?:Start saying|Key points|Simple example|TL;DR):$/i.test(label)) {
      return <strong className="reader-label">{label.slice(0, -1)}</strong>
    }
    return <strong className="reader-keyword">{children}</strong>
  }
}

const samples = {
  behavioral: { name: 'Resolving conflict', Icon: UserCheck },
  technical: { name: 'React memory leaks', Icon: Cpu },
  coding: { name: 'LRU cache', Icon: Code2 },
  'system-design': { name: 'API rate limiter', Icon: Layers }
}

type LiveProps = { onToggleListening: () => Promise<void> }

function ReadyView({ onToggleListening }: LiveProps) {
  const listening = useAppStore(s => s.isListening)
  const audio = useAppStore(s => s.settings.audio)
  const provider = useAppStore(s => s.settings.llm.provider)
  const docCount = useAppStore(s => s.documents.length)
  const source = audio.captureSystemAudio ? 'system audio' : 'your microphone'
  const hint = audio.captureSystemAudio && audio.captureMicrophone
    ? 'System audio triggers answers. Your mic captures your replies.'
    : audio.captureSystemAudio ? 'Questions from your computer’s audio trigger answers.'
      : 'Ask a question into your mic, then pause briefly.'
  return <div className="reader-ready">
    <div className="reader-intro">
      <span className={'reader-wave' + (listening ? ' active' : '')} aria-hidden="true">
        {[8, 17, 26, 13, 34, 21, 12, 21, 8].map((h, i) => <i key={i} style={{ height: h, animationDelay: i * 0.11 + 's' }} />)}
      </span>
      <h1>{listening ? 'Listening for a question' : 'Ready when you are'}</h1>
      <p>{audio.autoTriggerAnswer ? hint : 'Capture ' + source + ', then press Ask when you’re ready.'}</p>
      {!listening && <button className="reader-primary" onClick={() => void onToggleListening()}>
        <AudioLines size={16} />Start listening
      </button>}
    </div>
    <KeySetup key={provider} />
    <div className="reader-samples">
      <div className="mb-2 flex items-center justify-between">
        <h2>Try a question</h2>
        <button className="flex items-center gap-1.5 text-xs text-teal-200" onClick={() => useAppStore.getState().setActiveTab('context')}>
          <BookOpen size={13} />{docCount ? 'Resume & notes' : 'Add resume'}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {SAMPLE_TEST_QUESTIONS.map(sample => {
          const { Icon, name } = samples[sample.mode]
          return <button className="reader-sample" key={sample.mode} title={sample.question}
            onClick={() => {
              const s = useAppStore.getState()
              s.setMode(sample.mode)
              void s.triggerAnswer({ questionOverride: sample.question })
            }}>
            <Icon size={16} /><span>{name}</span><ArrowRight size={13} />
          </button>
        })}
      </div>
    </div>
  </div>
}

function NextQuestion({ edit }: { edit: (value: string) => void }) {
  const listening = useAppStore(s => s.isListening)
  const text = useAppStore(s => s.pendingAutoQuestion)
  const streaming = useAppStore(s => s.isStreaming)
  const held = useAppStore(s => s.answerHeld)
  const mic = useAppStore(s => !s.settings.audio.captureSystemAudio)
  const interim = useAppStore(s => mic ? s.userInterim : s.interviewerInterim)
  const speaking = useAppStore(s => mic ? s.audioLevels.userSpeaking : s.audioLevels.interviewerSpeaking)
  const focus = useAppStore(s => s.focusMode)
  const message = [text, listening && interim].filter(Boolean).join(' ') ||
    (listening && speaking ? (mic ? 'Hearing your microphone…' : 'Hearing system audio…') : '')
  if (!message) return null
  return <div className="reader-next">
    <AudioLines size={15} className="shrink-0 text-teal-300" />
    <button className="truncate text-left" title={message} disabled={!text || focus} onClick={() => edit(text)}>{message}</button>
    {text && <button disabled={streaming} className="ml-auto shrink-0 font-semibold text-teal-200" onClick={() => void useAppStore.getState().triggerAnswer()}>
      {streaming ? 'Queued' : held ? 'Answer next' : 'Answer'}
    </button>}
    {text && <button title="Dismiss pending question" onClick={() => useAppStore.setState({ pendingAutoQuestion: '' })}><X size={13} /></button>}
  </div>
}

function Waiting() {
  const status = useAppStore(s => s.streamingStatusText)
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const start = performance.now()
    const timer = setInterval(() => setElapsed((performance.now() - start) / 1000), 250)
    return () => clearInterval(timer)
  }, [])
  return <div role="status" className="reader-wait">
    <div className="flex items-center gap-2 text-sm text-teal-200">
      <span className="h-2 w-2 animate-pulse rounded-full bg-teal-300" />
      <span className="min-w-0 flex-1">{status || 'Writing your answer…'}</span>
      <span className="text-xs tabular-nums text-slate-400">{elapsed.toFixed(1)}s</span>
    </div>
    <div /><div /><div />
  </div>
}

function ReadingControls() {
  const overlay = useAppStore(s => s.settings.overlay)
  const held = useAppStore(s => s.answerHeld)
  const toggle = useAppStore(s => s.toggleAnswerHold)
  const update = (patch: Partial<typeof overlay>) => {
    const s = useAppStore.getState()
    void s.saveSettings({ ...s.settings, overlay: { ...s.settings.overlay, ...patch } })
  }
  return <div className="reader-controls">
    <button aria-pressed={held} title="Keep this answer on screen while more questions arrive" onClick={toggle}>
      <Pin size={13} />{held ? 'Held' : 'Hold'}
    </button>
    <button title="Follow the latest line while writing" aria-pressed={overlay.autoScroll}
      onClick={() => update({ autoScroll: !overlay.autoScroll })}><ArrowDownToLine size={14} /></button>
    <button title="Smaller answer text" disabled={overlay.fontSize <= 11} onClick={() => update({ fontSize: overlay.fontSize - 1 })}><Minus size={14} /></button>
    <span className="tabular-nums" title="Answer size in pixels">{overlay.fontSize}</span>
    <button title="Larger answer text" disabled={overlay.fontSize >= 22} onClick={() => update({ fontSize: overlay.fontSize + 1 })}><Plus size={14} /></button>
  </div>
}

const moreActions: [RefineAction, string][] = [['deeper', 'Explain in depth'], ['add-code', 'Add code'], ['add-diagram', 'Add diagram']]

function AnswerActions() {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const streaming = useAppStore(s => s.isStreaming)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(useAppStore.getState().currentAnswer)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      useAppStore.getState().setStatusNotice({ type: 'error', text: 'Could not copy the answer. Select the text and press Ctrl+C.' })
    }
  }
  const refine = (refineAction: RefineAction) => {
    const s = useAppStore.getState()
    setOpen(false)
    void s.triggerAnswer({ questionOverride: s.currentQuestion, previousAnswer: s.currentAnswer, refineAction, keepQueue: true, imagesOverride: [] })
  }
  return <div className="reader-actions">
    <button disabled={streaming} onClick={() => refine('simple')}>Simpler</button>
    <button disabled={streaming} onClick={() => refine('shorter')}>Shorter</button>
    <button disabled={streaming} onClick={() => refine('example')}>Example</button>
    <button disabled={streaming} title="More answer options" aria-expanded={open} onClick={() => setOpen(!open)}><Ellipsis size={16} /></button>
    {open && <><button className="fixed inset-0 z-20 cursor-default !bg-transparent" aria-label="Close options" onClick={() => setOpen(false)} />
      <div className="reader-menu" onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}>
        {moreActions.map(([id, name]) => <button key={id} disabled={streaming} onClick={() => refine(id)}>{name}</button>)}
      </div></>}
    <button className="ml-auto" title="Copy answer" onClick={() => void copy()}>
      {copied ? <Check size={15} /> : <Copy size={15} />}<span className="hidden min-[450px]:inline">{copied ? 'Copied' : 'Copy'}</span>
    </button>
    <button title="Clear question and answer" onClick={() => void useAppStore.getState().clearActiveBuffer()}><Eraser size={15} /></button>
  </div>
}

function Attachments() {
  const queue = useAppStore(s => s.screenshotQueue)
  if (!queue.length) return null
  return <div className="reader-shots">
    {queue.map(shot => <button key={shot.id} title={'Remove ' + shot.label} className="flex shrink-0 items-center gap-1"
      onClick={() => useAppStore.getState().removeScreenshot(shot.id)}>
      <img className="h-7 w-10 rounded object-cover" alt={shot.label} src={shot.dataUrl} /><X size={12} />
    </button>)}
    <button className="ml-auto shrink-0" onClick={() => useAppStore.getState().clearScreenshots()}>Clear all</button>
  </div>
}

export function LiveAnswerView({ onToggleListening }: LiveProps) {
  const question = useAppStore(s => s.currentQuestion)
  const answer = useAppStore(s => s.currentAnswer)
  const streaming = useAppStore(s => s.isStreaming)
  const heldNext = useAppStore(s => s.answerHeld && !!s.pendingAutoQuestion)
  const focus = useAppStore(s => s.focusMode)
  const overlay = useAppStore(s => s.settings.overlay)
  const shots = useAppStore(s => s.screenshotQueue.length)
  const notice = useAppStore(s => s.statusNotice)
  const scroll = useAppStore(s => s.scrollTrigger)
  const activeId = useAppStore(s => s.activeRequestId)
  const imageCount = useAppStore(s => s.activeImageCount)
  const [draft, setDraft] = useState('')
  const [expanded, setExpanded] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const markdown = useMemo(() => separateSpokenSections(answer), [answer])
  const reading = !!(question || answer || streaming)
  const state = useAppStore.getState

  useEffect(() => {
    if (notice?.type !== 'info') return
    const id = setTimeout(() => { if (state().statusNotice === notice) state().setStatusNotice(null) }, 5500)
    return () => clearTimeout(id)
  }, [notice])
  useLayoutEffect(() => {
    if (!activeId && question) return
    if (area.current) area.current.scrollTop = 0
    follow.current = true
    setExpanded(false)
  }, [activeId, question])
  useLayoutEffect(() => {
    if (overlay.autoScroll) follow.current = true
  }, [overlay.autoScroll])
  useLayoutEffect(() => {
    if (overlay.autoScroll && streaming && follow.current && area.current) {
      area.current.scrollTop = area.current.scrollHeight
    }
  }, [answer, streaming, overlay.autoScroll])
  useEffect(() => {
    if (!scroll.seq) return
    follow.current = false
    area.current?.scrollBy({ top: scroll.direction === 'down' ? 160 : -160, behavior: 'smooth' })
  }, [scroll])
  const edit = (text: string) => {
    setDraft(text)
    input.current?.focus()
  }
  const attach = async () => {
    const s = state()
    if (s.sessionTransitioning) return
    try {
      const capture = await window.copilotApi.captureFullScreen()
      if (s.sessionEpoch === state().sessionEpoch) s.addScreenshot(capture.dataUrl, 'Capture ' + (shots + 1))
    } catch { s.setStatusNotice({ type: 'error', text: 'Unable to attach a screenshot. Check the selected display.' }) }
  }
  const submit = () => {
    if (streaming || state().sessionTransitioning) return
    const text = draft.trim() || (shots ? 'Solve the question in the attached screenshots.' : undefined)
    setDraft('')
    void state().triggerAnswer({ questionOverride: text })
  }
  const stop = () => {
    useAppStore.setState({ isStreaming: false, activeRequestId: null, streamingStatusText: null })
    if (activeId) void window.copilotApi.abortLlmStream(activeId)
  }
  return <section className={'reader' + (focus ? ' focused' : '')} aria-label="Live answers">
    {notice && <div className={'reader-alert ' + notice.type} role="status">
      <span title={notice.text}>{notice.text}</span>
      <button title="Dismiss message" onClick={() => state().setStatusNotice(null)}><X size={14} /></button>
    </div>}
    {reading && <div className="reader-question">
      <div className="flex items-center justify-between">
        <h2>Question</h2>
        <ReadingControls />
      </div>
      <div className="flex items-start gap-1">
        <button className="flex min-w-0 flex-1 items-start gap-1 text-left" aria-expanded={expanded} title={question} onClick={() => setExpanded(!expanded)}>
          <span className={expanded ? 'max-h-[18vh] overflow-y-auto' : 'line-clamp-2'}>{question}</span>
          <ChevronDown size={14} className={'mt-1 shrink-0 text-slate-400 ' + (expanded ? 'rotate-180' : '')} />
        </button>
        {!focus && <button title="Edit this question" className="p-1 text-slate-400 hover:text-white" onClick={() => edit(question)}><Pencil size={13} /></button>}
      </div>
    </div>}
    <div className="reader-scroll" tabIndex={0} ref={area}
      onWheel={e => { if (e.deltaY < 0) follow.current = false }}
      onScroll={e => {
        const el = e.currentTarget
        follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 12
      }}>
      {!reading ? <ReadyView onToggleListening={onToggleListening} />
        : answer ? <div className="reader-answer" aria-busy={streaming}>
          <MarkdownRenderer content={markdown} fontSize={overlay.fontSize} isStreaming={streaming}
            cueMode={overlay.cueMode} componentsOverride={SPOKEN_SECTIONS} />
          {streaming && <span className="inline-block h-3 w-1 animate-pulse rounded-sm bg-teal-300" />}
        </div>
        : streaming ? <Waiting />
        : <div className="space-y-3 p-4 text-sm text-slate-300">
          <p>{imageCount ? 'Attach the screenshot again to retry.' : 'No answer was generated.'}</p>
          {!imageCount && <button className="reader-primary" onClick={() => void state().triggerAnswer({ questionOverride: question })}>Try again</button>}
          <button className="ml-3" onClick={() => void state().clearActiveBuffer()}>Clear</button>
          <KeySetup key={state().settings.llm.provider} />
        </div>}
    </div>
    {answer && !focus && <AnswerActions />}
    <NextQuestion edit={edit} />
    {(!focus || shots > 0) && <>
      <Attachments />
      <form className="reader-compose" onSubmit={e => { e.preventDefault(); submit() }}>
        <button type="button" title="Attach a screenshot to your question" onClick={() => void attach()}><Camera size={17} /></button>
        <input ref={input} placeholder={shots ? 'Ask about the screenshots…' : reading ? 'Ask another question…' : 'Type a question…'} aria-label="Ask a question"
          value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setDraft('') }} />
        {draft && <button type="button" title="Clear text" onClick={() => edit('')}><X size={14} /></button>}
        {streaming ? <button key="stop" type="button" className="reader-stop" onClick={stop}><Square size={12} fill="currentColor" />Stop</button>
          : <button key="ask" type="submit" className="reader-primary"><SendHorizontal size={14} />{shots ? 'Solve (' + shots + ')' : heldNext && !draft ? 'Next' : 'Ask'}</button>}
      </form>
      <ProviderBar />
    </>}
  </section>
}
