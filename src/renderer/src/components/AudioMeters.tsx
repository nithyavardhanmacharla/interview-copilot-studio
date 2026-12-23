import { Mic, Volume2 } from 'lucide-react'
import { useAppStore } from '../store/useAppStore'

// Meter changes arrive many times a second. Keep this subscription separate
// from the transcript list, overlay menus and settings form.
export function AudioMeters({ variant }: { variant: 'header' | 'transcript' | 'settings' }) {
  const levels = useAppStore((s) => s.audioLevels)
  const audio = useAppStore((s) => s.settings.audio)
  const channels = [
    {
      name: 'System Audio', short: 'Sys', role: 'Interviewer', Icon: Volume2,
      enabled: audio.captureSystemAudio, db: levels.interviewerDb,
      color: 'text-sky-300', bar: levels.interviewerSpeaking || variant === 'settings' ? 'bg-sky-400' : 'bg-sky-600/60'
    },
    {
      name: 'Microphone', short: 'Mic', role: 'You', Icon: Mic,
      enabled: audio.captureMicrophone, db: levels.userDb,
      color: 'text-teal-300', bar: levels.userSpeaking || variant === 'settings' ? 'bg-teal-400' : 'bg-teal-600/60'
    }
  ]
  const size = variant === 'settings' ? 'h-2' : variant === 'header' ? 'h-1.5 w-7' : 'h-1.5 w-12'
  return (
    <>
      {channels.map(({ name, short, role, Icon, enabled, db, color, bar }) => {
        if (variant === 'header' && !enabled) return null
        const level = enabled ? Math.max(0, Math.min(100, ((db + 60) / 60) * 100)) : 0
        const meter = (
          <div
            role="meter"
            aria-label={name}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(level)}
            aria-valuetext={`${db} dB`}
            className={`${size} overflow-hidden rounded-full bg-slate-700`}
          >
            <div
              className={`h-full origin-left transition-transform duration-75 ${bar}`}
              style={{ transform: `scaleX(${level / 100})` }}
            />
          </div>
        )
        if (variant === 'settings') {
          return (
            <div key={name} className={enabled ? '' : 'opacity-45'}>
              <div className={`mb-1 flex justify-between text-[11px] ${color}`}>
                <span>{name} [{role}]</span>
                <span className="font-mono">{enabled ? `${db} dB` : 'Off'}</span>
              </div>
              {enabled && meter}
            </div>
          )
        }
        return (
          <div
            key={name}
            className={`flex items-center gap-1 ${enabled ? '' : 'opacity-45'}`}
            title={enabled ? `${name}: ${db} dB` : `${name} muted`}
          >
            <Icon className={`h-3 w-3 ${color}`} />
            {variant === 'transcript' && <span className="text-slate-400">{short}:</span>}
            {enabled && meter}
            {variant === 'transcript' && (
              <span className="w-9 font-mono text-slate-400">{enabled ? `${db}dB` : 'Off'}</span>
            )}
          </div>
        )
      })}
    </>
  )
}
