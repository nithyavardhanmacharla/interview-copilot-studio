import React from 'react'
import { Headphones, Mic, Volume2 } from 'lucide-react'
import { AUDIO_CAPTURE_MODES, getAudioCaptureMode } from '../../../shared/constants'
import type { AudioCaptureMode } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

interface AudioModeSelectorProps {
  compact?: boolean
}

const MODE_STYLE: Record<AudioCaptureMode, { activeClass: string; icon: React.ReactNode }> = {
  system: {
    activeClass: 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/45',
    icon: <Volume2 className="h-3 w-3" />
  },
  mic: {
    activeClass: 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/45',
    icon: <Mic className="h-3 w-3" />
  },
  both: {
    activeClass: 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-400/45',
    icon: <Headphones className="h-3 w-3" />
  }
}

export const AudioModeSelector: React.FC<AudioModeSelectorProps> = ({ compact = false }) => {
  const audioSettings = useAppStore((s) => s.settings.audio)
  const setAudioCaptureMode = useAppStore((s) => s.setAudioCaptureMode)
  const currentMode = getAudioCaptureMode(audioSettings)

  return (
    <div
      className={
        compact
          ? 'inline-flex items-center rounded-md border border-white/10 bg-slate-950/75 p-0.5'
          : 'grid grid-cols-3 gap-1.5 rounded-lg border border-white/10 bg-slate-950/60 p-1'
      }
      role="group"
      aria-label="Audio capture mode"
    >
      {AUDIO_CAPTURE_MODES.map((m) => {
        const active = currentMode === m.id
        const meta = MODE_STYLE[m.id]
        return (
          <button
            key={m.id}
            type="button"
            title={m.description}
            onClick={() => void setAudioCaptureMode(m.id)}
            className={`flex items-center justify-center gap-1 rounded transition ${
              compact ? 'px-2 py-0.5 text-[10px] font-semibold' : 'px-2 py-1.5 text-[11px] font-semibold'
            } ${
              active
                ? meta.activeClass
                : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            {meta.icon}
            <span>{compact ? m.shortLabel : m.label}</span>
          </button>
        )
      })}
    </div>
  )
}
