import React from 'react'
import {
  Camera,
  Crop,
  Eye,
  EyeOff,
  Ghost,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  Shield,
  ShieldAlert,
  Sparkles,
  Unlock,
  Volume2
} from 'lucide-react'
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
  const isListening = useAppStore((s) => s.isListening)
  const audioLevels = useAppStore((s) => s.audioLevels)
  const stealthStatus = useAppStore((s) => s.stealthStatus)
  const isStreaming = useAppStore((s) => s.isStreaming)
  const saveSettings = useAppStore((s) => s.saveSettings)
  const triggerAnswer = useAppStore((s) => s.triggerAnswer)
  const addScreenshot = useAppStore((s) => s.addScreenshot)

  const isCompact = settings.overlay.compactMode
  const isPassive = stealthStatus?.interactionMode === 'passive'
  const isProtected =
    (stealthStatus?.displayAffinity ?? (settings.overlay.contentProtection ? 0x11 : 0)) === 0x11

  const toggleCompact = async (): Promise<void> => {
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

  return (
    <header
      className={`drag-region flex flex-col gap-1.5 bg-slate-950/80 px-3 ${
        isCompact ? 'py-1.5' : 'border-b border-white/10 py-2'
      }`}
    >
      {/* Interactive Mode Amber Warning Ring */}
      {!isPassive && !isCompact && (
        <div className="no-drag flex items-center justify-between rounded-md border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200">
          <span className="flex items-center gap-1.5">
            <Unlock className="h-3 w-3 text-amber-400" />
            INTERACTIVE — Press <kbd className="rounded bg-amber-500/20 px-1 font-mono">Ctrl+Shift+I</kbd> to lock Passive Stealth
          </span>
          <button
            onClick={() => void toggleInteraction()}
            className="rounded bg-amber-500/25 px-2 py-0.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-500/40"
          >
            Lock Now
          </button>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        {/* Left: Status + Dual Audio Meters + Protection Badge */}
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              isListening
                ? 'animate-pulse bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                : 'bg-slate-500'
            }`}
          />

          <button
            onClick={() => void toggleProtection()}
            title="Toggle Screen-Capture Protection (WDA_EXCLUDEFROMCAPTURE)"
            className={`no-drag flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
              isProtected
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
            }`}
          >
            {isProtected ? (
              <>
                <Shield className="h-3 w-3" /> Protected
              </>
            ) : (
              <>
                <ShieldAlert className="h-3 w-3" /> Visible
              </>
            )}
          </button>

          {isPassive && (
            <span className="flex items-center gap-1 rounded-full border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
              <Lock className="h-2.5 w-2.5" /> Passive
            </span>
          )}

          {/* Dual Mini Audio Level Bars */}
          <div className="hidden items-center gap-2 sm:flex">
            <div className="flex items-center gap-1" title={`System Audio: ${audioLevels.interviewerDb} dB`}>
              <Volume2 className="h-3 w-3 text-sky-400" />
              <div className="h-1.5 w-10 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all duration-75 ${
                    audioLevels.interviewerSpeaking ? 'bg-sky-400' : 'bg-sky-600/60'
                  }`}
                  style={{ width: `${dbToPercent(audioLevels.interviewerDb)}%` }}
                />
              </div>
            </div>
            <div className="flex items-center gap-1" title={`Microphone: ${audioLevels.userDb} dB`}>
              <Mic className="h-3 w-3 text-emerald-400" />
              <div className="h-1.5 w-10 overflow-hidden rounded-full bg-slate-800">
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

        {/* Right: Quick Triggers & Window Controls */}
        <div className="no-drag flex items-center gap-1">
          <button
            onClick={() => void onToggleListening()}
            title="Start / Pause Dual Audio Listening (Ctrl+Shift+L)"
            className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition ${
              isListening
                ? 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
            }`}
          >
            {isListening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            <span>{isListening ? 'Pause' : 'Listen'}</span>
          </button>

          <button
            onClick={() => void triggerAnswer()}
            disabled={isStreaming}
            title="Force-Generate AI Answer (Ctrl+Shift+Space)"
            className="flex items-center gap-1 rounded-md bg-sky-500/20 px-2 py-1 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-500/35 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Ask</span>
          </button>

          <button
            onClick={() => void window.copilotApi.openSnipper()}
            title="Region Snip (Ctrl+Shift+S)"
            className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <Crop className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={() => void handleFullCapture()}
            title="Full-Screen Capture & Analyze (Ctrl+Shift+F)"
            className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <Camera className="h-3.5 w-3.5" />
          </button>

          {!isCompact && (
            <>
              <button
                onClick={() => void toggleGhost()}
                title="Toggle Click-Through Ghost Mode (Ctrl+Shift+G)"
                className={`rounded-md p-1.5 transition ${
                  stealthStatus?.clickThroughEnabled
                    ? 'bg-purple-500/30 text-purple-200'
                    : 'bg-white/5 text-slate-300 hover:bg-white/15'
                }`}
              >
                <Ghost className="h-3.5 w-3.5" />
              </button>

              <div
                className="mx-0.5 hidden items-center gap-1 rounded-md bg-white/5 px-1.5 py-1 md:flex"
                title={`Window Opacity: ${Math.round(settings.overlay.opacity * 100)}%`}
              >
                <Eye className="h-3 w-3 text-slate-400" />
                <input
                  type="range"
                  min={0.3}
                  max={1}
                  step={0.05}
                  value={settings.overlay.opacity}
                  onChange={(e) => void handleOpacityChange(Number(e.target.value))}
                  className="h-1 w-12 accent-sky-400"
                />
              </div>
            </>
          )}

          <button
            onClick={() => void toggleCompact()}
            title={isCompact ? 'Expand Overlay Panel' : 'Collapse to Slim Bar'}
            className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            {isCompact ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            onClick={() => void window.copilotApi.minimizeWindow()}
            title={
              settings.overlay.contentProtection && !settings.overlay.stealthTrayHidden
                ? 'Minimize to System Tray (Restore via Tray or Ctrl+Shift+H)'
                : 'Minimize to Taskbar'
            }
            className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={() => void window.copilotApi.hideWindow()}
            title="Hide Overlay to Tray (Ctrl+Shift+H)"
            className="rounded-md bg-white/5 p-1.5 text-slate-300 hover:bg-rose-500/25 hover:text-rose-200"
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  )
}
