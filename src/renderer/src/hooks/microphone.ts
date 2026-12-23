// Only cancel speaker playback when loopback is already capturing it on
// another channel. In Mic Only, speech coming from the room is the input.
export async function openMicrophone(
  deviceId: string,
  captureSystemAudio: boolean
): Promise<{ stream: MediaStream; usedDefault: boolean }> {
  const devices = navigator.mediaDevices
  if (!devices?.getUserMedia) throw new Error('Microphone capture is unavailable.')

  async function request(selected?: string): Promise<MediaStream> {
    const stream = await devices.getUserMedia({
      audio: {
        ...(selected ? { deviceId: { exact: selected } } : {}),
        channelCount: { ideal: 1 },
        autoGainControl: true,
        echoCancellation: captureSystemAudio,
        noiseSuppression: true
      }
    })
    const track = stream.getAudioTracks()[0]
    if (track && track.readyState !== 'ended' && track.enabled !== false) return stream
    stream.getTracks().forEach((t) => t.stop())
    throw new Error('No active microphone track. Check the input device in Audio settings.')
  }

  const selected = deviceId && deviceId !== 'default' ? deviceId : undefined
  try {
    return { stream: await request(selected), usedDefault: false }
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new Error('Microphone permission denied. Allow desktop microphone access in system privacy settings.')
    }
    if (!selected) throw error
    return { stream: await request(), usedDefault: true }
  }
}

// Some laptop arrays briefly raise the noise floor after loud speech. Reject
// low-level isolated spikes in that tail while retaining the selected threshold
// for quiet voices and sustained follow-up speech. All PCM is still collected.
export class MicPauseDetector {
  private previousDb = -Infinity
  private sustainedPeak = -Infinity
  private softSamples = 0

  reset(): void {
    this.previousDb = this.sustainedPeak = -Infinity
    this.softSamples = 0
  }

  isVoiced(db: number, threshold: number, samples: number, rate: number): boolean {
    // Two adjacent loud frames prevent a single click from raising the gate.
    this.sustainedPeak = Math.max(this.sustainedPeak, Math.min(db, this.previousDb))
    this.previousDb = db
    const tailGate = Math.min(-42, threshold + 9, this.sustainedPeak - 19)
    if (db < threshold || db >= tailGate) {
      this.softSamples = 0
      return db >= threshold
    }
    this.softSamples += samples
    return this.softSamples >= rate * 0.1
  }
}

// Some drivers ignore the browser's automatic gain request. Apply a single
// gain to the entire utterance so syllables retain their relative levels.
// Keep headroom, limit amplification, and leave digital silence alone.
export function normalizeMicrophoneSamples(samples: Float32Array): Float32Array {
  let peak = 0
  let energy = 0
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]
    if (!Number.isFinite(sample)) {
      samples[i] = 0
      continue
    }
    peak = Math.max(peak, Math.abs(sample))
    energy += sample * sample
  }
  const rms = Math.sqrt(energy / Math.max(1, samples.length))
  if (rms < 0.0005 || rms >= 0.08 || peak >= 0.9) return samples
  const gain = Math.min(12, 0.08 / rms, 0.9 / peak)
  for (let i = 0; i < samples.length; i++) samples[i] *= gain
  return samples
}
