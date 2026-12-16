import { useCallback, useEffect, useRef } from 'react'
import type { SpeakerRole, STTProviderId } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import type { SpeechRecognitionInstance } from '../env'

const WORKLET_PROCESSOR_CODE = `
class VadPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frameCount = 0;
    this.sumSq = 0;
    this.samples = 0;
    this.pcmBuffer = [];
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;
    const chCount = input.length;
    const frameLen = input[0].length;
    const activeChannels = [];
    for (let c = 0; c < chCount; c++) {
      const ch = input[c];
      if (!ch) continue;
      let peak = 0;
      for (let i = 0; i < frameLen; i++) {
        const v = Math.abs(ch[i] || 0);
        if (v > peak) peak = v;
      }
      if (peak > 1e-6) activeChannels.push(ch);
    }
    const mixCount = Math.max(1, activeChannels.length);
    for (let i = 0; i < frameLen; i++) {
      let s = 0;
      if (activeChannels.length > 0) {
        for (let c = 0; c < activeChannels.length; c++) {
          s += activeChannels[c][i] || 0;
        }
        s /= mixCount;
      }
      this.sumSq += s * s;
      this.samples += 1;
      this.pcmBuffer.push(s);
    }
    this.frameCount += 1;
    // Post ~every 42ms (at 48kHz, 128 samples/quantum => ~16 quanta)
    if (this.frameCount >= 16) {
      const rms = Math.sqrt(this.sumSq / Math.max(1, this.samples));
      const rmsDb = 20 * Math.log10(Math.max(rms, 1e-5));
      const chunk = new Float32Array(this.pcmBuffer);
      this.port.postMessage({ rmsDb, pcm: chunk }, [chunk.buffer]);
      this.frameCount = 0;
      this.sumSq = 0;
      this.samples = 0;
      this.pcmBuffer = [];
    }
    return true;
  }
}
registerProcessor('vad-pcm-processor', VadPcmProcessor);
`

const HALLUCINATION_SET = new Set([
  'thank you.',
  'thank you',
  'thanks for watching.',
  'thanks for watching',
  'you',
  'bye.',
  'subtitle by',
  'amara.org'
])

function downsampleTo16kInt16(
  float32Samples: Float32Array,
  inputSampleRate: number
): Int16Array {
  if (inputSampleRate === 16000) {
    const out = new Int16Array(float32Samples.length)
    for (let i = 0; i < float32Samples.length; i++) {
      const clamped = Math.max(-1, Math.min(1, float32Samples[i]))
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
    }
    return out
  }

  const ratio = inputSampleRate / 16000
  const outLength = Math.max(1, Math.floor(float32Samples.length / ratio))
  const result = new Int16Array(outLength)
  let offsetResult = 0
  let offsetBuffer = 0

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio)
    let accum = 0
    let count = 0
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < float32Samples.length; i++) {
      accum += float32Samples[i]
      count++
    }
    const sample = count > 0 ? accum / count : 0
    const clamped = Math.max(-1, Math.min(1, sample))
    result[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
    offsetResult++
    offsetBuffer = nextOffsetBuffer
  }
  return result
}

function mergeFloatChunks(chunks: Float32Array[], totalLen?: number): Float32Array {
  const len = totalLen ?? chunks.reduce((acc, c) => acc + c.length, 0)
  const merged = new Float32Array(len)
  let offset = 0
  for (const c of chunks) {
    merged.set(c, offset)
    offset += c.length
  }
  return merged
}

/**
 * Digital Windows WASAPI loopback captures post-mixer audio, which is often soft (-55 to -40 dB)
 * at comfortable speaker levels. Smoothly normalize quiet loopback speech without boosting noise floor.
 */
function normalizeLoopbackSamples(samples: Float32Array): Float32Array {
  let maxAbs = 0
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i])
    if (a > maxAbs) maxAbs = a
  }
  if (maxAbs < 0.001 || maxAbs >= 0.35) {
    return samples
  }
  const gain = Math.min(10, 0.45 / maxAbs)
  const out = new Float32Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-0.95, Math.min(0.95, samples[i] * gain))
  }
  return out
}

