import { useEffect, useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { openMicrophone } from '../hooks/microphone'
import { useAppStore } from '../store/useAppStore'

// Measure the selected input locally. No recording, playback or provider requests.
export function MicCheck() {
  const listening = useAppStore(s => s.isListening)
  const audio = useAppStore(s => s.settings.audio)
  const [running, setRunning] = useState(false)
  const [level, setLevel] = useState(-90)
  const [message, setMessage] = useState('')
  const meter = useRef<HTMLMeterElement>(null)
  useEffect(() => {
    setRunning(false)
    setMessage('')
  }, [listening, audio.micDeviceId, audio.captureSystemAudio])
  useEffect(() => {
    if (!running || listening) return
    let stopped = false
    let stream: MediaStream | undefined
    let context: AudioContext | undefined
    let timer: number | undefined
    const clean = () => {
      stopped = true
      window.clearInterval(timer)
      stream?.getTracks().forEach(t => t.stop())
      if (context && context.state !== 'closed') void context.close()
    }
    const check = async () => {
      setMessage('Opening microphone…')
      const input = await openMicrophone(audio.micDeviceId, audio.captureSystemAudio)
      stream = input.stream
      if (stopped) return clean()
      context = new AudioContext()
      const source = context.createMediaStreamSource(stream)
      const node = context.createAnalyser()
      node.fftSize = 2048
      source.connect(node)
      await context.resume()
      if (stopped) return
      const samples = new Float32Array(node.fftSize)
      const start = performance.now()
      let peak = -100
      let voiced = 0
      const device = input.usedDefault ? 'Using the default mic. ' : ''
      setMessage(device + 'Speak normally for five seconds.')
      timer = window.setInterval(() => {
        node.getFloatTimeDomainData(samples)
        let sum = 0
        for (const sample of samples) sum += sample * sample
        const db = Math.round(10 * Math.log10(Math.max(1e-10, sum / samples.length)))
        if (meter.current) meter.current.value = db
        peak = Math.max(peak, db)
        if (db >= audio.vadThresholdDb) voiced++
        if (performance.now() - start < 5000) return
        setLevel(peak)
        setMessage(device + (voiced >= 3
          ? 'Signal detected. Peak ' + peak + ' dB.'
          : peak < -85 ? 'No signal. Check mute and the selected device.'
            : 'Low signal. Move closer or raise your input volume.'))
        setRunning(false)
      }, 65)
    }
    void check().catch(error => {
      if (stopped) return
      setMessage(error instanceof Error ? error.message : 'Cannot open microphone.')
      setRunning(false)
    })
    return clean
  }, [running, listening, audio.micDeviceId, audio.captureSystemAudio, audio.vadThresholdDb])
  return (
    <div className="mt-2 space-y-1.5 text-[11px] text-slate-300">
      <div className="flex items-center gap-2">
        <button disabled={listening} type="button" className="flex shrink-0 items-center gap-1.5 rounded-md bg-teal-300/10 px-2 py-1 text-teal-200 disabled:opacity-50"
          onClick={() => { setMessage(''); setLevel(-90); setRunning(!running) }}>
          {running ? <Square size={12} /> : <Mic size={13} />}{running ? 'Stop test' : 'Test mic'}
        </button>
        <meter ref={meter} min={-90} max={0} value={running || message ? level : -90}
          className="min-w-0 flex-1" aria-label="Microphone input level" />
      </div>
      <p>{listening ? 'Pause listening to run a local mic check.' : message || 'Five-second local check. Audio stays on this device.'}</p>
      {!audio.captureMicrophone && <p className="text-amber-200">Choose Both or Mic to use this input in Live.</p>}
    </div>
  )
}
