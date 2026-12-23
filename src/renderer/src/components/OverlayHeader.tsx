import React, { useEffect, useRef, useState } from 'react'
import {
  AudioLines, ChevronDown, Eye, EyeOff, Ghost, GripHorizontal, Headphones, Highlighter,
  Lock, Maximize2, Mic, Minimize2, Minus, PanelTopOpen, Pause, Scan, Shield,
  ShieldAlert, SlidersHorizontal, Sparkles, Square, Unlock, Volume2
} from 'lucide-react'
import { AUDIO_CAPTURE_MODES, getAudioCaptureMode } from '../../../shared/constants'
import type { AudioCaptureMode, HotkeyAction } from '../../../shared/types'
import { AudioMeters } from './AudioMeters'
import { CaptureButtons } from './ModeSelector'
import { useAppStore } from '../store/useAppStore'

interface OverlayHeaderProps {
  onToggleListening: () => Promise<void>
}

const sources = {
  system: { Icon: Volume2, label: 'System audio', short: 'System' },
  mic: { Icon: Mic, label: 'Microphone', short: 'Mic' },
  both: { Icon: Headphones, label: 'System + mic', short: 'Both' }
}

const windowButton = 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-teal-300'
const menuRow = 'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-slate-200 hover:bg-white/[0.07] focus-visible:outline focus-visible:outline-teal-300 aria-pressed:text-teal-200'
const menuState = 'ml-auto text-[11px] tabular-nums'
const shortcuts = [
  ['Show or hide', 'toggleOverlay'],
  ['Listen or pause', 'toggleListening'],
  ['Ask now', 'forceAnswer'],
  ['Snip', 'regionSnip']
] as const

function AudioSource({ condensed }: { condensed: boolean }) {
  const audio = useAppStore((s) => s.settings.audio)
  const setMode = useAppStore((s) => s.setAudioCaptureMode)
  const current = getAudioCaptureMode(audio)
  const { Icon, label, short } = sources[current]
  const disabled = !audio.captureSystemAudio && !audio.captureMicrophone
  return (
    <label
      title={disabled ? 'Choose an audio source' : `Audio source · ${label}`}
      className="relative flex h-7 items-center justify-center gap-1.5 rounded-md border border-white/10 bg-white/[0.05] px-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 focus-within:ring-1 focus-within:ring-teal-300 min-[460px]:px-2"
    >
      <Icon size={14} className={disabled ? 'text-amber-300' : 'text-slate-300'} />
      <span className={condensed ? 'hidden min-[450px]:inline' : ''}>
        <span className="min-[570px]:hidden">{disabled ? 'Off' : short}</span>
        <span className="hidden min-[570px]:inline">{disabled ? 'Choose audio' : label}</span>
      </span>
      <ChevronDown size={12} className="text-slate-400" />
      <select
        aria-label="Audio source"
        value={disabled ? '' : current}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 [color-scheme:dark]"
        onChange={(event) => void setMode(event.target.value as AudioCaptureMode)}
      >
        {disabled && <option value="" disabled>Choose audio</option>}
        {AUDIO_CAPTURE_MODES.map((mode) => (
          <option key={mode.id} value={mode.id} title={mode.description}>{sources[mode.id].label}</option>
        ))}
      </select>
    </label>
  )
}

