import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from '@google/genai'
import type { LiveTranscriptEvent, SpeakerRole } from '../../../shared/types'
import { logMainDiagnostic } from '../diagnostics'

const MAX_PENDING_CHUNKS = 64
const CONNECT_TIMEOUT_MS = 5000
const IDLE_SLEEP_MS = 35_000
const RESPONSE_WATCHDOG_MS = 4500
const FRAGMENT_FLUSH_MS = 300

interface GeminiLiveChannel {
  session: Session | null
  speaker: SpeakerRole
  modelId: string
  isTranscribeModel: boolean
  lastSendAt: number
  closing: boolean
  sentAudioThisSession: boolean
  receivedMessage: boolean
  goAwayReceived: boolean
  pendingChunks: Uint8Array[]
  pendingEndTurn: boolean
  lastInterimText: string
  finalizedThisTurn: boolean
  fragmentBuffer: string
  fragmentTimer: NodeJS.Timeout | null
  idleTimer: NodeJS.Timeout | null
  responseWatchdogTimer: NodeJS.Timeout | null
  endTurnFlushTimer: NodeJS.Timeout | null
  onIdleSleep?: () => void
  onWatchdogTimeout?: (reason: string) => void
  onFlushTurn?: () => void
}

function toBcp47Hint(lang?: string): string[] {
  const clean = (lang || '').trim()
  if (!clean || clean.toLowerCase() === 'auto') return []
  if (clean.includes('-')) return [clean]
  if (clean.toLowerCase() === 'en') return ['en-US']
  return [clean]
}

export class GeminiLiveTranscribeManager {
  private channels = new Map<SpeakerRole, GeminiLiveChannel>()

  private clearChannelTimers(ch: GeminiLiveChannel): void {
    if (ch.fragmentTimer) {
      clearTimeout(ch.fragmentTimer)
      ch.fragmentTimer = null
    }
    if (ch.idleTimer) {
      clearTimeout(ch.idleTimer)
      ch.idleTimer = null
    }
    if (ch.responseWatchdogTimer) {
      clearTimeout(ch.responseWatchdogTimer)
      ch.responseWatchdogTimer = null
    }
    if (ch.endTurnFlushTimer) {
      clearTimeout(ch.endTurnFlushTimer)
      ch.endTurnFlushTimer = null
    }
  }

  private clearResponseWatchdog(ch: GeminiLiveChannel): void {
    if (ch.responseWatchdogTimer) {
      clearTimeout(ch.responseWatchdogTimer)
      ch.responseWatchdogTimer = null
    }
  }

  private armResponseWatchdog(ch: GeminiLiveChannel): void {
    if (ch.closing || ch.responseWatchdogTimer) return
    ch.responseWatchdogTimer = setTimeout(() => {
      ch.responseWatchdogTimer = null
      if (!ch.closing) {
        ch.onWatchdogTimeout?.(`Gemini Live (${ch.modelId}) stalled waiting for transcript (>4.5s)`)
      }
    }, RESPONSE_WATCHDOG_MS)
  }

  private resetIdleTimer(ch: GeminiLiveChannel): void {
    if (ch.idleTimer) {
      clearTimeout(ch.idleTimer)
      ch.idleTimer = null
    }
    if (ch.closing) return
    ch.idleTimer = setTimeout(() => {
      if (ch.closing) return
      ch.closing = true
      this.clearChannelTimers(ch)
      if (this.channels.get(ch.speaker) === ch) {
        this.channels.delete(ch.speaker)
      }
      try {
        if (ch.session) {
          ch.session.sendRealtimeInput({ audioStreamEnd: true })
          ch.session.close()
        }
      } catch {
        // ignore
      }
      ch.onIdleSleep?.()
    }, IDLE_SLEEP_MS)
  }

  hasActiveChannel(speaker: SpeakerRole): boolean {
    const ch = this.channels.get(speaker)
    return Boolean(ch && !ch.closing)
  }

