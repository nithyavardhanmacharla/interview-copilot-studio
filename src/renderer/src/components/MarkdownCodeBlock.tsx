import React, { createContext, memo, useContext, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { Check, Copy, Loader2, Play, Terminal } from 'lucide-react'
import 'highlight.js/styles/github-dark.css'
import 'katex/dist/katex.min.css'
import type { CodeRunResult } from '../../../shared/types'
import { MermaidDiagram } from './MermaidDiagram'

const StreamingContext = createContext(false)

const REMARK_PLUGINS = [remarkGfm, remarkMath]
const KATEX_PLUGIN: [typeof rehypeKatex, { strict: boolean; throwOnError: boolean }] = [
  rehypeKatex,
  { strict: false, throwOnError: false }
]
const REHYPE_STREAMING = [KATEX_PLUGIN]
const REHYPE_COMPLETE = [rehypeHighlight, KATEX_PLUGIN]

export function normalizeMathDelimiters(markdown: string): string {
  if (!markdown.includes('\\(') && !markdown.includes('\\[')) {
    return markdown
  }
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g)
  for (let i = 0; i < segments.length; i++) {
    if (i % 2 === 1) continue
    segments[i] = segments[i]
      .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
      .replace(/\\\(([^\n]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`)
  }
  return segments.join('')
}

function isRunnableLanguage(lang: string): boolean {
  const lower = lang.trim().toLowerCase()
  return ['python', 'py', 'python3', 'javascript', 'js', 'node', 'typescript', 'ts'].includes(
    lower
  )
}

export function extractText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(extractText).join('')
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children)
  }
  return ''
}

const PreBlock: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const isStreaming = useContext(StreamingContext)
  const [copied, setCopied] = useState(false)
  const [showInput, setShowInput] = useState(false)
  const [stdinVal, setStdinVal] = useState('')
  const [running, setRunning] = useState(false)
  const [runResult, setRunResult] = useState<CodeRunResult | null>(null)

  const rawCode = extractText(children).replace(/\n$/, '')

  let langLabel = 'code'
  if (React.isValidElement<{ className?: string }>(children)) {
    const cls = children.props.className || ''
    const match = cls.match(/language-([\w+-]+)/)
    if (match) langLabel = match[1]
  }

  if (langLabel.trim().toLowerCase() === 'mermaid') {
    return <MermaidDiagram code={rawCode} isStreaming={isStreaming} />
  }

  const runnable = isRunnableLanguage(langLabel)

  const handleCopy = async (): Promise<void> => {
    await navigator.clipboard.writeText(rawCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  const handleRunSnippet = async (): Promise<void> => {
    if (!runnable || running) return
    setRunning(true)
    try {
      const res = await window.copilotApi.runCodeSnippet({
        language: langLabel,
        code: rawCode,
        stdin: stdinVal || undefined
      })
      setRunResult(res)
    } catch (err) {
      setRunResult({
        ok: false,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        runtimeUsed: 'error'
      })
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-white/15 bg-[#090d16]">
      <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.03] px-3 py-1">
        <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
          {langLabel}
        </span>
        <div className="flex items-center gap-1">
          {runnable && (
            <>
              <button
                onClick={() => setShowInput((v) => !v)}
                title="Optional stdin test input"
                className={`rounded px-1.5 py-0.5 text-[10px] ${
                  showInput
                    ? 'bg-sky-500/20 text-sky-200'
                    : 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
                }`}
              >
                Input
              </button>
              <button
                onClick={() => void handleRunSnippet()}
                disabled={running}
                title="Run in local WebAssembly with stdin only (3.5s limit). Host files, network and third-party modules are unavailable."
                className="flex items-center gap-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/35 disabled:opacity-50"
              >
                {running ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Play className="h-2.5 w-2.5 fill-current" />
                )}
                <span>{running ? 'Running' : 'Run'}</span>
              </button>
            </>
          )}
          <button
            onClick={() => void handleCopy()}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-white/10 hover:text-white"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                <span className="text-emerald-300">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      {showInput && runnable && (
        <div className="border-b border-white/10 bg-slate-950/70 px-3 py-1.5">
          <input
            type="text"
            value={stdinVal}
            onChange={(e) => setStdinVal(e.target.value)}
            placeholder="Optional stdin lines passed to program..."
            className="w-full rounded border border-white/10 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100 outline-none focus:border-sky-400/50"
          />
        </div>
      )}

      <pre className="!m-0 !border-0 !bg-transparent p-3 text-[12.5px] leading-relaxed overflow-x-auto">
        {children}
      </pre>

      {runResult && (
        <div
          className={`border-t px-3 py-2 font-mono text-[11px] ${
            runResult.ok
              ? 'border-emerald-500/25 bg-emerald-950/30 text-emerald-200'
              : 'border-rose-500/30 bg-rose-950/30 text-rose-200'
          }`}
        >
          <div className="mb-1 flex items-center justify-between text-[9.5px] opacity-80">
            <span className="flex items-center gap-1">
              <Terminal className="h-3 w-3" />
              {runResult.runtimeUsed} · exit {runResult.exitCode ?? '—'} · {runResult.durationMs}ms
            </span>
            <button onClick={() => setRunResult(null)} className="hover:underline">
              Hide
            </button>
          </div>
          {runResult.stdout && (
            <pre className="!m-0 !border-0 !bg-transparent whitespace-pre-wrap text-[11px] text-slate-100">
              {runResult.stdout}
            </pre>
          )}
          {runResult.stderr && (
            <pre className="!m-0 !border-0 !bg-transparent whitespace-pre-wrap text-[11px] text-rose-300">
              {runResult.stderr}
            </pre>
          )}
          {!runResult.stdout && !runResult.stderr && (
            <span className="text-[10.5px] opacity-75">(No output produced)</span>
          )}
        </div>
      )}
    </div>
  )
}

type MarkdownComponents = NonNullable<React.ComponentProps<typeof ReactMarkdown>['components']>

function buildMarkdownComponents(cueMode: boolean, override?: MarkdownComponents): MarkdownComponents {
  return {
    pre: ({ children }: { children?: React.ReactNode }) => <PreBlock>{children}</PreBlock>,
    strong: ({ children }: { children?: React.ReactNode }) => (
      <strong className="font-semibold text-amber-300">{children}</strong>
    ),
    p: ({ children }: { children?: React.ReactNode }) => {
      const trimmed = extractText(children).trimStart()
      const isHighlightLead =
        trimmed.startsWith('Start saying:') ||
        trimmed.startsWith('Simple example:') ||
        trimmed.startsWith('TL;DR:') ||
        trimmed.startsWith('1. One-Line Intuition:')
      if (isHighlightLead) {
        return (
          <p
            className={`mb-2 rounded-lg border px-3 py-1.5 shadow-sm transition-colors ${
              cueMode
                ? 'border-sky-400/20 bg-sky-500/[0.06] text-slate-400/70'
                : 'border-sky-400/30 bg-sky-500/12 text-slate-200'
            }`}
          >
            {children}
          </p>
        )
      }
      return <p>{children}</p>
    },
    ...override
  }
}

interface MarkdownRendererProps {
  content: string
  fontSize?: number
  isStreaming?: boolean
  cueMode?: boolean
  componentsOverride?: MarkdownComponents
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = memo(
  ({ content, fontSize = 14, isStreaming = false, cueMode = false, componentsOverride }) => {
    const normalizedContent = useMemo(() => normalizeMathDelimiters(content), [content])
    const rehypePlugins = useMemo(
      () => (isStreaming ? REHYPE_STREAMING : REHYPE_COMPLETE),
      [isStreaming]
    )
    const components = useMemo(
      () => buildMarkdownComponents(cueMode, componentsOverride),
      [cueMode, componentsOverride]
    )

    return (
      <StreamingContext.Provider value={isStreaming}>
        <div
          className={`teleprompter-markdown transition-colors ${
            cueMode ? 'teleprompter-cue-mode text-slate-400/70' : 'text-slate-200'
          }`}
          style={{ fontSize: `${fontSize}px` }}
        >
          <ReactMarkdown
            remarkPlugins={REMARK_PLUGINS}
            rehypePlugins={rehypePlugins}
            components={components}
          >
            {normalizedContent}
          </ReactMarkdown>
        </div>
      </StreamingContext.Provider>
    )
  }
)
