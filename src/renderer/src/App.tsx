import React, { useEffect, useRef } from 'react'
import { useDualAudio } from './hooks/useDualAudio'
import { useIpcEvents } from './hooks/useIpcEvents'
import { useAppStore } from './store/useAppStore'
import { OverlayHeader } from './components/OverlayHeader'
import { ModeSelector } from './components/ModeSelector'
import { LiveAnswerView } from './components/LiveAnswerView'
const TranscriptView = React.lazy(() => import('./components/TranscriptView').then((m) => ({ default: m.TranscriptView })))
const ContextHub = React.lazy(() => import('./components/ContextHub').then((m) => ({ default: m.ContextHub })))
const MockPracticeView = React.lazy(() => import('./components/MockPracticeView').then((m) => ({ default: m.MockPracticeView })))
const HistoryView = React.lazy(() => import('./components/HistoryView').then((m) => ({ default: m.HistoryView })))
const SettingsView = React.lazy(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })))

export const App: React.FC = () => {
  const initialized = useAppStore((s) => s.initialized)
  const initApp = useAppStore((s) => s.initApp)
  const sessionEpoch = useAppStore((s) => s.sessionEpoch)
  const activeTab = useAppStore((s) => s.activeTab)
  const settings = useAppStore((s) => s.settings)
  const stealthStatus = useAppStore((s) => s.stealthStatus)

  const { toggleListening } = useDualAudio()
  useIpcEvents(toggleListening)

  const resizeCleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    void initApp()
    return () => {
      resizeCleanupRef.current?.()
    }
  }, [initApp])

  const isCompact = settings.overlay.compactMode
  const isInteractive = stealthStatus?.interactionMode !== 'passive'

  const startCornerResize = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (isCompact) return
    e.preventDefault()
    e.stopPropagation()

    const startX = e.screenX
    const startY = e.screenY
    const startW = window.outerWidth || window.innerWidth
    const startH = window.outerHeight || window.innerHeight
    let rafId: number | null = null
    let pendingW = startW
    let pendingH = startH

    const flushResize = (): void => {
      rafId = null
      void window.copilotApi.setWindowSize(pendingW, pendingH)
    }

    const onMove = (moveEv: MouseEvent): void => {
      pendingW = Math.max(360, startW + (moveEv.screenX - startX))
      pendingH = Math.max(240, startH + (moveEv.screenY - startY))
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushResize)
      }
    }

    const stop = (): void => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
      void window.copilotApi.setWindowSize(pendingW, pendingH)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', stop)
      resizeCleanupRef.current = null
    }

    resizeCleanupRef.current?.()
    resizeCleanupRef.current = stop
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', stop)
  }

  return (
    <div
      className={`relative flex h-screen w-screen flex-col overflow-hidden rounded-2xl border transition-colors ${
        isCompact ? 'justify-center ' : ''
      }${
        isInteractive
          ? 'border-teal-300/40 shadow-2xl'
          : 'border-white/15 shadow-2xl'
      }`}
      style={{ backgroundColor: 'rgba(12, 18, 29, 0.97)' }}
    >
      <OverlayHeader onToggleListening={toggleListening} />

      {!isCompact && (
        <>
          <ModeSelector />
          <main className="min-h-0 flex-1 overflow-hidden">
            {!initialized ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Initializing AudioDisplayHost...
              </div>
            ) : (
              <React.Suspense fallback={<div role="status" className="p-3 text-xs text-slate-400">Loading view…</div>}>
                {activeTab === 'live' && <LiveAnswerView key={sessionEpoch} onToggleListening={toggleListening} />}
                {activeTab === 'transcript' && (
                  <TranscriptView onToggleListening={toggleListening} />
                )}
                {activeTab === 'context' && <ContextHub />}
                {activeTab === 'mock' && (
                  <MockPracticeView key={sessionEpoch} onToggleListening={toggleListening} />
                )}
                {activeTab === 'history' && <HistoryView />}
                {activeTab === 'settings' && <SettingsView />}
              </React.Suspense>
            )}
          </main>

          {!stealthStatus?.clickThroughEnabled && (
            <div
              onMouseDown={startCornerResize}
              onDoubleClick={() => void window.copilotApi.setWindowSize(640, 720)}
              title="Drag to resize window · Double-click to expand (640×720)"
              className="no-drag group absolute bottom-0 right-0 z-40 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-0.5"
            >
              <svg
                viewBox="0 0 12 12"
                className="h-2.5 w-2.5 text-slate-500/70 transition group-hover:text-sky-300"
              >
                <path
                  d="M11 4L4 11M11 8L8 11"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default App