  async startChannel(options: {
    speaker: SpeakerRole
    apiKey: string
    model: string
    language: string
    onEvent: (event: LiveTranscriptEvent) => void
    onFailure?: (reason: string, hadTranscript: boolean) => void
    onReconnectNeeded?: (code: number) => void
    onIdleSleep?: () => void
    onSuccess?: () => void
  }): Promise<boolean> {
    this.stopChannel(options.speaker)

    const reportFailure = (reason: string, hadTranscript = false): void => {
      logMainDiagnostic(`[GeminiLive:${options.speaker}] failure: ${reason}`)
      if (options.onFailure) {
        options.onFailure(reason, hadTranscript)
        return
      }
      options.onEvent({
        speaker: options.speaker,
        text: '',
        isFinal: true,
        latencyMs: 0,
        provider: 'gemini-live-transcribe',
        model: options.model,
        error: reason
      })
    }

    if (!options.apiKey) {
      reportFailure('Google Gemini API key is missing. Add it in Settings.', false)
      return false
    }

    const ai = new GoogleGenAI({
      apiKey: options.apiKey,
      httpOptions: { apiVersion: 'v1beta' }
    })

    const modelId = options.model || 'gemini-3.5-transcribe-live'
    const isTranscribeModel =
      modelId.startsWith('gemini-transcribe-live') || modelId.startsWith('gemini-3.5-transcribe')
    const isTranslateModel = modelId.includes('live-translate')
    const languageCodes = toBcp47Hint(options.language)
    const targetLanguageCode = languageCodes[0]?.split('-')[0] || 'en'

    const liveConfig = isTranscribeModel
      ? {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: languageCodes.length > 0 ? { languageCodes } : {}
        }
      : isTranslateModel
        ? {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            translationConfig: {
              targetLanguageCode,
              echoTargetLanguage: false
            }
          }
        : {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            systemInstruction:
              'You are a passive speech-to-text listener. Remain silent and do not speak.'
          }

    const channelState: GeminiLiveChannel = {
      session: null,
      speaker: options.speaker,
      modelId,
      isTranscribeModel,
      lastSendAt: Date.now(),
      closing: false,
      sentAudioThisSession: false,
      receivedMessage: false,
      goAwayReceived: false,
      pendingChunks: [],
      pendingEndTurn: false,
      lastInterimText: '',
      finalizedThisTurn: false,
      fragmentBuffer: '',
      fragmentTimer: null,
      idleTimer: null,
      responseWatchdogTimer: null,
      endTurnFlushTimer: null,
      onIdleSleep: options.onIdleSleep
    }
    this.channels.set(options.speaker, channelState)

    const emitFinalText = (text: string): void => {
      const cleaned = text.trim()
      if (!cleaned) return
      options.onEvent({
        speaker: options.speaker,
        text: cleaned,
        isFinal: true,
        latencyMs: Math.max(0, Date.now() - channelState.lastSendAt),
        provider: 'gemini-live-transcribe',
        model: modelId
      })
    }

    const flushFragmentsOrInterim = (): void => {
      if (channelState.fragmentTimer) {
        clearTimeout(channelState.fragmentTimer)
        channelState.fragmentTimer = null
      }
      if (channelState.endTurnFlushTimer) {
        clearTimeout(channelState.endTurnFlushTimer)
        channelState.endTurnFlushTimer = null
      }
      if (channelState.fragmentBuffer.trim()) {
        const text = channelState.fragmentBuffer.trim()
        channelState.fragmentBuffer = ''
        emitFinalText(text)
      }
      if (!channelState.finalizedThisTurn && channelState.lastInterimText.trim()) {
        const text = channelState.lastInterimText.trim()
        channelState.lastInterimText = ''
        channelState.finalizedThisTurn = true
        emitFinalText(text)
      }
    }

    let settled = false
    const failOnce = (reason: string): void => {
      if (settled || channelState.closing) return
      settled = true
      this.clearChannelTimers(channelState)
      flushFragmentsOrInterim()
      if (this.channels.get(options.speaker) === channelState) {
        this.channels.delete(options.speaker)
      }
      try {
        channelState.session?.close()
      } catch {
        // ignore
      }
      reportFailure(reason, channelState.receivedMessage)
    }

    channelState.onWatchdogTimeout = (reason) => failOnce(reason)
    channelState.onFlushTurn = () => flushFragmentsOrInterim()

    try {
      const connectPromise = ai.live.connect({
        model: modelId,
        config: liveConfig,
        callbacks: {
          onopen: () => {
            channelState.lastSendAt = Date.now()
            this.resetIdleTimer(channelState)
          },
          onmessage: (message: LiveServerMessage) => {
            if (message.goAway) {
              channelState.goAwayReceived = true
              logMainDiagnostic(
                `[GeminiLive:${options.speaker}] GoAway received (${modelId}, timeLeft=${message.goAway.timeLeft ?? '?'})`
              )
            }

            const content = message.serverContent
            if (!content) return

            if (content.interimInputTranscription?.text) {
              const interim = content.interimInputTranscription.text.trim()
              if (interim) {
                channelState.receivedMessage = true
                channelState.lastInterimText = interim
                channelState.finalizedThisTurn = false
                this.clearResponseWatchdog(channelState)
                this.resetIdleTimer(channelState)
                options.onSuccess?.()
                options.onEvent({
                  speaker: options.speaker,
                  text: interim,
                  isFinal: false,
                  latencyMs: Math.max(0, Date.now() - channelState.lastSendAt),
                  provider: 'gemini-live-transcribe',
                  model: modelId
                })
              }
            }

            if (content.inputTranscription?.text) {
              const text = content.inputTranscription.text.trim()
              if (text) {
                channelState.receivedMessage = true
                this.clearResponseWatchdog(channelState)
                this.resetIdleTimer(channelState)
                options.onSuccess?.()

                if (channelState.isTranscribeModel) {
                  channelState.finalizedThisTurn = true
                  channelState.lastInterimText = ''
                  if (channelState.endTurnFlushTimer) {
                    clearTimeout(channelState.endTurnFlushTimer)
                    channelState.endTurnFlushTimer = null
                  }
                  emitFinalText(text)
                } else {
                  // Conversational Live Agent models may stream inputTranscription in partial chunks
                  channelState.fragmentBuffer = channelState.fragmentBuffer
                    ? `${channelState.fragmentBuffer} ${text}`
                    : text
                  channelState.finalizedThisTurn = true
                  channelState.lastInterimText = ''
                  if (channelState.fragmentTimer) clearTimeout(channelState.fragmentTimer)
                  channelState.fragmentTimer = setTimeout(() => {
                    flushFragmentsOrInterim()
                  }, FRAGMENT_FLUSH_MS)
                }
              }
            }

            if (content.turnComplete || content.generationComplete) {
              this.clearResponseWatchdog(channelState)
              flushFragmentsOrInterim()
            }
          },
          onerror: (err) => {
            failOnce(`Gemini Live (${modelId}): ${err.message || 'Connection failed'}`)
          },
          onclose: (ev) => {
            this.clearChannelTimers(channelState)
            const active = this.channels.get(options.speaker)
            if (active === channelState) {
              this.channels.delete(options.speaker)
            }
            if (channelState.closing || settled) return

            flushFragmentsOrInterim()
            const code = (ev as { code?: number })?.code ?? 1006
            const reason = (ev as { reason?: string })?.reason?.trim()

            // Silent session before any speech was sent: treat server idle close as sleep without poisoning cooldown
            if (
              !channelState.sentAudioThisSession &&
              !channelState.receivedMessage &&
              (code === 1000 || code === 1001 || code === 1008 || /inactivity|aborted/i.test(reason ?? '')) &&
              options.onIdleSleep
            ) {
              settled = true
              logMainDiagnostic(
                `[GeminiLive:${options.speaker}] idle session sleeping (${modelId}, code=${code})`
              )
              options.onIdleSleep()
              return
            }

            // Working session closed normally / idle timeout / GoAway: reconnect same model seamlessly
            if (
              channelState.receivedMessage &&
              (code === 1000 || code === 1001 || code === 1008 || channelState.goAwayReceived) &&
              options.onReconnectNeeded
            ) {
              settled = true
              logMainDiagnostic(
                `[GeminiLive:${options.speaker}] session closed cleanly (code=${code}, goAway=${channelState.goAwayReceived}), ready to reconnect ${modelId}`
              )
              options.onReconnectNeeded(code)
              return
            }

            failOnce(
              reason
                ? `Gemini Live (${modelId}) closed (${code}): ${reason}`
                : `Gemini Live (${modelId}) closed unexpectedly (code ${code})`
            )
          }
        }
      })

      let timeoutId: NodeJS.Timeout | null = null
      const session = await Promise.race([
        connectPromise,
        new Promise<never>((_resolve, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error(`Gemini Live (${modelId}) connect timed out`)),
            CONNECT_TIMEOUT_MS
          )
        })
      ]).finally(() => {
        if (timeoutId) clearTimeout(timeoutId)
      })

