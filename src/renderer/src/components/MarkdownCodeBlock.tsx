import React, { memo, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import { Check, Copy } from 'lucide-react'
import 'highlight.js/styles/github-dark.css'

const REMARK_PLUGINS = [remarkGfm]
const REHYPE_PLUGINS = [rehypeHighlight]
const EMPTY_REHYPE: never[] = []

function extractText(node: React.ReactNode): string {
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
  const [copied, setCopied] = useState(false)
  const rawCode = extractText(children).replace(/\n$/, '')

  let langLabel = 'code'
  if (React.isValidElement<{ className?: string }>(children)) {
    const cls = children.props.className || ''
    const match = cls.match(/language-([\w+-]+)/)
    if (match) langLabel = match[1]
  }

  const handleCopy = async (): Promise<void> => {
    await navigator.clipboard.writeText(rawCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-white/15 bg-[#090d16]">
      <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.03] px-3 py-1">
        <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
          {langLabel}
        </span>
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
      <pre className="!m-0 !border-0 !bg-transparent p-3 text-[12.5px] leading-relaxed overflow-x-auto">
        {children}
      </pre>
    </div>
  )
}

const MARKDOWN_COMPONENTS = {
  pre: ({ children }: { children?: React.ReactNode }) => <PreBlock>{children}</PreBlock>,
  p: ({ children }: { children?: React.ReactNode }) => {
    const text = extractText(children)
    const isTldr =
      text.trimStart().startsWith('TL;DR:') ||
      text.trimStart().startsWith('1. One-Line Intuition:')
    if (isTldr) {
      return (
        <p className="mb-2.5 rounded-lg border border-sky-400/30 bg-sky-500/12 px-3 py-2 text-sky-100 shadow-sm">
          {children}
        </p>
      )
    }
    return <p>{children}</p>
  }
}

interface MarkdownRendererProps {
  content: string
  fontSize?: number
  isStreaming?: boolean
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = memo(
  ({ content, fontSize = 14, isStreaming = false }) => {
    // Skip expensive 190-language highlight.js auto-detection while tokens stream;
    // highlight once streaming finishes for instant, jank-free token rendering.
    const rehypePlugins = useMemo(
      () => (isStreaming ? EMPTY_REHYPE : REHYPE_PLUGINS),
      [isStreaming]
    )

    return (
      <div
        className="teleprompter-markdown"
        style={{ fontSize: `${fontSize}px` }}
      >
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={rehypePlugins}
          components={MARKDOWN_COMPONENTS}
        >
          {content}
        </ReactMarkdown>
      </div>
    )
  }
)