export const OverlayHeader: React.FC<OverlayHeaderProps> = ({ onToggleListening }) => {
  const settings = useAppStore((s) => s.settings)
  const activeTab = useAppStore((s) => s.activeTab)
  const focusMode = useAppStore((s) => s.focusMode)
  const isListening = useAppStore((s) => s.isListening)
  const stealthStatus = useAppStore((s) => s.stealthStatus)
  const isStreaming = useAppStore((s) => s.isStreaming)
  const saveSettings = useAppStore((s) => s.saveSettings)
  const toggleFocusMode = useAppStore((s) => s.toggleFocusMode)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  const { overlay, hotkeys } = settings
  const compact = overlay.compactMode
  const focused = focusMode && activeTab === 'live'
  const showAsk = compact || focused || activeTab !== 'live'
  const showCapture = compact || focused || (activeTab !== 'live' && activeTab !== 'transcript')
  const passive = stealthStatus?.interactionMode === 'passive'
  const ghost = Boolean(stealthStatus?.clickThroughEnabled)
  const protectedWindow = stealthStatus ? stealthStatus.displayAffinity === 0x11 : overlay.contentProtection
  const shortcut = (action: HotkeyAction): string => hotkeys[action].replace('CommandOrControl', 'Ctrl')

  useEffect(() => {
    if (!menuOpen) return
    if (passive || ghost) {
      setMenuOpen(false)
      return
    }
    const closeOutside = (event: Event): void => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        triggerRef.current?.focus()
      }
    }
    window.addEventListener('pointerdown', closeOutside)
    window.addEventListener('focusin', closeOutside)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('pointerdown', closeOutside)
      window.removeEventListener('focusin', closeOutside)
      window.removeEventListener('keydown', escape)
    }
  }, [menuOpen, passive, ghost])

  const toggleCompact = async (): Promise<void> => {
    setMenuOpen(false)
    await window.copilotApi.setCompactMode(!compact)
    useAppStore.setState((s) => ({
      settings: { ...s.settings, overlay: { ...s.settings.overlay, compactMode: !compact } }
    }))
  }

  const toggleProtection = async (): Promise<void> => {
    const contentProtection = !overlay.contentProtection
    const status = await window.copilotApi.setContentProtection(contentProtection)
    useAppStore.setState((s) => ({
      stealthStatus: status,
      settings: { ...s.settings, overlay: { ...s.settings.overlay, contentProtection } }
    }))
  }

  const toggleInteraction = async (): Promise<void> => {
    const status = await window.copilotApi.setInteractionMode(passive ? 'interactive' : 'passive')
    useAppStore.getState().setStealthStatus(status)
  }

  const toggleGhost = async (): Promise<void> => {
    setMenuOpen(false)
    const status = await window.copilotApi.setGhostMode(!ghost)
    useAppStore.getState().setStealthStatus(status)
  }

  const handleOpacityChange = async (val: number): Promise<void> => {
    const opacity = await window.copilotApi.setWindowOpacity(val)
    useAppStore.setState((s) => ({
      settings: { ...s.settings, overlay: { ...s.settings.overlay, opacity } }
    }))
  }

  const handleAskOrStop = async (): Promise<void> => {
    const state = useAppStore.getState()
    if (state.isStreaming && state.activeRequestId) {
      useAppStore.setState({ isStreaming: false, activeRequestId: null, streamingStatusText: null })
      await window.copilotApi.abortLlmStream(state.activeRequestId)
      return
    }
    await state.triggerAnswer()
  }

  // Mouse input goes to the window underneath in either mode. Keep the
  // keyboard shortcut to restore controls visible, even in the floating bar.
  if (passive || ghost) {
    const source = sources[getAudioCaptureMode(settings.audio)]
    return (
      <header className="flex h-10 shrink-0 items-center gap-2 bg-[#101929]/95 px-3 text-xs text-slate-300">
        <span className={`flex shrink-0 items-center gap-1.5 ${isListening ? 'text-teal-200' : ''}`}>
          <source.Icon size={14} />
          {isListening ? source.short : 'Paused'}
        </span>
        {isListening && (
          <div className="flex flex-col gap-0.5">
            <AudioMeters variant="header" />
          </div>
        )}
        <span className="ml-auto flex min-w-0 items-center gap-1.5">
          {passive ? <Lock size={14} /> : <Ghost size={14} />}
          {passive ? 'Unlock' : 'Enable clicks'}
          <kbd className="rounded bg-white/10 px-1.5 py-1 text-[11px] text-teal-200">
            {shortcut(passive ? 'toggleInteraction' : 'toggleGhost')}
          </kbd>
        </span>
      </header>
    )
  }

  return (
    <header
      className={`drag-region relative z-30 flex shrink-0 items-center bg-[#101929]/95 px-2 min-[460px]:px-3 ${focused ? 'h-10' : 'h-11'}`}
    >
      <div className="no-drag flex shrink-0 items-center gap-1.5">
        <button
          onClick={() => void onToggleListening()}
          title={`${isListening ? 'Pause listening' : 'Start listening'} (${shortcut('toggleListening')})`}
          aria-pressed={isListening}
          className={`flex h-7 w-[76px] items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-teal-200 ${isListening
            ? 'bg-teal-300/10 text-teal-200 ring-1 ring-inset ring-teal-300/40 hover:bg-teal-300/20'
            : 'bg-teal-300 text-slate-950 hover:bg-teal-200'}`}
        >
          {isListening ? <Pause size={14} fill="currentColor" /> : <AudioLines size={16} />}
          {isListening ? 'Pause' : 'Listen'}
        </button>
        <AudioSource condensed={showAsk} />
        {isListening && (
          <div className={`ml-0.5 hidden flex-col gap-0.5 ${showAsk ? 'min-[640px]:flex' : 'min-[450px]:flex'}`}>
            <AudioMeters variant="header" />
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-center overflow-hidden text-slate-600" title="Drag to move the window">
        <GripHorizontal size={18} />
      </div>

      <div className="no-drag flex shrink-0 items-center gap-0.5 text-slate-300">
        {showAsk && (
          <button
            onClick={() => void handleAskOrStop()}
            title={isStreaming ? 'Stop answering' : `Ask now (${shortcut('forceAnswer')})`}
            className={`flex h-7 w-14 items-center justify-center gap-1 rounded-md text-xs font-semibold transition-colors ${isStreaming
              ? 'bg-rose-400/15 text-rose-200 hover:bg-rose-400/25'
              : 'bg-white/[0.07] text-slate-100 hover:bg-white/15'}`}
          >
            {isStreaming ? <Square size={12} fill="currentColor" /> : <Sparkles size={14} />}
            {isStreaming ? 'Stop' : 'Ask'}
          </button>
        )}
        {showCapture && (
          <div className={compact ? 'flex' : 'hidden min-[555px]:flex'}>
            <CaptureButtons compact />
          </div>
        )}
        {activeTab === 'live' && !compact && (
          <button
            onClick={toggleFocusMode}
            aria-pressed={focused}
            aria-label={focused ? 'Exit focus' : 'Focus on answer'}
            title={focused ? 'Show the question and controls' : 'Focus on the answer'}
            className={`${windowButton} gap-1 min-[465px]:w-auto min-[465px]:px-2 ${focused ? 'bg-teal-300/10 !text-teal-200' : ''}`}
          >
            {focused ? <PanelTopOpen size={16} /> : <Scan size={16} />}
            <span className="hidden text-xs font-medium min-[465px]:inline">{focused ? 'Exit focus' : 'Focus'}</span>
          </button>
        )}
        {!compact && (
          <div className="relative" ref={menuRef}>
            <button
              ref={triggerRef}
              aria-label="Window and privacy controls"
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? 'window-controls' : undefined}
              onClick={() => setMenuOpen(!menuOpen)}
              title="Window and privacy controls"
              className={`${windowButton} relative ${menuOpen ? 'bg-white/10' : ''}`}
            >
              <SlidersHorizontal size={15} />
              {(overlay.incognitoMode || !protectedWindow) && (
                <span className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${protectedWindow ? 'bg-teal-300' : 'bg-amber-300'}`} />
              )}
            </button>
            {menuOpen && (
              <div
                id="window-controls"
                role="group"
                aria-label="Window and privacy controls"
                className="absolute -right-[84px] top-9 z-50 max-h-[calc(100vh-54px)] w-72 overflow-y-auto rounded-xl border border-white/15 bg-[#121e31] p-2 text-xs text-slate-200 shadow-2xl"
              >
                {showCapture && (
                  <div className="flex items-center gap-1 border-b border-white/10 pb-1 min-[555px]:hidden" onClick={() => setMenuOpen(false)}>
                    <span className="mr-auto pl-2">Capture and ask</span>
                    <CaptureButtons compact />
                  </div>
                )}
                <label className="flex items-center gap-2 p-2">
                  <Eye size={14} /> Opacity
                  <input
                    aria-label="Window opacity"
                    type="range" min={0.3} max={1} step={0.05}
                    value={overlay.opacity}
                    onChange={(event) => void handleOpacityChange(Number(event.target.value))}
                    className="ml-auto w-32 accent-teal-300"
                  />
                  <span className="w-9 text-right tabular-nums text-teal-200">{Math.round(overlay.opacity * 100)}%</span>
                </label>
                {showCapture && (
                  <button
                    className={menuRow}
                    aria-pressed={overlay.cueMode}
                    onClick={() => void saveSettings({ ...settings, overlay: { ...overlay, cueMode: !overlay.cueMode } })}
                  >
                    <Highlighter size={15} /> Cue mode
                    <span className={menuState}>{overlay.cueMode ? 'On' : 'Off'} · {shortcut('toggleCueMode')}</span>
                  </button>
                )}
                <button
                  className={menuRow}
                  aria-pressed={overlay.incognitoMode}
                  title="Switching starts a new session and clears the current answer."
                  onClick={() => void saveSettings({ ...settings, overlay: { ...overlay, incognitoMode: !overlay.incognitoMode } })}
                >
                  <EyeOff size={15} /> Incognito · No history
                  <span className={menuState}>{overlay.incognitoMode ? 'On' : 'Off'}</span>
                </button>
                <button className={menuRow} onClick={() => void toggleProtection()} aria-pressed={overlay.contentProtection}>
                  {protectedWindow ? <Shield size={15} /> : <ShieldAlert size={15} className="text-amber-300" />}
                  Capture protection
                  <span className={menuState}>{protectedWindow ? 'On' : overlay.contentProtection ? 'Unavailable' : 'Off'}</span>
                </button>
                <button className={menuRow} onClick={() => void toggleInteraction()} aria-pressed={passive}>
                  {passive ? <Lock size={15} /> : <Unlock size={15} />}
                  Passive lock
                  <span className={menuState}>{passive ? 'On' : 'Off'} · {shortcut('toggleInteraction')}</span>
                </button>
                <button className={menuRow} onClick={() => void toggleGhost()} aria-pressed={ghost}>
                  <Ghost size={15} /> Click-through
                  <span className={menuState}>{ghost ? 'On' : 'Off'} · {shortcut('toggleGhost')}</span>
                </button>
                <div className="mt-1 border-t border-white/10 px-2 pt-2">
                  <div className="mb-1.5 font-medium">Window size</div>
                  <div className="grid grid-cols-3 gap-1">
                    {[
                      { label: 'Compact', w: 480, h: 420 },
                      { label: 'Comfort', w: 580, h: 620 },
                      { label: 'Tall', w: 680, h: 760 }
                    ].map(({ label, w, h }) => (
                      <button
                        key={label}
                        onClick={() => {
                          void window.copilotApi.setWindowSize(w, h)
                          setMenuOpen(false)
                        }}
                        className="h-7 rounded-md bg-white/[0.06] text-[11px] hover:bg-teal-300/10 hover:text-teal-200"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mx-2 mt-2 space-y-1 border-t border-white/10 py-2 text-[11px]">
                  {shortcuts.map(([label, action]) => (
                    <div key={action} className="flex justify-between text-slate-400">
                      {label}<kbd className="text-slate-200">{shortcut(action)}</kbd>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <button
          onClick={() => void toggleCompact()}
          title={compact ? 'Expand window' : 'Collapse to floating bar'}
          aria-label={compact ? 'Expand window' : 'Collapse to floating bar'}
          className={windowButton}
        >
          {compact ? <Maximize2 size={15} /> : <Minimize2 size={15} />}
        </button>
        <button
          onClick={() => void window.copilotApi.minimizeWindow()}
          title={overlay.contentProtection && !overlay.stealthTrayHidden ? 'Minimize to tray' : 'Minimize window'}
          aria-label="Minimize"
          className={windowButton}
        >
          <Minus size={16} />
        </button>
        <button
          onClick={() => void window.copilotApi.hideWindow()}
          title={`Hide window (${shortcut('toggleOverlay')})`}
          aria-label="Hide window"
          className={windowButton}
        >
          <EyeOff size={15} />
        </button>
      </div>
    </header>
  )
}
