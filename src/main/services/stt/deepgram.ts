import WebSocket from 'ws'
import type { DeepgramStreamEvent, SpeakerRole } from '../../../shared/types'
import { logMainDiagnostic } from '../diagnostics'

const MAX_PENDING_CHUNKS = 24

interface DeepgramChannelSession {
  ws: WebSocket
  speaker: SpeakerRole
  lastSendAt: number
  closing: boolean
  receivedResult: boolean
  pendingChunks: Uint8Array[]
}

export class DeepgramStreamManager {
  private sessions = new Map<SpeakerRole, DeepgramChannelSession>()

  hasActiveChannel(speaker: SpeakerRole): boolean {
    const s = this.sessions.get(speaker)
    return Boolean(s && !s.closing)
  }

  startChannel(options: {
    speaker: SpeakerRole
    apiKey: string
    model: string
    language: string
    diarize?: boolean
    onEvent: (event: DeepgramStreamEvent) => void
    onFailure?: (reason: string, hadTranscript: boolean) => void
    onReconnectNeeded?: (code: number) => void
    onSuccess?: () => void
  }): void {
    this.stopChannel(options.speaker)

    const reportFailure = (reason: string, hadTranscript = false): void => {
      logMainDiagnostic(`[Deepgram:${options.speaker}] failure: ${reason}`)
      if (options.onFailure) {
        options.onFailure(reason, hadTranscript)
        return
      }
      options.onEvent({
        speaker: options.speaker,
        text: '',
        isFinal: true,
        latencyMs: 0,
        provider: 'deepgram',
        model: options.model,
        error: reason
      })
    }

    if (!options.apiKey) {
      reportFailure('Deepgram API key is missing. Add it in Settings.', false)
      return
    }

    const modelId = options.model || 'nova-3'
    const cleanLang = (options.language || '').trim()
    const diarizeEnabled = Boolean(options.diarize && options.speaker === 'interviewer')
    const params = new URLSearchParams({
      model: modelId,
      ...(cleanLang && cleanLang.toLowerCase() !== 'auto'
        ? { language: cleanLang }
        : { detect_language: 'true' }),
      punctuate: 'true',
      interim_results: 'true',
      smart_format: 'true',
      ...(diarizeEnabled ? { diarize: 'true' } : {}),
      endpointing: '400',
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1'
    })

    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`
    const ws = new WebSocket(url, {
      headers: {
        Authorization: `Token ${options.apiKey}`
      }
    })

    const session: DeepgramChannelSession = {
      ws,
      speaker: options.speaker,
      lastSendAt: Date.now(),
      closing: false,
      receivedResult: false,
      pendingChunks: []
    }
    this.sessions.set(options.speaker, session)

    let failedOnce = false
    const failOnce = (reason: string): void => {
      if (failedOnce || session.closing) return
      failedOnce = true
      if (this.sessions.get(options.speaker) === session) {
        this.sessions.delete(options.speaker)
      }
      reportFailure(reason, session.receivedResult)
    }

    ws.on('open', () => {
      session.lastSendAt = Date.now()
      if (session.pendingChunks.length > 0 && ws.readyState === WebSocket.OPEN) {
        const queued = session.pendingChunks
        session.pendingChunks = []
        for (const chunk of queued) {
          ws.send(Buffer.from(chunk))
        }
      }
    })

    ws.on('unexpected-response', (_req, res) => {
      failOnce(`Deepgram (${modelId}) handshake failed (HTTP ${res.statusCode ?? '?'})`)
    })

    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type?: string
          is_final?: boolean
          channel?: {
            alternatives?: Array<{
              transcript?: string
              words?: Array<{ speaker?: number }>
            }>
          }
        }
        if (msg.type !== 'Results') return
        const alt = msg.channel?.alternatives?.[0]
        const transcript = alt?.transcript?.trim() ?? ''
        if (!transcript) return
        session.receivedResult = true
        options.onSuccess?.()

        let speakerLabel: string | undefined
        if (diarizeEnabled && Array.isArray(alt?.words) && alt.words.length > 0) {
          const counts = new Map<number, number>()
          for (const w of alt.words) {
            if (typeof w.speaker === 'number') {
              counts.set(w.speaker, (counts.get(w.speaker) ?? 0) + 1)
            }
          }
          let topSpk: number | undefined
          let topCount = 0
          for (const [spk, cnt] of counts.entries()) {
            if (cnt > topCount) {
              topSpk = spk
              topCount = cnt
            }
          }
          if (topSpk !== undefined) {
            speakerLabel = `Interviewer ${topSpk + 1}`
          }
        }

        const latencyMs = Math.max(0, Date.now() - session.lastSendAt)
        options.onEvent({
          speaker: options.speaker,
          speakerLabel,
          text: transcript,
          isFinal: Boolean(msg.is_final),
          latencyMs,
          provider: 'deepgram',
          model: modelId
        })
      } catch {
        // Ignore malformed keepalive frames
      }
    })

    ws.on('error', (err) => {
      failOnce(`Deepgram (${modelId}) WebSocket error: ${err.message}`)
    })

    ws.on('close', (code, reasonBuf) => {
      if (this.sessions.get(options.speaker)?.ws === ws) {
        this.sessions.delete(options.speaker)
      }
      if (session.closing || failedOnce) return
      const reason = reasonBuf?.toString().trim()
      if (session.receivedResult && (code === 1000 || code === 1001) && options.onReconnectNeeded) {
        failedOnce = true
        options.onReconnectNeeded(code)
        return
      }
      failOnce(
        reason
          ? `Deepgram (${modelId}) closed (${code}): ${reason}`
          : `Deepgram (${modelId}) closed unexpectedly (code ${code})`
      )
    })
  }

  sendPcmChunk(speaker: SpeakerRole, pcmInt16Bytes: Uint8Array): void {
    const session = this.sessions.get(speaker)
    if (!session || session.closing) return
    session.lastSendAt = Date.now()
    if (session.ws.readyState === WebSocket.CONNECTING) {
      session.pendingChunks.push(Uint8Array.from(pcmInt16Bytes))
      if (session.pendingChunks.length > MAX_PENDING_CHUNKS) {
        session.pendingChunks.shift()
      }
      return
    }
    if (session.ws.readyState !== WebSocket.OPEN) return
    session.ws.send(Buffer.from(pcmInt16Bytes))
  }

  stopChannel(speaker: SpeakerRole): void {
    const session = this.sessions.get(speaker)
    if (!session) return
    session.closing = true
    session.pendingChunks = []
    try {
      if (session.ws.readyState === WebSocket.OPEN) {
        session.ws.send(JSON.stringify({ type: 'CloseStream' }))
      }
      session.ws.close()
    } catch {
      // ignore
    }
    this.sessions.delete(speaker)
  }

  stopAll(): void {
    this.stopChannel('interviewer')
    this.stopChannel('user')
  }
}
