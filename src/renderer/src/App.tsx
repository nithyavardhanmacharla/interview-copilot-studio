import React, { useEffect } from 'react'
import { useDualAudio } from './hooks/useDualAudio'
import { useIpcEvents } from './hooks/useIpcEvents'
import { useAppStore } from './store/useAppStore'
import { OverlayHeader } from './components/OverlayHeader'
import { ModeSelector } from './components/ModeSelector'
import { LiveAnswerView } from './components/LiveAnswerView'
import { TranscriptView } from './components/TranscriptView'
import { ContextHub } from './components/ContextHub'
import { MockPracticeView } from './components/MockPracticeView'
import { HistoryView } from './components/HistoryView'
import { SettingsView } from './components/SettingsView'

export const App: React.FC = () => {
  const initialized = useAppStore((s) => s.initialized)
  const initApp = useAppStore((s) => s.initApp)
  const activeTab = useAppStore((s) => s.activeTab)
  const settings = useAppStore((s) => s.settings)
  const stealthStatus = useAppStore((s) => s.stealthStatus)

  const { toggleListening } = useDualAudio()
  useIpcEvents(toggleListening)

  useEffect(() => {
    void initApp()
  }, [initApp])

  const isCompact = settings.overlay.compactMode
  const isInteractive = stealthStatus?.interactionMode !== 'passive'

  return (
    <div
      className={`flex h-screen w-screen flex-col overflow-hidden rounded-2xl border transition-colors ${
        isCompact ? 'justify-center ' : ''
      }${
        isInteractive
          ? 'border-amber-400/55 shadow-[0_0_24px_rgba(245,158,11,0.16)]'
          : 'border-white/15 shadow-2xl'
      }`}
      style={{ backgroundColor: 'rgba(13, 16, 23, 0.93)' }}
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
              <>
                {activeTab === 'live' && <LiveAnswerView />}
                {activeTab === 'transcript' && (
                  <TranscriptView onToggleListening={toggleListening} />
                )}
                {activeTab === 'context' && <ContextHub />}
                {activeTab === 'mock' && (
                  <MockPracticeView onToggleListening={toggleListening} />
                )}
                {activeTab === 'history' && <HistoryView />}
                {activeTab === 'settings' && <SettingsView />}
              </>
            )}
          </main>
        </>
      )}
    </div>
  )
}

export default App