      if (channelState.closing || this.channels.get(options.speaker) !== channelState) {
        session.close()
        return false
      }

      channelState.session = session
      this.resetIdleTimer(channelState)

      // Flush any audio buffered while handshake was completing
      if (channelState.pendingChunks.length > 0) {
        const queued = channelState.pendingChunks
        channelState.pendingChunks = []
        channelState.sentAudioThisSession = true
        for (const chunk of queued) {
          session.sendRealtimeInput({
            audio: {
              data: Buffer.from(chunk).toString('base64'),
              mimeType: 'audio/pcm;rate=16000'
            }
          })
        }
        this.armResponseWatchdog(channelState)
      }

      if (channelState.pendingEndTurn) {
        channelState.pendingEndTurn = false
        channelState.sentAudioThisSession = true
        session.sendRealtimeInput({ audioStreamEnd: true })
        this.armResponseWatchdog(channelState)
      }

      return true
    } catch (err) {
      failOnce(
        `Gemini Live (${modelId}) failed: ${err instanceof Error ? err.message : String(err)}`
      )
      return false
    }
  }

  sendPcmChunk(speaker: SpeakerRole, pcmInt16Bytes: Uint8Array): void {
    const ch = this.channels.get(speaker)
    if (!ch || ch.closing) return
    ch.lastSendAt = Date.now()
    this.resetIdleTimer(ch)

    if (!ch.session) {
      ch.pendingChunks.push(Uint8Array.from(pcmInt16Bytes))
      if (ch.pendingChunks.length > MAX_PENDING_CHUNKS) {
        ch.pendingChunks.shift()
      }
      return
    }

    const base64Audio = Buffer.from(pcmInt16Bytes).toString('base64')
    try {
      ch.sentAudioThisSession = true
      ch.session.sendRealtimeInput({
        audio: {
          data: base64Audio,
          mimeType: 'audio/pcm;rate=16000'
        }
      })
      this.armResponseWatchdog(ch)
    } catch {
      // Ignore send on closing socket
    }
  }

  endTurn(speaker: SpeakerRole): void {
    const ch = this.channels.get(speaker)
    if (!ch || ch.closing) return
    if (!ch.session) {
      ch.pendingEndTurn = true
      return
    }
    try {
      ch.sentAudioThisSession = true
      ch.session.sendRealtimeInput({ audioStreamEnd: true })
      this.armResponseWatchdog(ch)
      // Fallback flush if server sends interim hypothesis without quick final event after endTurn
      if (ch.endTurnFlushTimer) clearTimeout(ch.endTurnFlushTimer)
      ch.endTurnFlushTimer = setTimeout(() => {
        ch.endTurnFlushTimer = null
        if (!ch.closing) {
          ch.onFlushTurn?.()
        }
      }, 450)
    } catch {
      // Ignore send on closing socket
    }
  }

  stopChannel(speaker: SpeakerRole): void {
    const ch = this.channels.get(speaker)
    if (!ch) return
    ch.closing = true
    this.clearChannelTimers(ch)
    ch.pendingChunks = []
    try {
      if (ch.session) {
        ch.session.sendRealtimeInput({ audioStreamEnd: true })
        ch.session.close()
      }
    } catch {
      // ignore
    }
    this.channels.delete(speaker)
  }

  stopAll(): void {
    this.stopChannel('interviewer')
    this.stopChannel('user')
  }
}
