import React, { useEffect, useId, useState } from 'react'
import { Check, Code2, Copy, Eye, GitBranch, ZoomIn, ZoomOut } from 'lucide-react'

let mermaidReadyPromise: Promise<typeof import('mermaid')['default']> | null = null

async function getMermaid(): Promise<typeof import('mermaid')['default']> {
  if (!mermaidReadyPromise) {
    mermaidReadyPromise = import('mermaid').then((mod) => {
      const m = mod.default
      m.initialize({
        startOnLoad: false,
        suppressErrorRendering: true,
        securityLevel: 'strict',
        theme: 'dark',
        fontFamily: 'Inter, Segoe UI, system-ui, sans-serif',
        themeVariables: {
          darkMode: true,
          background: 'transparent',
          primaryColor: '#1e293b',
          primaryTextColor: '#f1f5f9',
          primaryBorderColor: '#38bdf8',
          lineColor: '#60a5fa',
          secondaryColor: '#0f172a',
          tertiaryColor: '#020617',
          edgeLabelBackground: '#0f172a',
          actorBkg: '#1e293b',
          actorBorder: '#38bdf8',
          actorTextColor: '#f8fafc',
          signalColor: '#7dd3fc',
          signalTextColor: '#f1f5f9',
          labelBoxBkgColor: '#0f172a',
          labelTextColor: '#e2e8f0'
        },
        flowchart: {
          curve: 'basis',
          htmlLabels: false,
          padding: 12,
          useMaxWidth: true
        },
        sequence: {
          useMaxWidth: true
        }
      })
      return m
    })
  }
  return mermaidReadyPromise
}

/**
 * Quotes unquoted bracketed node labels containing parentheses, slashes, colons,
 * or operators so minor LLM syntax omissions still render cleanly as SVG block diagrams.
 */
export function sanitizeMermaidSource(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('%%') || trimmed.startsWith('subgraph ')) {
        return line
      }
      return line.replace(
        /([A-Za-z0-9_-]+)\[(?![\[("])([^\]\n"]+)\]/g,
        (_m, id: string, label: string) => {
          const cleanLabel = label.replace(/"/g, "'").trim()
          return `${id}["${cleanLabel}"]`
        }
      )
    })
    .join('\n')
    .trim()
}

interface MermaidDiagramProps {
  code: string
  isStreaming?: boolean
}

export const MermaidDiagram: React.FC<MermaidDiagramProps> = ({
  code,
  isStreaming = false
}) => {
  const reactId = useId().replace(/[:]/g, '_')
  const [svg, setSvg] = useState<string>('')
  const [renderError, setRenderError] = useState<string | null>(null)
  const [showSource, setShowSource] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [copiedMode, setCopiedMode] = useState<'code' | 'svg' | null>(null)

  useEffect(() => {
    if (isStreaming || !code.trim()) {
      return
    }
    let cancelled = false
    const renderId = `adh_mermaid${reactId}_${Math.random().toString(36).slice(2, 7)}`

    const runRender = async (): Promise<void> => {
      try {
        const mermaid = await getMermaid()
        const sanitized = sanitizeMermaidSource(code)
        const result = await mermaid.render(renderId, sanitized)
        if (!cancelled) {
          setSvg(result.svg)
          setRenderError(null)
        }
      } catch (err) {
        if (!cancelled) {
          setSvg('')
          setRenderError(err instanceof Error ? err.message : 'Diagram syntax incomplete')
        }
      } finally {
        const stray = document.getElementById(`d${renderId}`) || document.getElementById(renderId)
        stray?.remove()
      }
    }

    void runRender()
    return () => {
      cancelled = true
    }
  }, [code, isStreaming, reactId])

  const handleCopy = async (kind: 'code' | 'svg'): Promise<void> => {
    const content = kind === 'svg' && svg ? svg : code
    await navigator.clipboard.writeText(content)
    setCopiedMode(kind)
    setTimeout(() => setCopiedMode(null), 1500)
  }

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-sky-500/25 bg-[#090d16]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-white/10 bg-white/[0.03] px-3 py-1.5">
        <span className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-300">
          <GitBranch className="h-3 w-3" />
          {isStreaming ? 'Drawing Block Diagram...' : 'Block Diagram'}
        </span>

        <div className="flex items-center gap-1">
          {svg && !showSource && !isStreaming && (
            <>
              <button
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                title="Zoom out diagram"
                className="rounded p-1 text-slate-300 hover:bg-white/10"
              >
                <ZoomOut className="h-3 w-3" />
              </button>
              <button
                onClick={() => setZoom(1)}
                title="Reset zoom"
                className="rounded px-1 text-[10px] font-mono text-slate-400 hover:bg-white/10 hover:text-slate-200"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                onClick={() => setZoom((z) => Math.min(2.0, Number((z + 0.15).toFixed(2))))}
                title="Zoom in diagram"
                className="rounded p-1 text-slate-300 hover:bg-white/10"
              >
                <ZoomIn className="h-3 w-3" />
              </button>
            </>
          )}

          {!isStreaming && svg && (
            <button
              onClick={() => setShowSource((v) => !v)}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-white/10"
            >
              {showSource ? (
                <>
                  <Eye className="h-3 w-3 text-sky-300" />
                  <span>Diagram</span>
                </>
              ) : (
                <>
                  <Code2 className="h-3 w-3" />
                  <span>Source</span>
                </>
              )}
            </button>
          )}

          {svg && !isStreaming && (
            <button
              onClick={() => void handleCopy('svg')}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-white/10"
            >
              {copiedMode === 'svg' ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" />
                  <span className="text-emerald-300">SVG</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>SVG</span>
                </>
              )}
            </button>
          )}

          <button
            onClick={() => void handleCopy('code')}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-white/10"
          >
            {copiedMode === 'code' ? (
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

      {/* Body */}
      {isStreaming ? (
        <pre className="!m-0 !border-0 !bg-transparent p-3 text-[11.5px] leading-relaxed text-sky-200/80 overflow-x-auto">
          <code>{code}</code>
        </pre>
      ) : showSource || !svg ? (
        <div className="p-3">
          {renderError && (
            <div className="mb-1.5 text-[10px] text-amber-300/85">
              Showing Mermaid diagram source ({renderError})
            </div>
          )}
          <pre className="!m-0 !border-0 !bg-transparent text-[12px] leading-relaxed text-slate-200 overflow-x-auto">
            <code>{code}</code>
          </pre>
        </div>
      ) : (
        <div className="overflow-auto bg-slate-950/55 p-3">
          <div
            className="mx-auto flex justify-center transition-transform origin-top-left [&_svg]:max-w-full [&_svg]:h-auto"
            style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      )}
    </div>
  )
}
