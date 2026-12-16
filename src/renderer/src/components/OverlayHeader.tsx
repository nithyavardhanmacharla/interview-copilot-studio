import React, { useEffect, useRef, useState } from 'react'
import {
  Camera,
  Crop,
  Eye,
  EyeOff,
  Ghost,
  Highlighter,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  PanelTopOpen,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Unlock,
  Volume2
} from 'lucide-react'
import { AUDIO_CAPTURE_MODES, getAudioCaptureMode } from '../../../shared/constants'
import { useAppStore } from '../store/useAppStore'

interface OverlayHeaderProps {
  onToggleListening: () => Promise<void>
}

function dbToPercent(db: number): number {
  return Math.max(0, Math.min(100, Math.round(((db + 60) / 60) * 100)))
}

export const OverlayHeader: React.FC<OverlayHeaderProps> = ({
  onToggleListening
}) => {
  const settings = useAppStore((s) => s.settings)
  const activeTab = useAppStore((s) => s.activeTab)
  const focusMode = useAppStore((s) => s.focusMode)
  const isListening = useAppStore((s) => s.isListening)
  const audioLevels = useAppStore((s) => s.audioLevels)
  const stealthStatus = useAppStore((s) => s.stealthStatus)
  const isStreaming = useAppStore((s) => s.isStreaming)
  const activeRequestId = useAppStore((s) => s.activeRequestId)
  const saveSettings = useAppStore((s) => s.saveSettings)
  const setAudioCaptureMode = useAppStore((s) => s.setAudioCaptureMode)
  const toggleFocusMode = useAppStore((s) => s.toggleFocusMode)
  const triggerAnswer = useAppStore((s) => s.triggerAnswer)
  const addScreenshot = useAppStore((s) => s.addScreenshot)

  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const isCompact = settings.overlay.compactMode
  const isPassive = stealthStatus?.interactionMode === 'passive'
  const isProtected =
    (stealthStatus?.displayAffinity ?? (settings.overlay.contentProtection ? 0x11 : 0)) === 0x11
  const audioMode = getAudioCaptureMode(settings.audio)
  const audioModeMeta =
    AUDIO_CAPTURE_MODES.find((m) => m.id === audioMode) ?? AUDIO_CAPTURE_MODES[2]

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [menuOpen])

  const cycleAudioMode = async (): Promise<void> => {
    const order = ['both', 'system', 'mic'] as const
    const next = order[(order.indexOf(audioMode) + 1) % order.length]
    await setAudioCaptureMode(next)
  }

  const toggleCompact = async (): Promise<void> => {
    setMenuOpen(false)
    const next = !isCompact
    useAppStore.setState((s) => ({
      settings: {
        ...s.settings,
        overlay: { ...s.settings.overlay, compactMode: next }
      }
    }))
    await window.copilotApi.setCompactMode(next)
  }

  const toggleProtection = async (): Promise<void> => {
    const next = !settings.overlay.contentProtection
    const status = await window.copilotApi.setContentProtection(next)
    useAppStore.getState().setStealthStatus(status)
    await saveSettings({
      ...settings,
      overlay: { ...settings.overlay, contentProtection: next }
    })
  }

  const toggleInteraction = async (): Promise<void> => {
    const next = isPassive ? 'interactive' : 'passive'
    const status = await window.copilotApi.setInteractionMode(next)
    useAppStore.getState().setStealthStatus(status)
  }

  const toggleGhost = async (): Promise<void> => {
    const next = !(stealthStatus?.clickThroughEnabled ?? false)
    const status = await window.copilotApi.setGhostMode(next)
    useAppStore.getState().setStealthStatus(status)
  }

  const toggleCueMode = async (): Promise<void> => {
    await saveSettings({
      ...settings,
      overlay: { ...settings.overlay, cueMode: !settings.overlay.cueMode }
    })
  }

  const handleOpacityChange = async (val: number): Promise<void> => {
    const clamped = await window.copilotApi.setWindowOpacity(val)
    useAppStore.setState((s) => ({
      settings: {
        ...s.settings,
        overlay: { ...s.settings.overlay, opacity: clamped }
      }
    }))
  }

  const handleFullCapture = async (): Promise<void> => {
    const cap = await window.copilotApi.captureFullScreen()
    addScreenshot(cap.dataUrl, 'Full Screen')
    await triggerAnswer({
      questionOverride:
        useAppStore.getState().currentQuestion ||
        'Analyze the full screen capture and provide the solution.',
      imagesOverride: [
        ...useAppStore.getState().screenshotQueue.map((s) => s.dataUrl),
        cap.dataUrl
      ]
    })
  }

  const handleAskOrStop = async (): Promise<void> => {
    if (isStreaming && activeRequestId) {
      await window.copilotApi.abortLlmStream(activeRequestId)
      useAppStore.setState({
        isStreaming: false,
        activeRequestId: null,
        streamingStatusText: null
      })
      return
    }
    await triggerAnswer()
  }

  return (
    <header
      className={`drag-region relative z-30 flex flex-col bg-slate-950/85 px-2.5 ${
        isCompact ? 'py-1.5' : 'border-b border-white/10 py-1'
      }`}
    >
      <div className="flex items-center justify-between gap-1.5">
        {/* Left: Listening Dot + Stealth Status + Focus / Audio Source */}
        <div className="flex min-w-0 items-center gap-1">
          <span
            title={isListening ? 'Audio listening active' : 'Listening paused'}
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              isListening
                ? 'animate-pulse bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                : 'bg-slate-600'
            }`}
          />

          <button
            onClick={() => void toggleProtection()}
            title="Toggle hiding this window from screen sharing & recording (WDA_EXCLUDEFROMCAPTURE)"
            className={`no-drag flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
              isProtected
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
            }`}
          >
            {isProtected ? (
              <>
                <Shield className="h-3 w-3" />
                <span className="hidden md:inline">Hidden on Share</span>
                <span className="md:hidden">Hidden</span>
              </>
            ) : (
              <>
                <ShieldAlert className="h-3 w-3" /> Visible
              </>
            )}
          </button>

          <button
            onClick={() => void toggleInteraction()}
            title={
              isPassive
                ? "Passive Lock active (window won't steal focus). Click or press Ctrl+Shift+I to unlock."
                : 'Unlocked (clickable) — Click or press Ctrl+Shift+I before sharing screen to stop focus-stealing'
            }
            className={`no-drag flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
              isPassive
                ? 'border-sky-500/35 bg-sky-500/15 text-sky-300'
                : 'border-amber-400/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
            }`}
          >
            {isPassive ? (
              <>
                <Lock className="h-2.5 w-2.5" /> Locked
              </>
            ) : (
              <>
                <Unlock className="h-2.5 w-2.5 text-amber-300" />
                <span className="hidden sm:inline">Unlocked · Lock</span>
                <span className="sm:hidden">Lock</span>
              </>
            )}
          </button>

          {focusMode && activeTab === 'live' && !isCompact && (
            <button
              onClick={toggleFocusMode}
              title="Exit Max Answer Focus mode and restore tabs & question bar"
              className="no-drag flex shrink-0 items-center gap-1 rounded-full border border-sky-400/40 bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-200 hover:bg-sky-500/30"
            >
              <PanelTopOpen className="h-2.5 w-2.5" />
              <span>Controls</span>
            </button>
          )}

          {/* Quick Audio Mode Cycle Pill & Live Meters */}
          <div className="hidden items-center gap-1.5 sm:flex">
            <button
              onClick={() => void cycleAudioMode()}
              title={`${audioModeMeta.description} (Click to cycle: System+Mic / System / Mic)`}
              className={`no-drag rounded-full border px-2 py-0.5 text-[9.5px] font-semibold transition ${
                audioMode === 'system'
                  ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                  : audioMode === 'mic'
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
              }`}
            >
              {audioModeMeta.shortLabel}
            </button>

            <div
              className={`flex items-center gap-1 ${
                settings.audio.captureSystemAudio ? '' : 'opacity-30'
              }`}
              title={
                settings.audio.captureSystemAudio
                  ? `System Audio: ${audioLevels.interviewerDb} dB`
                  : 'System Audio muted'
              }
            >
              <Volume2 className="h-3 w-3 text-sky-400" />
              <div className="h-1.5 w-7 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all duration-75 ${
                    audioLevels.interviewerSpeaking ? 'bg-sky-400' : 'bg-sky-600/60'
                  }`}
                  style={{ width: `${dbToPercent(audioLevels.interviewerDb)}%` }}
                />
              </div>
            </div>

            <div
              className={`flex items-center gap-1 ${
                settings.audio.captureMicrophone ? '' : 'opacity-30'
              }`}
              title={
                settings.audio.captureMicrophone
                  ? `Microphone: ${audioLevels.userDb} dB`
                  : 'Microphone muted'
              }
            >
              <Mic className="h-3 w-3 text-emerald-400" />
              <div className="h-1.5 w-7 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all duration-75 ${
                    audioLevels.userSpeaking ? 'bg-emerald-400' : 'bg-emerald-600/60'
                  }`}
                  style={{ width: `${dbToPercent(audioLevels.userDb)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: Primary Controls & Window Actions */}
        <div className="no-drag flex shrink-0 items-center gap-1">
          <button
            onClick={() => void onToggleListening()}
            title="Start or Pause live audio listening (Ctrl+Shift+L)"
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
              isListening
                ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/35 hover:bg-rose-500/30'
                : 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/35 hover:bg-emerald-500/30'
            }`}
          >
            {isListening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            <span>{isListening ? 'Pause' : 'Listen'}</span>
          </button>

          <button
            onClick={() => void handleAskOrStop()}
            title={
              isStreaming
                ? 'Stop generating current response'
                : 'Generate AI answer now (Ctrl+Shift+Space)'
            }
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
              isStreaming
                ? 'bg-rose-500/25 text-rose-100 ring-1 ring-rose-400/40 hover:bg-rose-500/35'
                : 'bg-sky-500/25 text-sky-100 ring-1 ring-sky-400/35 hover:bg-sky-500/40'
            }`}
          >
            {isStreaming ? (
              <>
                <Square className="h-3 w-3 fill-current" />
                <span>Stop</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>Ask</span>
              </>
            )}
          </button>

          <button
            onClick={() => void window.copilotApi.openSnipper()}
            title="Capture a selected area on screen (Ctrl+Shift+S)"
            className="flex items-center gap-1 rounded-md bg-white/5 p-1.5 text-[11px] text-slate-300 hover:bg-white/15 hover:text-white md:px-2 md:py-1"
          >
            <Crop className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Snip</span>
          </button>

          <button
            onClick={() => void handleFullCapture()}
            title="Capture full screen & analyze (Ctrl+Shift+F)"
            className="flex items-center gap-1 rounded-md bg-white/5 p-1.5 text-[11px] text-slate-300 hover:bg-white/15 hover:text-white md:px-2 md:py-1"
          >
            <Camera className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Screen</span>
          </button>

          {!isCompact && (
            <button
              onClick={() => void toggleCueMode()}
              title="Cue Mode: dim surrounding prose and keep bold trigger words bright amber (Ctrl+Shift+B)"
              className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-semibold transition ${
                settings.overlay.cueMode
                  ? 'border border-amber-400/45 bg-amber-500/20 text-amber-200'
                  : 'bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white'
              }`}
            >
              <Highlighter className="h-3.5 w-3.5 text-amber-300" />
              <span className="hidden lg:inline">Cue Mode</span>
              <span className="lg:hidden">Cue</span>
            </button>
          )}

          {/* Display, Opacity, Ghost & Shortcuts Popover */}
          {!isCompact && (
            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((o) => !o)}
                title="Display, Opacity, Ghost Mode & Shortcuts"
                className={`rounded-md p-1.5 transition ${
                  menuOpen || stealthStatus?.clickThroughEnabled
                    ? 'bg-purple-500/25 text-purple-200 ring-1 ring-purple-400/40'
                    : 'bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 top-9 z-50 w-64 rounded-xl border border-white/15 bg-slate-950/95 p-3 text-[11px] shadow-2xl backdrop-blur-md">
                  <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Window & Stealth Controls
                  </div>

                  {/* Opacity */}
                  <div className="mb-2.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2">
                    <div className="mb-1 flex items-center justify-between text-slate-300">
                      <span className="flex items-center gap-1.5">
                        <Eye className="h-3.5 w-3.5 text-sky-400" /> Opacity
                      </span>
                      <span className="font-mono text-sky-300">
                        {Math.round(settings.overlay.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={1}
                      step={0.05}
                      value={settings.overlay.opacity}
                      onChange={(e) => void handleOpacityChange(Number(e.target.value))}
                      className="w-full accent-sky-400"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <button
                      onClick={() => void toggleCueMode()}
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition ${
                        settings.overlay.cueMode
                          ? 'border-amber-400/40 bg-amber-500/20 text-amber-100'
                          : 'border-white/10 bg-white/[0.03] text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Highlighter className="h-3.5 w-3.5 text-amber-300" />
                        <span>Cue Mode (Dim Text)</span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {settings.overlay.cueMode ? 'ON · Ctrl+Shift+B' : 'Ctrl+Shift+B'}
                      </span>
                    </button>

                    <button
                      onClick={() => void toggleGhost()}
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition ${
                        stealthStatus?.clickThroughEnabled
                          ? 'border-purple-400/40 bg-purple-500/20 text-purple-100'
                          : 'border-white/10 bg-white/[0.03] text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <Ghost className="h-3.5 w-3.5 text-purple-300" />
                        <span>Click-Through Ghost</span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {stealthStatus?.clickThroughEnabled ? 'ON' : 'Ctrl+Shift+G'}
                      </span>
                    </button>

                    <button
                      onClick={() =>
                        void saveSettings({
                          ...settings,
                          overlay: {
                            ...settings.overlay,
                            incognitoMode: !settings.overlay.incognitoMode
                          }
                        })
                      }
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition ${
                        settings.overlay.incognitoMode
                          ? 'border-purple-400/40 bg-purple-500/20 text-purple-100'
                          : 'border-white/10 bg-white/[0.03] text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        <EyeOff className="h-3.5 w-3.5 text-purple-300" />
                        <span>Incognito (No History)</span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {settings.overlay.incognitoMode ? 'ON' : 'OFF'}
                      </span>
                    </button>

                    <button
                      onClick={() => void toggleInteraction()}
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition ${
                        isPassive
                          ? 'border-sky-400/40 bg-sky-500/15 text-sky-100'
                          : 'border-white/10 bg-white/[0.03] text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <span className="flex items-center gap-1.5">
                        {isPassive ? (
                          <Lock className="h-3.5 w-3.5 text-sky-300" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5 text-amber-300" />
                        )}
                        <span>{isPassive ? 'Passive Stealth Lock' : 'Lock Passive Stealth'}</span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">Ctrl+Shift+I</span>
                    </button>
                  </div>

                  {/* Quick Window Size Presets */}
                  <div className="mt-2.5 border-t border-white/10 pt-2">
                    <div className="mb-1.5 text-[10px] font-semibold text-slate-300">
                      Overlay Window Size
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        { label: 'Compact', w: 480, h: 420 },
                        { label: 'Comfort', w: 580, h: 620 },
                        { label: 'Tall', w: 680, h: 760 }
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          onClick={() => {
                            void window.copilotApi.setWindowSize(preset.w, preset.h)
                            setMenuOpen(false)
                          }}
                          className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-medium text-slate-200 hover:border-sky-400/40 hover:bg-sky-500/15"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-2.5 border-t border-white/10 pt-2 text-[10px] text-slate-400">
                    <div className="mb-1 font-semibold text-slate-300">Quick Shortcuts</div>
                    <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
                      <span>Show / Hide:</span>
                      <span className="text-right font-mono text-sky-300">Ctrl+Shift+H</span>
                      <span>Listen / Pause:</span>
                      <span className="text-right font-mono text-sky-300">Ctrl+Shift+L</span>
                      <span>Ask AI Now:</span>
                      <span className="text-right font-mono text-sky-300">Ctrl+Shift+Space</span>
                      <span>Region Snip:</span>
                      <span className="text-right font-mono text-sky-300">Ctrl+Shift+S</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            onClick={() => void toggleCompact()}
            title={isCompact ? 'Expand Overlay Panel' : 'Collapse to Slim Floating Bar'}
            className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            {isCompact ? (
              <Maximize2 className="h-3.5 w-3.5" />
            ) : (
              <Minimize2 className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            onClick={() => void window.copilotApi.minimizeWindow()}
            title={
              settings.overlay.contentProtection && !settings.overlay.stealthTrayHidden
                ? 'Minimize to System Tray (Restore via Tray or Ctrl+Shift+H)'
                : 'Minimize Window'
            }
            className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={() => void window.copilotApi.hideWindow()}
            title="Hide Window (Restore with Ctrl+Shift+H)"
            className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-rose-500/25 hover:text-rose-200"
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  )
}
