import { useCallback, useEffect, useRef } from 'react'
import type { SpeakerRole, STTProviderId } from '../../../shared/types'
import { formatTranscriptContext, useAppStore } from '../store/useAppStore'
import { GROQ_DEFAULT_MODEL } from '../../../shared/constants'
import type { SpeechRecognitionInstance } from '../env'
import { SpeechQueue } from './speechQueue'
import { MicPauseDetector, normalizeMicrophoneSamples, openMicrophone } from './microphone'

const WORKLET_PROCESSOR_CODE = `
class VadPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sumSq = 0;
    this.samples = 0;
    this.pcmBuffer = new Float32Array(2048);
    this.startedAt = 0;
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
      if (this.samples === 1) this.startedAt = currentTime + i / sampleRate;
      this.pcmBuffer[this.samples - 1] = s;
      if (this.samples < this.pcmBuffer.length) continue;
      const rms = Math.sqrt(this.sumSq / this.samples);
      const rmsDb = 20 * Math.log10(Math.max(rms, 1e-5));
      const chunk = this.pcmBuffer;
      this.port.postMessage({ rmsDb, pcm: chunk, startedAt: this.startedAt }, [chunk.buffer]);
      this.sumSq = 0;
      this.samples = 0;
      this.pcmBuffer = new Float32Array(2048);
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
  // Both callers own their merged buffer. Normalize in place to avoid a second copy.
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.max(-0.95, Math.min(0.95, samples[i] * gain))
  }
  return samples
}

export function encodeWavFromFloatChunks(
  chunks: Float32Array[],
  inputSampleRate: number,
  speaker: SpeakerRole
): ArrayBuffer {
  const merged = mergeFloatChunks(chunks)
  const prepared = speaker === 'interviewer'
    ? normalizeLoopbackSamples(merged)
    : normalizeMicrophoneSamples(merged)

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
  reset: () => void
  cleanup: () => void
}

function isLiveProvider(provider: STTProviderId): boolean {
  return provider === 'deepgram' || provider === 'gemini-live-transcribe'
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
  const streams = useRef(new Map<SpeakerRole, string>())
  const queue = useRef(new SpeechQueue())
  const activeMicDeviceRef = useRef<string>('default')
  const micEchoCancellation = useRef(false)
  const channelSyncQueueRef = useRef<Promise<void>>(Promise.resolve())

  const stopWebSpeech = useCallback(() => {
    if (speechRecRef.current) {
      speechRecRef.current.onresult = null
      speechRecRef.current.onerror = null
      speechRecRef.current.onend = null
      try {
        speechRecRef.current.stop()
      } catch {
        // ignore
      }
      speechRecRef.current = null
    }
    useAppStore.getState().setInterim('user', '')
  }, [])

  const startLive = useCallback((speaker: SpeakerRole) => {
    const state = useAppStore.getState()
    if (!state.isListening || state.sessionTransitioning || state.settings.llm.offline ||
      !isLiveProvider(state.runtimeSttProvider ?? state.settings.stt.provider)) return
    const id = crypto.randomUUID()
    streams.current.set(speaker, id)
    void window.copilotApi.startLiveSttStream(speaker, id).catch((err) => {
      if (streams.current.get(speaker) !== id) return
      streams.current.delete(speaker)
      useAppStore.getState().setStatusNotice({
        type: 'error', text: `Live transcription failed: ${err instanceof Error ? err.message : String(err)}`
      })
    })
  }, [])

  const stopListening = useCallback(async () => {
    isListeningRef.current = false
    window.copilotApi.warmGroqConnection?.(false)
    streams.current.clear()
    queue.current.cancel()
    useAppStore.getState().setListening(false)
    useAppStore.getState().setInterim('interviewer', '')
    useAppStore.getState().setInterim('user', '')
    useAppStore.getState().setAudioLevels({
      interviewerDb: -60,
      userDb: -60,
      interviewerSpeaking: false,
      userSpeaking: false
    })

    const channels = channelsRef.current
    channelsRef.current = []
    stopWebSpeech()
    await Promise.all([
      window.copilotApi.stopLiveSttStream().catch(() => {}),
      ...channels.map((ch) => {
        ch.cleanup()
        ch.stream.getTracks().forEach((t) => t.stop())
        return ch.ctx.close().catch(() => {})
      })
    ])
  }, [stopWebSpeech])

  const handleUtteranceTranscript = useCallback(
    (
      speaker: SpeakerRole,
      rawText: string,
      latencyMs: number,
      providerTag?: string,
      speechEndedAt?: number
    ) => {
      const cleaned = rawText.trim()
      const store = useAppStore.getState()
      if (!store.isListening || store.sessionTransitioning) return
      if (!cleaned || HALLUCINATION_SET.has(cleaned.toLowerCase())) {
        store.setInterim(speaker, '')
        return
      }
      store.addTranscriptEntry({
        id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        speaker,
        text: cleaned,
        timestamp: Date.now(),
        ...(speechEndedAt !== undefined ? { speechEndedAt } : {}),
        isFinal: true,
        sttLatencyMs: latencyMs,
        provider: providerTag ?? (store.runtimeSttProvider || store.settings.stt.provider)
      })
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
      const micTrack = speaker === 'user' ? stream.getAudioTracks()[0] : undefined
      let silentTimer: ReturnType<typeof setTimeout> | undefined
      const micWarning = {
        type: 'info' as const,
        text: 'No microphone signal yet. Speak near the mic, check mute, or choose another input in Audio settings.'
      }
      const warnSilentMic = (): void => {
        const state = useAppStore.getState()
        if (state.isListening && !state.sessionTransitioning && state.settings.audio.captureMicrophone &&
            state.statusNotice?.type !== 'error') {
          state.setStatusNotice(micWarning)
        }
      }
      const clearMicWarning = (): void => {
        clearTimeout(silentTimer)
        silentTimer = undefined
        const state = useAppStore.getState()
        if (state.statusNotice === micWarning) state.setStatusNotice(null)
      }

      // VAD & Live Hybrid-VAD state per channel
      const preRoll: Float32Array[] = []
      const MAX_PREROLL_FRAMES = Math.ceil(sampleRate * 0.5 / 2048)
      let speechFrames: Float32Array[] = []
      let voicedSamples = 0
      let isSpeaking = false
      let speechStartAt = 0
      let lastVoiceAt = 0
      let quietSamples = 0
      const micPause = new MicPauseDetector()
      let preparing = false
      let answerPreviewId: string | undefined
      let attempts = 0
      let lastAttemptAt = 0
      const discardPreview = (): void => {
        if (answerPreviewId) void window.copilotApi.abortLlmStream(answerPreviewId).catch(() => {})
        answerPreviewId = undefined
        if (preparing) queue.current.discard(speaker)
        preparing = false
      }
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
          speaker === 'interviewer' ? normalizeLoopbackSamples(merged) : normalizeMicrophoneSamples(merged)
        const pcm16 = downsampleTo16kInt16(prepared, sampleRate)
        window.copilotApi.sendLiveSttPcm(speaker, pcm16.buffer as ArrayBuffer)
      }

      // A split at the maximum clip duration is not an observed speech ending.
      const flushVadSpeech = (speechEndedAt?: number): void => {
        if (speechFrames.length === 0) return
        micPause.reset()
        attempts = 0
        lastAttemptAt = 0
        if (speechEndedAt === undefined) discardPreview()
        const framesToSend = speechFrames
        // A 40 ms key click plus 450 ms of trailing silence is still a click.
        // Use voiced samples for the microphone, excluding pre-roll and the pause.
        const durationMs = speaker === 'user'
          ? Math.round(voicedSamples * 1000 / sampleRate)
          : Math.max(180, Date.now() - speechStartAt)
        speechFrames = []
        voicedSamples = 0
        isSpeaking = false

        const st = useAppStore.getState()
        const activeProvider: STTProviderId =
          st.runtimeSttProvider ?? st.settings.stt.provider
        if (
          activeProvider === 'deepgram' ||
          activeProvider === 'gemini-live-transcribe' ||
          activeProvider === 'web-speech'
        ) {
          discardPreview()
          st.setInterim(speaker, '')
          return
        }
        const minSpeechMs = Math.max(100, st.settings.audio.minSpeechDurationMs ?? 200)
        if (durationMs < minSpeechMs) {
          discardPreview()
          st.setInterim(speaker, '')
          return
        }

        st.setInterim(speaker, 'Transcribing speech...')
        try {
          const wavBuffer = encodeWavFromFloatChunks(framesToSend, sampleRate, speaker)
          queue.current.submit({
            audioBuffer: wavBuffer,
            mimeType: 'audio/wav',
            speaker,
            durationMs,
            providerOverride: activeProvider
          }, (result) => {
            const state = useAppStore.getState()
            const audio = state.settings.audio
            if (!state.isListening || state.sessionTransitioning ||
                !(speaker === 'interviewer' ? audio.captureSystemAudio : audio.captureMicrophone)) return
            if (result.fallbackNotice) {
              state.setStatusNotice({ type: 'info', text: result.fallbackNotice })
            }
            if (result.error) {
              state.setInterim(speaker, '')
              state.setStatusNotice({ type: 'error', text: result.error })
              return
            }
            state.setActiveSttTarget(result.provider, result.model ?? null)
            const label = result.model ? `${result.provider}/${result.model}` : result.provider
            handleUtteranceTranscript(speaker, result.text, result.latencyMs, label, speechEndedAt)
          })
          preparing = false
          answerPreviewId = undefined
        } catch (err) {
          discardPreview()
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
        if (!isListeningRef.current || !Number.isFinite(rmsDb) || !pcm.length) return

        const st = useAppStore.getState()
        if (st.sessionTransitioning) return
        const currentSettings = st.settings
        const effectiveSttProvider = st.runtimeSttProvider ?? currentSettings.stt.provider
        if (currentSettings.llm.offline && effectiveSttProvider !== 'local-whisper') return
        if (!(speaker === 'interviewer' ? currentSettings.audio.captureSystemAudio : currentSettings.audio.captureMicrophone)) return
        if (micTrack && rmsDb > -90 && (silentTimer !== undefined || st.statusNotice === micWarning)) {
          clearMicWarning()
        }
        // Digital WASAPI system loopback has no room noise floor, so cap sensitivity at <= -56 dB
        // to capture soft speakers immediately without clipping.
        const threshold =
          speaker === 'interviewer'
            ? Math.min(currentSettings.audio.vadThresholdDb, -56)
            : currentSettings.audio.vadThresholdDb
        const silenceLimit = currentSettings.audio.silenceDurationMs
        const maxDuration = Math.max(1500, currentSettings.audio.maxChunkDurationMs || 4500)
        const now = Date.now()
        const micQuestion = speaker === 'user' && !currentSettings.audio.captureSystemAudio &&
          effectiveSttProvider === 'groq-whisper' && currentSettings.audio.autoTriggerAnswer &&
          currentSettings.audio.earlyTranscription !== false && st.activeTab !== 'mock'
        const aboveThreshold = micQuestion && isSpeaking
          ? micPause.isVoiced(rmsDb, threshold, pcm.length, sampleRate)
          : rmsDb >= threshold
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
          discardPreview()
          quietSamples = 0
          voicedSamples += pcm.length
          lastVoiceAt = now
          if (!isSpeaking) {
            isSpeaking = true
            speechStartAt = now
            lastSpeechElapsedLabel = 0
            speechFrames = [...preRoll, pcm]
            preRoll.length = 0
            if (effectiveSttProvider === 'groq-whisper' && !currentSettings.llm.offline &&
                currentSettings.audio.earlyTranscription !== false) {
              window.copilotApi.warmGroqConnection?.()
            }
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
              flushVadSpeech()
            }
          }
        } else if (isSpeaking) {
          speechFrames.push(pcm)
          quietSamples += pcm.length
          const quietMs = now - lastVoiceAt
          const { audio } = currentSettings
          // Count samples rather than wall-clock callback jitter. Two clean
          // frames suffice. Near the noise floor retain an extra audio frame.
          const clearPause = quietSamples >= sampleRate * (rmsDb < threshold - 3 ? 0.08 : 0.12)
          const canPrepare = effectiveSttProvider === 'groq-whisper' &&
            currentSettings.stt.provider === 'groq-whisper' && !currentSettings.llm.offline &&
            audio.earlyTranscription !== false && audio.autoTriggerAnswer &&
            st.activeTab !== 'mock' && !st.answerHeld && !st.isStreaming &&
            speaker === (audio.captureSystemAudio ? 'interviewer' : 'user')
          if (preparing && !canPrepare) discardPreview()
          if (quietMs >= silenceLimit) {
            flushVadSpeech(lastVoiceAt)
          } else if (canPrepare && !preparing && clearPause && silenceLimit >= 250 &&
                     attempts < 2 && (attempts === 0 || now - lastAttemptAt >= 310) &&
                     voicedSamples * 1000 >= sampleRate * Math.max(450, audio.minSpeechDurationMs ?? 200)) {
            // Overlap the upload with silence detection. Keep collecting every
            // frame so speech resuming before the pause never splits a question.
            lastAttemptAt = now
            attempts++
            try {
              preparing = queue.current.prepare({
                audioBuffer: encodeWavFromFloatChunks(speechFrames, sampleRate, speaker),
                mimeType: 'audio/wav', speaker, providerOverride: 'groq-whisper',
                durationMs: Math.round(voicedSamples * 1000 / sampleRate)
              }, (text, id) => {
                const current = useAppStore.getState()
                const { llm, audio } = current.settings
                const remaining = audio.silenceDurationMs - (Date.now() - lastVoiceAt)
                // Only a clear, complete question near the end of the pause.
                // The full transcript and settings are checked again at commit.
                if (!preparing || remaining < 15 || remaining > 210 ||
                    !current.isListening || current.sessionTransitioning || current.answerHeld ||
                    current.isStreaming || current.activeTab !== 'live' || current.mode === 'mock' ||
                    current.screenshotQueue.length || current.pendingAutoQuestion ||
                    !audio.autoTriggerAnswer || audio.earlyTranscription === false ||
                    current.settings.stt.provider !== 'groq-whisper' || llm.offline ||
                    llm.provider !== 'groq' || llm.models.groq !== GROQ_DEFAULT_MODEL ||
                    !text.endsWith('?') || text.split(/\s+/).length < 4 || text.length > 1200 ||
                    !window.copilotApi.prepareSpokenAnswer) return
                answerPreviewId = id
                void window.copilotApi.prepareSpokenAnswer({
                  requestId: id, speechEndedAt: lastVoiceAt, mode: current.mode, question: text,
                  transcriptContext: formatTranscriptContext([...current.transcript, { text, speaker }])
                }).catch(() => {})
              })
            } catch {
              // Fall through to the ordinary full-clip submission on pause.
              preparing = false
            }
          }
        } else {
          preRoll.push(pcm)
          if (preRoll.length > MAX_PREROLL_FRAMES) {
            preRoll.shift()
          }
        }
      }

      let workletNode: AudioWorkletNode | null = null
      let discardBefore = 0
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
          if (ev.data.startedAt < discardBefore) return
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

      const cleanup = (): void => {
        discardPreview()
        if (micTrack) {
          clearMicWarning()
          micTrack.onmute = null
        }
        if (workletNode) workletNode.port.onmessage = null
        if (scriptNode) scriptNode.onaudioprocess = null
        stream.getAudioTracks().forEach((track) => { track.onended = null })
        workletNode?.disconnect()
        scriptNode?.disconnect()
        source.disconnect()
        silentGain.disconnect()
        if (workletUrl) URL.revokeObjectURL(workletUrl)
      }
      const audio = useAppStore.getState().settings.audio
      if (!isListeningRef.current || channelsRef.current.some((ch) => ch.speaker === speaker) ||
          !(speaker === 'user' ? audio.captureMicrophone : audio.captureSystemAudio)) {
        cleanup()
        stream.getTracks().forEach((t) => t.stop())
        await ctx.close().catch(() => {})
        return
      }

      if (micTrack) {
        silentTimer = setTimeout(warnSilentMic, 7000)
        micTrack.onmute = warnSilentMic
      }
      stream.getAudioTracks().forEach((track) => {
        track.onended = () => {
          if (isListeningRef.current) {
            if (micTrack) {
              clearMicWarning()
              useAppStore.getState().setAudioLevels({ userDb: -60, userSpeaking: false })
            }
            useAppStore.getState().setStatusNotice({
              type: 'error',
              text: micTrack
                ? 'Microphone disconnected. Choose a working input in Audio settings or restart listening.'
                : 'System audio stream ended unexpectedly.'
            })
          }
        }
      })

      channelsRef.current.push({
        speaker,
        stream,
        ctx,
        cleanup,
        reset: () => {
          discardPreview()
          micPause.reset()
          attempts = 0
          lastAttemptAt = 0
          discardBefore = ctx.currentTime
          speechFrames = []
          voicedSamples = 0
          preRoll.length = 0
          isSpeaking = false
          liveAccum = []
          liveSamples = 0
          liveSpeaking = false
        }
      })

      // Connect Live STT after audio nodes attach so dB meters and pre-roll buffer capture immediately
      startLive(speaker)
    },
    [handleUtteranceTranscript, startLive]
  )

  const stopChannel = useCallback(async (speaker: SpeakerRole) => {
    streams.current.delete(speaker)
    queue.current.cancel(speaker)
    const stopped = window.copilotApi.stopLiveSttStream(speaker).catch(() => {})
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
    await stopped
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
      let micStream: MediaStream | undefined
      try {
        const { captureSystemAudio } = useAppStore.getState().settings.audio
        const opened = await openMicrophone(micDeviceId, captureSystemAudio)
        micStream = opened.stream
        if (!isListeningRef.current || !useAppStore.getState().settings.audio.captureMicrophone) {
          micStream.getTracks().forEach((t) => t.stop())
          return null
        }
        activeMicDeviceRef.current = micDeviceId || 'default'
        micEchoCancellation.current = captureSystemAudio
        await attachAudioChannel('user', micStream)
        if (opened.usedDefault && isListeningRef.current) {
          useAppStore.getState().setStatusNotice({
            type: 'info', text: 'Selected microphone unavailable. Listening on the system default microphone.'
          })
        }
        return null
      } catch (err) {
        micStream?.getTracks().forEach((t) => t.stop())
        return `Microphone capture failed: ${err instanceof Error ? err.message : String(err)}`
      }
    },
    [attachAudioChannel]
  )

  const startWebSpeechIfNeeded = useCallback((): string | null => {
    if (speechRecRef.current) return null
    const state = useAppStore.getState()
    const { stt, audio, llm } = state.settings
    if (!state.isListening || state.sessionTransitioning || llm.offline ||
        stt.provider !== 'web-speech' || !audio.captureMicrophone) return null
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRec) {
      return 'Web Speech API is unavailable in this Electron build. Choose Groq, Gemini, OpenAI, Deepgram, or Local Whisper.'
    }
    const rec = new SpeechRec()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = stt.language || 'en-US'
    rec.onresult = (event) => {
      if (speechRecRef.current !== rec) return
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i]
        const text = res[0]?.transcript ?? ''
        if (res.isFinal) {
          handleUtteranceTranscript('user', text, 0)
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
        speechRecRef.current === rec &&
        !curState.sessionTransitioning && !curState.settings.llm.offline &&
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
    if (stt.provider === 'groq-whisper' && !state.settings.llm.offline &&
        audio.earlyTranscription !== false) window.copilotApi.warmGroqConnection?.()

    if (overlay.autoPassiveOnListen) {
      void window.copilotApi.setInteractionMode('passive')
    }

    const errors: string[] = []

    try {
      const startErrors = await Promise.all([
        audio.captureSystemAudio ? startSystemChannel() : null,
        audio.captureMicrophone ? startMicChannel(audio.micDeviceId) : null
      ])
      if (!isListeningRef.current) return
      for (const err of startErrors) if (err) errors.push(err)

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
        hasMic && (activeMicDeviceRef.current !== (audio.micDeviceId || 'default') ||
          micEchoCancellation.current !== audio.captureSystemAudio)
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

  // Subscribe synchronously. A React effect after paint is too late to prevent
  // in-flight callbacks from appending old speech to a new session.
  useEffect(() => useAppStore.subscribe((state, prev) => {
    if (!state.isListening || !prev.isListening) return
    const sttChanged = state.settings.stt !== prev.settings.stt &&
      JSON.stringify(state.settings.stt) !== JSON.stringify(prev.settings.stt)
    if (
      state.sessionEpoch === prev.sessionEpoch &&
      state.sessionTransitioning === prev.sessionTransitioning &&
      state.runtimeSttProvider === prev.runtimeSttProvider &&
      !sttChanged
    ) return

    streams.current.clear()
    queue.current.cancel()
    for (const ch of channelsRef.current) ch.reset()
    stopWebSpeech()
    state.setInterim('interviewer', '')
    void window.copilotApi.stopLiveSttStream().catch(() => {})
    if (state.sessionTransitioning) return
    for (const ch of channelsRef.current) startLive(ch.speaker)
    const err = startWebSpeechIfNeeded()
    if (err) state.setStatusNotice({ type: 'error', text: err })
  }), [startLive, startWebSpeechIfNeeded, stopWebSpeech])

  useEffect(() => {
    return window.copilotApi.onLiveSttEvent((ev) => {
      const store = useAppStore.getState()
      if (!store.isListening || store.sessionTransitioning || store.settings.llm.offline ||
          !ev.streamId || streams.current.get(ev.speaker) !== ev.streamId) return
      if (ev.speaker === 'interviewer'
        ? !store.settings.audio.captureSystemAudio
        : !store.settings.audio.captureMicrophone) return
      if (ev.fallbackToBatchProvider) {
        store.setInterim('interviewer', '')
        store.setInterim('user', '')
        store.setRuntimeSttProvider(ev.fallbackToBatchProvider)
        store.setActiveSttTarget(ev.fallbackToBatchProvider, null)
        if (ev.fallbackNotice) {
          store.setStatusNotice({ type: 'info', text: ev.fallbackNotice })
        }
        return
      }
      if (ev.fallbackNotice) {
        store.setStatusNotice({ type: 'info', text: ev.fallbackNotice })
      }
      if (ev.error) {
        store.setInterim(ev.speaker, '')
        store.setStatusNotice({ type: 'error', text: ev.error })
        return
      }
      store.setActiveSttTarget(ev.provider, ev.model ?? null)
      if (!ev.isFinal) {
        store.setInterim(ev.speaker, ev.text)
        return
      }
      store.addTranscriptEntry({
        id: `live_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        speaker: ev.speaker,
        speakerLabel: ev.speakerLabel,
        text: ev.text,
        timestamp: Date.now(),
        isFinal: true,
        sttLatencyMs: ev.latencyMs,
        provider: ev.model ? `${ev.provider}/${ev.model}` : ev.provider
      })
    })
  }, [])

  useEffect(() => {
    return () => {
      void stopListening()
    }
  }, [stopListening])

  return { startListening, stopListening, toggleListening }
}