function encodeWavFromFloatChunks(
  chunks: Float32Array[],
  inputSampleRate: number,
  normalizeLoopback = false
): ArrayBuffer {
  const merged = mergeFloatChunks(chunks)
  const prepared = normalizeLoopback ? normalizeLoopbackSamples(merged) : merged

  const pcm16 = downsampleTo16kInt16(prepared, inputSampleRate)
  const dataByteLength = pcm16.length * 2
  const buffer = new ArrayBuffer(44 + dataByteLength)
  const view = new DataView(buffer)

  const writeStr = (off: number, str: string): void => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(off + i, str.charCodeAt(i))
    }
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataByteLength, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, 16000, true) // sample rate
  view.setUint32(28, 16000 * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeStr(36, 'data')
  view.setUint32(40, dataByteLength, true)

  const outView = new Int16Array(buffer, 44)
  outView.set(pcm16)
  return buffer
}

interface ChannelPipeline {
  speaker: SpeakerRole
  stream: MediaStream
  ctx: AudioContext
  cleanup: () => void
}

export function useDualAudio(): {
  startListening: () => Promise<void>
  stopListening: () => Promise<void>
  toggleListening: () => Promise<void>
} {
  const settings = useAppStore((s) => s.settings)
  const isListening = useAppStore((s) => s.isListening)
  const channelsRef = useRef<ChannelPipeline[]>([])
  const speechRecRef = useRef<SpeechRecognitionInstance | null>(null)
  const isListeningRef = useRef(false)
  const isStartingRef = useRef(false)
  const lastLiveKeyRef = useRef('')
  const activeMicDeviceRef = useRef<string>('default')
  const channelSyncQueueRef = useRef<Promise<void>>(Promise.resolve())

  const stopWebSpeech = useCallback(() => {
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop()
      } catch {
        // ignore
      }
      speechRecRef.current = null
    }
    useAppStore.getState().setInterim('user', '')
  }, [])

  const stopListening = useCallback(async () => {
    isListeningRef.current = false
    useAppStore.getState().setListening(false)
    useAppStore.getState().setInterim('interviewer', '')
    useAppStore.getState().setInterim('user', '')
    useAppStore.getState().setAudioLevels({
      interviewerDb: -60,
      userDb: -60,
      interviewerSpeaking: false,
      userSpeaking: false
    })

    for (const ch of channelsRef.current) {
      try {
        ch.cleanup()
        ch.stream.getTracks().forEach((t) => t.stop())
        await ch.ctx.close().catch(() => {})
      } catch {
        // ignore
      }
    }
    channelsRef.current = []

    stopWebSpeech()
    await window.copilotApi.stopLiveSttStream().catch(() => {})
  }, [stopWebSpeech])

  const handleUtteranceTranscript = useCallback(
    async (
      speaker: SpeakerRole,
      rawText: string,
      latencyMs: number,
      providerTag?: string
    ) => {
      const cleaned = rawText.trim()
      if (!cleaned) return
      if (HALLUCINATION_SET.has(cleaned.toLowerCase())) return

      const store = useAppStore.getState()
      store.addTranscriptEntry({
        id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        speaker,
        text: cleaned,
        timestamp: Date.now(),
        isFinal: true,
        sttLatencyMs: latencyMs,
        provider: providerTag ?? (store.runtimeSttProvider || store.settings.stt.provider)
      })

      if (speaker === 'interviewer' && store.settings.audio.autoTriggerAnswer) {
        const candidateQ = useAppStore.getState().pendingAutoQuestion || cleaned
        const isQuestion = await window.copilotApi.checkIsQuestion(candidateQ)
        if (isQuestion && !useAppStore.getState().isStreaming) {
          void useAppStore.getState().triggerAnswer({
            questionOverride: candidateQ
          })
        }
      }
    },
    []
  )

  const attachAudioChannel = useCallback(
    async (speaker: SpeakerRole, stream: MediaStream) => {
      const ctx = new AudioContext({ latencyHint: 'interactive' })
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {})
      }
      const source = ctx.createMediaStreamSource(stream)
      const sampleRate = ctx.sampleRate

      // VAD & Live Hybrid-VAD state per channel
      const preRoll: Float32Array[] = []
      const MAX_PREROLL_FRAMES = 12 // ~500ms pre-roll so early syllables never clip
      let speechFrames: Float32Array[] = []
      let isSpeaking = false
      let speechStartAt = 0
      let lastVoiceAt = 0
      let lastSpeechElapsedLabel = -1
      let liveAccum: Float32Array[] = []
      let liveSamples = 0
      let liveSpeaking = false
      let liveLastVoiceAt = 0

      const flushLiveChunks = (): void => {
        if (liveSamples <= 0) return
        const merged = mergeFloatChunks(liveAccum, liveSamples)
        liveAccum = []
        liveSamples = 0
        const prepared =
          speaker === 'interviewer' ? normalizeLoopbackSamples(merged) : merged
        const pcm16 = downsampleTo16kInt16(prepared, sampleRate)
        window.copilotApi.sendLiveSttPcm(speaker, pcm16.buffer as ArrayBuffer)
      }

      const flushVadSpeech = async (): Promise<void> => {
        if (speechFrames.length === 0) return
        const framesToSend = speechFrames
        const durationMs = Math.max(180, Date.now() - speechStartAt)
        speechFrames = []
        isSpeaking = false

        const st = useAppStore.getState()
        const activeProvider: STTProviderId =
          st.runtimeSttProvider ?? st.settings.stt.provider
        if (
          activeProvider === 'deepgram' ||
          activeProvider === 'gemini-live-transcribe' ||
          activeProvider === 'web-speech'
        ) {
          st.setInterim(speaker, '')
          return
        }
        const minSpeechMs = Math.max(120, st.settings.audio.minSpeechDurationMs ?? 350)
        if (durationMs < minSpeechMs) {
          st.setInterim(speaker, '')
          return
        }

        st.setInterim(speaker, 'Transcribing speech...')
        try {
          const wavBuffer = encodeWavFromFloatChunks(
            framesToSend,
            sampleRate,
            speaker === 'interviewer'
          )
          const result = await window.copilotApi.transcribeAudioChunk({
            audioBuffer: wavBuffer,
            mimeType: 'audio/wav',
            speaker,
            durationMs,
            providerOverride: st.runtimeSttProvider ?? undefined
          })

          if (result.fallbackNotice) {
            useAppStore.getState().setStatusNotice({
              type: 'info',
              text: result.fallbackNotice
            })
          }

          if (result.error) {
            useAppStore.getState().setInterim(speaker, '')
            useAppStore.getState().setStatusNotice({
              type: 'error',
              text: result.error
            })
            return
          }

          useAppStore.getState().setActiveSttTarget(result.provider, result.model ?? null)

          if (result.text) {
            const providerLabel = result.model
              ? `${result.provider}/${result.model}`
              : result.provider
            await handleUtteranceTranscript(
              speaker,
              result.text,
              result.latencyMs,
              providerLabel
            )
          } else {
            useAppStore.getState().setInterim(speaker, '')
          }
        } catch (err) {
          useAppStore.getState().setInterim(speaker, '')
          useAppStore.getState().setStatusNotice({
            type: 'error',
            text: `Transcription error: ${err instanceof Error ? err.message : String(err)}`
          })
        }
      }

      let lastMeterUpdateAt = 0
      let lastMeterDb = -60
      let lastMeterSpeaking = false

      const processAudioFrame = (rmsDb: number, pcm: Float32Array): void => {
        if (!isListeningRef.current) return

        const st = useAppStore.getState()
        const currentSettings = st.settings
        const effectiveSttProvider = st.runtimeSttProvider ?? currentSettings.stt.provider
        // Digital WASAPI system loopback has no room noise floor, so cap sensitivity at <= -56 dB
        // to capture soft speakers immediately without clipping.
        const threshold =
          speaker === 'interviewer'
            ? Math.min(currentSettings.audio.vadThresholdDb, -56)
            : currentSettings.audio.vadThresholdDb
        const silenceLimit = currentSettings.audio.silenceDurationMs
        const maxDuration = Math.max(1500, currentSettings.audio.maxChunkDurationMs || 4500)
        const now = Date.now()
        const aboveThreshold = rmsDb >= threshold
        const roundedDb = Math.max(-60, Math.min(0, Math.round(rmsDb)))

        if (
          now - lastMeterUpdateAt >= 60 &&
          (Math.abs(roundedDb - lastMeterDb) >= 2 || aboveThreshold !== lastMeterSpeaking)
        ) {
          lastMeterUpdateAt = now
          lastMeterDb = roundedDb
          lastMeterSpeaking = aboveThreshold
          useAppStore.getState().setAudioLevels(
            speaker === 'interviewer'
              ? {
                  interviewerDb: roundedDb,
                  interviewerSpeaking: aboveThreshold
                }
              : {
                  userDb: roundedDb,
                  userSpeaking: aboveThreshold
                }
          )
        }

        if (effectiveSttProvider === 'deepgram') {
          liveAccum.push(pcm)
          liveSamples += pcm.length
          if (liveSamples >= sampleRate * 0.1) {
            flushLiveChunks()
          }
          return
        }

        if (effectiveSttProvider === 'gemini-live-transcribe') {
          // Hybrid VAD: stream pre-roll + active speech in crisp 100ms frames, then send audioStreamEnd
          // on silence pause so Gemini Live finalizes quickly without burning quota on long silences.
          if (aboveThreshold) {
            liveLastVoiceAt = now
            if (!liveSpeaking) {
              liveSpeaking = true
              const currentInterim =
                speaker === 'interviewer' ? st.interviewerInterim : st.userInterim
              if (!currentInterim) {
                st.setInterim(speaker, 'Hearing speech...')
              }
              for (const pre of preRoll) {
                liveAccum.push(pre)
                liveSamples += pre.length
              }
              preRoll.length = 0
            }
            liveAccum.push(pcm)
            liveSamples += pcm.length
            if (liveSamples >= sampleRate * 0.1) {
              flushLiveChunks()
            }
          } else if (liveSpeaking) {
            if (now - liveLastVoiceAt < silenceLimit) {
              liveAccum.push(pcm)
              liveSamples += pcm.length
              if (liveSamples >= sampleRate * 0.1) {
                flushLiveChunks()
              }
            } else {
              flushLiveChunks()
              window.copilotApi.endLiveSttTurn(speaker)
              liveSpeaking = false
              const cur = speaker === 'interviewer' ? st.interviewerInterim : st.userInterim
              if (cur === 'Hearing speech...' || cur === 'Listening...') {
                st.setInterim(speaker, '')
              }
            }
          } else {
            preRoll.push(pcm)
            if (preRoll.length > MAX_PREROLL_FRAMES) {
              preRoll.shift()
            }
          }
          return
        }

        if (effectiveSttProvider === 'web-speech') {
          return
        }

        if (aboveThreshold) {
          lastVoiceAt = now
          if (!isSpeaking) {
            isSpeaking = true
            speechStartAt = now
            lastSpeechElapsedLabel = 0
            speechFrames = [...preRoll, pcm]
            preRoll.length = 0
            useAppStore.getState().setInterim(speaker, 'Capturing speech...')
          } else {
            speechFrames.push(pcm)
            const secLabel = Math.floor((now - speechStartAt) / 500)
            if (secLabel > lastSpeechElapsedLabel && secLabel > 0) {
              lastSpeechElapsedLabel = secLabel
              useAppStore
                .getState()
                .setInterim(speaker, `Capturing speech (${(secLabel * 0.5).toFixed(1)}s)...`)
            }
            if (now - speechStartAt >= maxDuration) {
              void flushVadSpeech()
            }
          }
        } else if (isSpeaking) {
          speechFrames.push(pcm)
          if (now - lastVoiceAt >= silenceLimit) {
            void flushVadSpeech()
          }
        } else {
          preRoll.push(pcm)
          if (preRoll.length > MAX_PREROLL_FRAMES) {
            preRoll.shift()
          }
        }
      }

      let workletNode: AudioWorkletNode | null = null
      let workletUrl: string | null = null
      let scriptNode: ScriptProcessorNode | null = null
      const silentGain = ctx.createGain()
      silentGain.gain.value = 0

      try {
        const blob = new Blob([WORKLET_PROCESSOR_CODE], {
          type: 'application/javascript'
        })
        workletUrl = URL.createObjectURL(blob)
        await ctx.audioWorklet.addModule(workletUrl)
        workletNode = new AudioWorkletNode(ctx, 'vad-pcm-processor')
        workletNode.port.onmessage = (ev) => {
          const { rmsDb, pcm } = ev.data as { rmsDb: number; pcm: Float32Array }
          processAudioFrame(rmsDb, pcm)
        }
        source.connect(workletNode)
        workletNode.connect(silentGain)
        silentGain.connect(ctx.destination)
      } catch {
        // Fallback ScriptProcessor if AudioWorklet unavailable
        scriptNode = ctx.createScriptProcessor(2048, 2, 1)
        scriptNode.onaudioprocess = (ev) => {
          const chCount = ev.inputBuffer.numberOfChannels
          const len = ev.inputBuffer.length
          const copy = new Float32Array(len)
          const activeChannels: Float32Array[] = []
          for (let c = 0; c < chCount; c++) {
            const ch = ev.inputBuffer.getChannelData(c)
            let peak = 0
            for (let i = 0; i < len; i++) {
              const v = Math.abs(ch[i] || 0)
              if (v > peak) peak = v
            }
            if (peak > 1e-6) activeChannels.push(ch)
          }
          const mixCount = Math.max(1, activeChannels.length)
          let sumSq = 0
          for (let i = 0; i < len; i++) {
            let s = 0
            if (activeChannels.length > 0) {
              for (let c = 0; c < activeChannels.length; c++) {
                s += activeChannels[c][i] || 0
              }
              s /= mixCount
            }
            copy[i] = s
            sumSq += s * s
          }
          const rms = Math.sqrt(sumSq / Math.max(1, len))
          const rmsDb = 20 * Math.log10(Math.max(rms, 1e-5))
          processAudioFrame(rmsDb, copy)
        }
        source.connect(scriptNode)
        scriptNode.connect(silentGain)
        silentGain.connect(ctx.destination)
      }

      stream.getAudioTracks().forEach((track) => {
        track.onended = () => {
          if (isListeningRef.current) {
            useAppStore.getState().setStatusNotice({
              type: 'error',
              text: `${speaker === 'interviewer' ? 'System audio' : 'Microphone'} stream ended unexpectedly.`
            })
          }
        }
      })

      channelsRef.current.push({
        speaker,
        stream,
        ctx,
        cleanup: () => {
          if (liveSpeaking) {
            flushLiveChunks()
            window.copilotApi.endLiveSttTurn(speaker)
            liveSpeaking = false
          }
          if (isSpeaking && speechFrames.length > 0) {
            void flushVadSpeech()
          }
          workletNode?.disconnect()
          scriptNode?.disconnect()
          source.disconnect()
          silentGain.disconnect()
          if (workletUrl) URL.revokeObjectURL(workletUrl)
        }
      })

      // Connect Live STT after audio nodes attach so dB meters and pre-roll buffer capture immediately
      const currentState = useAppStore.getState()
      const activeStt = currentState.runtimeSttProvider ?? currentState.settings.stt.provider
      if (activeStt === 'deepgram' || activeStt === 'gemini-live-transcribe') {
        void window.copilotApi.startLiveSttStream(speaker)
      }
    },
    [handleUtteranceTranscript]
  )

  const stopChannel = useCallback(async (speaker: SpeakerRole) => {
    const remaining: ChannelPipeline[] = []
    const toStop: ChannelPipeline[] = []
    for (const ch of channelsRef.current) {
      if (ch.speaker === speaker) toStop.push(ch)
      else remaining.push(ch)
    }
    channelsRef.current = remaining

    for (const ch of toStop) {
      try {
        ch.cleanup()
        ch.stream.getTracks().forEach((t) => t.stop())
        await ch.ctx.close().catch(() => {})
      } catch {
        // ignore
      }
    }

    useAppStore.getState().setInterim(speaker, '')
    useAppStore.getState().setAudioLevels(
      speaker === 'interviewer'
        ? { interviewerDb: -60, interviewerSpeaking: false }
        : { userDb: -60, userSpeaking: false }
    )
    await window.copilotApi.stopLiveSttStream(speaker).catch(() => {})
  }, [])

  const startSystemChannel = useCallback(async (): Promise<string | null> => {
    if (channelsRef.current.some((c) => c.speaker === 'interviewer')) return null
    try {
      const sysStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true
      })
      if (!isListeningRef.current || !useAppStore.getState().settings.audio.captureSystemAudio) {
        sysStream.getTracks().forEach((t) => t.stop())
        return null
      }
      sysStream.getVideoTracks().forEach((t) => t.stop())
      const audioTracks = sysStream.getAudioTracks()
      if (audioTracks.length > 0) {
        await attachAudioChannel('interviewer', new MediaStream(audioTracks))
        return null
      }
      return 'System audio loopback returned no audio tracks.'
    } catch (err) {
      return `System audio capture failed: ${err instanceof Error ? err.message : String(err)}`
    }
  }, [attachAudioChannel])

  const startMicChannel = useCallback(
    async (micDeviceId: string): Promise<string | null> => {
      if (channelsRef.current.some((c) => c.speaker === 'user')) return null
      try {
        let micStream: MediaStream
        try {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio:
              micDeviceId && micDeviceId !== 'default'
                ? {
                    deviceId: { exact: micDeviceId },
                    echoCancellation: true,
                    noiseSuppression: true
                  }
                : {
                    echoCancellation: true,
                    noiseSuppression: true
                  }
          })
        } catch (exactErr) {
          if (micDeviceId && micDeviceId !== 'default') {
            micStream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true
              }
            })
          } else {
            throw exactErr
          }
        }
        if (!isListeningRef.current || !useAppStore.getState().settings.audio.captureMicrophone) {
          micStream.getTracks().forEach((t) => t.stop())
          return null
        }
        activeMicDeviceRef.current = micDeviceId || 'default'
        await attachAudioChannel('user', micStream)
        return null
      } catch (err) {
        return `Microphone capture failed: ${err instanceof Error ? err.message : String(err)}`
      }
    },
    [attachAudioChannel]
  )

  const startWebSpeechIfNeeded = useCallback((): string | null => {
    if (speechRecRef.current) return null
    const stt = useAppStore.getState().settings.stt
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRec) {
      return 'Web Speech API is unavailable in this Electron build. Choose Groq, Gemini, OpenAI, Deepgram, or Local Whisper.'
    }
    const rec = new SpeechRec()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = stt.language || 'en-US'
    rec.onresult = (event) => {
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i]
        const text = res[0]?.transcript ?? ''
        if (res.isFinal) {
          void handleUtteranceTranscript('user', text, 0)
        } else {
          interim += text
        }
      }
      useAppStore.getState().setInterim('user', interim)
    }
    rec.onerror = (ev) => {
      if (ev.error !== 'no-speech') {
        useAppStore.getState().setStatusNotice({
          type: 'error',
          text: `Web Speech error: ${ev.error}`
        })
      }
    }
    rec.onend = () => {
      const curState = useAppStore.getState()
      if (
        isListeningRef.current &&
        curState.settings.stt.provider === 'web-speech' &&
        curState.settings.audio.captureMicrophone
      ) {
        try {
          rec.start()
        } catch {
          // ignore
        }
      }
    }
    rec.start()
    speechRecRef.current = rec
    return null
  }, [handleUtteranceTranscript])

  const startListening = useCallback(async () => {
    if (isListeningRef.current || isStartingRef.current) return
    isStartingRef.current = true
    const state = useAppStore.getState()
    const { audio, stt, overlay } = state.settings

    if (!audio.captureSystemAudio && !audio.captureMicrophone && stt.provider !== 'web-speech') {
      isStartingRef.current = false
      state.setStatusNotice({
        type: 'error',
        text: 'Both System Audio and Microphone are disabled in Settings. Enable at least one input channel.'
      })
      return
    }

    isListeningRef.current = true
    state.setListening(true)
    state.setStatusNotice(null)

    if (overlay.autoPassiveOnListen) {
      void window.copilotApi.setInteractionMode('passive')
    }

    const errors: string[] = []

    try {
      if (audio.captureSystemAudio) {
        const err = await startSystemChannel()
        if (err) errors.push(err)
      }

      if (audio.captureMicrophone) {
        const err = await startMicChannel(audio.micDeviceId)
        if (err) errors.push(err)
      }

      if (stt.provider === 'web-speech' && audio.captureMicrophone) {
        const err = startWebSpeechIfNeeded()
        if (err) errors.push(err)
      } else if (stt.provider === 'web-speech' && !audio.captureMicrophone) {
        errors.push('Web Speech fallback only supports Microphone input. Select Mic/Both or choose another STT engine for System Audio.')
      }

      if (channelsRef.current.length === 0 && !speechRecRef.current) {
        await stopListening()
        useAppStore.getState().setStatusNotice({
          type: 'error',
          text: errors.join(' | ') || 'Could not start any audio input channel.'
        })
      } else if (errors.length > 0) {
        useAppStore.getState().setStatusNotice({
          type: 'error',
          text: errors.join(' | ')
        })
      }
    } catch (err) {
      await stopListening()
      useAppStore.getState().setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : String(err)
      })
    } finally {
      isStartingRef.current = false
    }
  }, [startMicChannel, startSystemChannel, startWebSpeechIfNeeded, stopListening])

  const toggleListening = useCallback(async () => {
    if (isListeningRef.current) {
      await stopListening()
    } else {
      await startListening()
    }
  }, [startListening, stopListening])

  // Live hot-switching when user toggles System Only / Mic Only / Both (or Mic device) while listening
  useEffect(() => {
    if (!isListening || isStartingRef.current) return

    channelSyncQueueRef.current = channelSyncQueueRef.current.then(async () => {
      if (!isListeningRef.current || isStartingRef.current) return
      const { audio, stt } = useAppStore.getState().settings
      const errors: string[] = []

      const hasSys = channelsRef.current.some((c) => c.speaker === 'interviewer')
      if (audio.captureSystemAudio && !hasSys) {
        const err = await startSystemChannel()
        if (err) errors.push(err)
      } else if (!audio.captureSystemAudio && hasSys) {
        await stopChannel('interviewer')
      }

      const hasMic = channelsRef.current.some((c) => c.speaker === 'user')
      const micDeviceChanged =
        hasMic && activeMicDeviceRef.current !== (audio.micDeviceId || 'default')
      if (audio.captureMicrophone && (!hasMic || micDeviceChanged)) {
        if (micDeviceChanged) await stopChannel('user')
        const err = await startMicChannel(audio.micDeviceId)
        if (err) errors.push(err)
      } else if (!audio.captureMicrophone && hasMic) {
        await stopChannel('user')
      }

      if (stt.provider === 'web-speech') {
        if (audio.captureMicrophone && !speechRecRef.current) {
          const err = startWebSpeechIfNeeded()
          if (err) errors.push(err)
        } else if (!audio.captureMicrophone && speechRecRef.current) {
          stopWebSpeech()
        }
      }

      if (errors.length > 0) {
        useAppStore.getState().setStatusNotice({
          type: 'error',
          text: errors.join(' | ')
        })
      }
    })
  }, [
    isListening,
    settings.audio.captureSystemAudio,
    settings.audio.captureMicrophone,
    settings.audio.micDeviceId,
    settings.stt.provider,
    startMicChannel,
    startSystemChannel,
    startWebSpeechIfNeeded,
    stopChannel,
    stopWebSpeech
  ])

  useEffect(() => {
    const liveKey = `${settings.stt.provider}|${settings.stt.geminiLiveModel}|${settings.stt.deepgramModel}|${settings.stt.language}`
    if (!isListening) {
      lastLiveKeyRef.current = liveKey
      return
    }
    if (lastLiveKeyRef.current === liveKey) return
    lastLiveKeyRef.current = liveKey

    const isLiveNow =
      settings.stt.provider === 'deepgram' ||
      settings.stt.provider === 'gemini-live-transcribe'

    if (isLiveNow) {
      for (const ch of channelsRef.current) {
        void window.copilotApi.startLiveSttStream(ch.speaker)
      }
    } else {
      void window.copilotApi.stopLiveSttStream().catch(() => {})
    }
  }, [
    isListening,
    settings.stt.provider,
    settings.stt.geminiLiveModel,
    settings.stt.deepgramModel,
    settings.stt.language
  ])

  useEffect(() => {
    return () => {
      void stopListening()
    }
  }, [stopListening])

  return { startListening, stopListening, toggleListening }
}
