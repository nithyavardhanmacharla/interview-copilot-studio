import React, { useState } from 'react'
import { Download, FileCheck, FolderOpen, Sparkles, Trash2 } from 'lucide-react'
import type { InterviewSession } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { MarkdownRenderer } from './MarkdownCodeBlock'

function formatSessionAsMarkdown(session: InterviewSession): string {
  const lines: string[] = [
    `# ${session.title}`,
    `- **Date:** ${new Date(session.startedAt).toLocaleString()}`,
    `- **Mode:** ${session.mode}`,
    ''
  ]

  if (session.debriefMarkdown) {
    lines.push('## Post-Call Debrief', session.debriefMarkdown, '')
  }

  lines.push('## Questions & AI Guidance')
  if (session.qaItems.length === 0) {
    lines.push('_No Q&A generated._', '')
  } else {
    session.qaItems.forEach((qa, idx) => {
      lines.push(
        `### ${idx + 1}. ${qa.question}`,
        `> Mode: ${qa.mode} · TTFT: ${qa.ttftMs ?? '—'}ms`,
        '',
        qa.answerMarkdown,
        ''
      )
    })
  }

  lines.push('## Full Transcript')
  if (session.transcript.length === 0) {
    lines.push('_No transcript recorded._')
  } else {
    session.transcript.forEach((t) => {
      const who = t.speaker === 'interviewer' ? 'Interviewer' : 'You'
      lines.push(`- **[${who}]** (${new Date(t.timestamp).toLocaleTimeString()}): ${t.text}`)
    })
  }

  return lines.join('\n')
}

export const HistoryView: React.FC = () => {
  const sessions = useAppStore((s) => s.sessions)
  const loadSession = useAppStore((s) => s.loadSession)
  const deleteSession = useAppStore((s) => s.deleteSession)
  const updateSessionDebrief = useAppStore((s) => s.updateSessionDebrief)
  const setStatusNotice = useAppStore((s) => s.setStatusNotice)

  const [selectedId, setSelectedId] = useState<string | null>(
    sessions[0]?.id ?? null
  )
  const [generatingDebrief, setGeneratingDebrief] = useState(false)

  const selected =
    sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null

  const handleGenerateDebrief = async (session: InterviewSession): Promise<void> => {
    setGeneratingDebrief(true)
    try {
      const debrief = await window.copilotApi.generateDebrief(session)
      await updateSessionDebrief(session.id, debrief)
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setGeneratingDebrief(false)
    }
  }

  const handleExportMd = async (session: InterviewSession): Promise<void> => {
    const md = formatSessionAsMarkdown(session)
    const safeName =
      session.title.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase().slice(0, 40) ||
      'interview-session'
    const res = await window.copilotApi.exportSessionMarkdown(`${safeName}.md`, md)
    if (res.saved) {
      setStatusNotice({
        type: 'info',
        text: `Exported Markdown to ${res.filePath}`
      })
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden text-xs">
      <div className="border-b border-white/10 bg-slate-900/50 px-3 py-2 font-semibold text-slate-200">
        Saved Interview Sessions ({sessions.length})
      </div>

      {sessions.length === 0 ? (
        <div className="py-12 text-center text-slate-400">
          Sessions are auto-saved locally whenever you capture audio or generate answers.
        </div>
      ) : (
        <div className="flex flex-1 overflow-hidden">
          {/* Left list */}
          <div className="w-44 shrink-0 space-y-1 overflow-y-auto border-r border-white/10 p-2">
            {sessions.map((sess) => {
              const active = selected?.id === sess.id
              return (
                <div
                  key={sess.id}
                  onClick={() => setSelectedId(sess.id)}
                  className={`cursor-pointer rounded-lg border p-2 transition ${
                    active
                      ? 'border-sky-400/45 bg-sky-500/15 text-slate-100'
                      : 'border-white/10 bg-white/[0.02] text-slate-300 hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="truncate font-semibold">{sess.title}</div>
                  <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400">
                    <span>{new Date(sess.startedAt).toLocaleDateString()}</span>
                    <span>{sess.qaItems.length} Q&A</span>
                  </div>
                </div>
              )
            })}
          </div>

          {/* Detail view */}
          {selected && (
            <div className="flex-1 space-y-3 overflow-y-auto p-3">
              <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-white/10 pb-2">
                <div>
                  <h4 className="font-semibold text-slate-100">{selected.title}</h4>
                  <p className="text-[10px] text-slate-400">
                    {new Date(selected.startedAt).toLocaleString()} · {selected.transcript.length} transcript lines · {selected.qaItems.length} answers
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    onClick={() => loadSession(selected.id)}
                    className="flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[10.5px] text-slate-200 hover:bg-white/20"
                  >
                    <FolderOpen className="h-3 w-3" /> Load
                  </button>
                  <button
                    disabled={generatingDebrief}
                    onClick={() => void handleGenerateDebrief(selected)}
                    className="flex items-center gap-1 rounded bg-sky-500/25 px-2 py-1 text-[10.5px] font-semibold text-sky-100 hover:bg-sky-500/40 disabled:opacity-50"
                  >
                    <Sparkles className="h-3 w-3" />
                    {generatingDebrief ? 'Generating...' : 'Post-Call Debrief'}
                  </button>
                  <button
                    onClick={() => void handleExportMd(selected)}
                    className="flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-1 text-[10.5px] text-emerald-200 hover:bg-emerald-500/35"
                  >
                    <Download className="h-3 w-3" /> Export .md
                  </button>
                  <button
                    onClick={() => void deleteSession(selected.id)}
                    className="rounded bg-white/5 p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {selected.debriefMarkdown && (
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3">
                  <div className="mb-1.5 flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-emerald-300">
                    <FileCheck className="h-3.5 w-3.5" /> Post-Call Debrief
                  </div>
                  <MarkdownRenderer content={selected.debriefMarkdown} fontSize={12.5} />
                </div>
              )}

              {selected.qaItems.map((qa) => (
                <div
                  key={qa.id}
                  className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5"
                >
                  <div className="mb-1 text-[11px] font-semibold text-sky-300">
                    Q: {qa.question}
                  </div>
                  <MarkdownRenderer content={qa.answerMarkdown} fontSize={12.5} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
