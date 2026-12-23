import { BrowserWindow, ipcMain } from 'electron'
import type {
  LiveTranscriptEvent,
  SpeakerRole,
  STTTranscribeRequest,
  STTTranscribeResult
} from '../../shared/types'
import { logMainDiagnostic } from '../services/diagnostics'
import { classifyProviderError, formatShortError, sttCooldowns } from '../services/failoverCache'
import { DeepgramStreamManager } from '../services/stt/deepgram'
import {
  buildLiveSttCandidates,
  findHealthyBatchFallbackProvider,
  transcribeWithFailover,
  type LiveSttCandidate,
  type LiveSttProviderId
} from '../services/stt/failover'
import { GeminiLiveTranscribeManager } from '../services/stt/geminiLiveTranscribe'
import type { LocalDataStore } from './storageHandlers'

export interface LiveSttController {
  stopAll: () => void
}

interface SpeakerLiveSession {
  generation: number
  streamId?: string
  attempt: number
  candidates: LiveSttCandidate[]
  index: number
  activeProvider: LiveSttProviderId
  primaryId: string
  firstFailureReason: string
  failedAuthScopes: Set<string>
  lastSwitchNoticeSent?: string
}

// Even if an SDK ignores abort, release the ordered renderer queue on deadline.
async function untilAborted<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: () => void
  const abort = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([task, abort])
  } finally {
    signal.removeEventListener('abort', onAbort!)
  }
}

export function registerSttHandlers(
  store: LocalDataStore,
  getMainWindow: () => BrowserWindow | null
): LiveSttController {
  const deepgram = new DeepgramStreamManager()
  const geminiLive = new GeminiLiveTranscribeManager()
  const liveStates = new Map<SpeakerRole, SpeakerLiveSession>()
  const generationBySpeaker = new Map<SpeakerRole, number>()
  const requestedSpeakers = new Set<SpeakerRole>()
  const idleClosedSpeakers = new Set<SpeakerRole>()
  const connectingSpeakers = new Set<SpeakerRole>()
  const lastAudioSentAt = new Map<SpeakerRole, number>()
  const batchControllers = new Map<SpeakerRole, AbortController>()
  const previews = new Map<string, AbortController>()
  ipcMain.on('stt:cancel-preview', (_ev, id: string) => previews.get(id)?.abort())

  const emitLiveEvent = (event: LiveTranscriptEvent): void => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send('stt:live-event', event)
    }
  }

  ipcMain.handle(
    'stt:transcribe',
    async (_ev, req: STTTranscribeRequest): Promise<STTTranscribeResult> => {
      const started = Date.now()
      const settings = store.getSettings()
      const requestedProvider = req.providerOverride ?? settings.stt.provider
      const bytes = new Uint8Array(req.audioBuffer)
      const previewId = req.previewId
      if (previewId && (settings.llm.offline || settings.stt.provider !== 'groq-whisper' ||
          requestedProvider !== 'groq-whisper' || settings.audio.earlyTranscription === false ||
          !settings.audio.autoTriggerAnswer || previews.has(previewId) || previews.size >= 4)) {
        return { text: '', provider: requestedProvider, latencyMs: 0 }
      }

      if (
        requestedProvider === 'web-speech' ||
        requestedProvider === 'deepgram' ||
        requestedProvider === 'gemini-live-transcribe'
      ) {
        return {
          text: '',
          latencyMs: Date.now() - started,
          provider: requestedProvider
        }
      }

      let controller = batchControllers.get(req.speaker)
      if (!controller) {
        controller = new AbortController()
        batchControllers.set(req.speaker, controller)
      }
      // Bound the entire chain of retries so a stalled utterance cannot indefinitely
      // block subsequent results that are waiting for it in capture order.
      const preview = previewId ? new AbortController() : undefined
      if (previewId && preview) previews.set(previewId, preview)
      const signal = AbortSignal.any([
        controller.signal, AbortSignal.timeout(preview ? 3500 : 30000),
        ...(preview ? [preview.signal] : [])
      ])
      try {
        const transcription = transcribeWithFailover({
          store,
          signal,
          preview: Boolean(preview),
          requestedProvider,
          bytes,
          mimeType: req.mimeType,
          speaker: req.speaker
        })
        const result = await untilAborted(transcription, signal)

        return {
          text: result.text,
          latencyMs: Date.now() - started,
          provider: result.provider,
          model: result.model,
          fallbackNotice: result.fallbackNotice
        }
      } catch (err) {
        if (controller.signal.aborted || preview) {
          return { text: '', latencyMs: Date.now() - started, provider: requestedProvider }
        }
        const msg = err instanceof Error ? err.message : String(err)
        logMainDiagnostic(`[stt:transcribe:${req.speaker}] error: ${msg}`)
        return {
          text: '',
          latencyMs: Date.now() - started,
          provider: requestedProvider,
          error: msg
        }
      } finally {
        if (previewId) previews.delete(previewId)
      }
    }
  )

  const stopLiveChannel = (speaker?: SpeakerRole): boolean => {
    const targets: SpeakerRole[] = speaker ? [speaker] : ['interviewer', 'user']
    for (const s of targets) {
      batchControllers.get(s)?.abort()
      batchControllers.delete(s)
      requestedSpeakers.delete(s)
      idleClosedSpeakers.delete(s)
      connectingSpeakers.delete(s)
      lastAudioSentAt.delete(s)
      generationBySpeaker.set(s, (generationBySpeaker.get(s) ?? 0) + 1)
      liveStates.delete(s)
      deepgram.stopChannel(s)
      geminiLive.stopChannel(s)
    }
    return true
  }

  const isCurrent = (speaker: SpeakerRole, state: SpeakerLiveSession): boolean =>
    generationBySpeaker.get(speaker) === state.generation &&
    requestedSpeakers.has(speaker) &&
    !store.getSettings().llm.offline

  const triggerBatchFallback = async (
    speaker: SpeakerRole,
    state: SpeakerLiveSession,
    prefixNotice: string
  ): Promise<boolean> => {
    const batchFallback = await findHealthyBatchFallbackProvider(store)
    if (!isCurrent(speaker, state)) return true
    if (batchFallback) {
      stopLiveChannel()
      logMainDiagnostic(
        `[LiveSTT:${speaker}] ${prefixNotice}; auto-switching to batch ${batchFallback}`
      )
      emitLiveEvent({
        streamId: state.streamId,
        speaker,
        text: '',
        isFinal: true,
        latencyMs: 0,
        provider: store.getSettings().stt.provider,
        fallbackToBatchProvider: batchFallback,
        fallbackNotice: `${prefixNotice}; auto-switched to ${batchFallback}.`
      })
      return true
    }
    return false
  }

  const connectLiveAttempt = async (speaker: SpeakerRole, state: SpeakerLiveSession): Promise<void> => {
    if (!isCurrent(speaker, state)) return
    const attempt = ++state.attempt
    const isActiveAttempt = (): boolean => isCurrent(speaker, state) && state.attempt === attempt

    const settings = store.getSettings()
    while (
      state.index < state.candidates.length &&
      state.failedAuthScopes.has(
        `${state.candidates[state.index].provider}:k${state.candidates[state.index].keyIndex ?? 0}`
      )
    ) {
      state.index++
    }

    if (state.index >= state.candidates.length) {
      connectingSpeakers.add(speaker)
      const switched = await triggerBatchFallback(
        speaker,
        state,
        `Live STT unavailable (${state.firstFailureReason || 'connection failed'})`
      )
      if (!switched && isActiveAttempt()) {
        stopLiveChannel(speaker)
        logMainDiagnostic(`[LiveSTT:${speaker}] all live models failed: ${state.firstFailureReason}`)
        emitLiveEvent({
          streamId: state.streamId,
          speaker,
          text: '',
          isFinal: true,
          latencyMs: 0,
          provider: settings.stt.provider,
          error: state.firstFailureReason || 'Live STT failed across all configured models.'
        })
      }
      return
    }

    const candidate = state.candidates[state.index]
    state.activeProvider = candidate.provider
    const authScope = `${candidate.provider}:k${candidate.keyIndex ?? 0}`
    const cacheKey = `live:${candidate.provider}:k${candidate.keyIndex ?? 0}:${candidate.model}`
    const candidateId = `${candidate.provider}/${candidate.model}`
    const keyNum = (candidate.keyIndex ?? 0) + 1
    const sameModelKeyRotation =
      candidateId === state.primaryId && (candidate.keyIndex ?? 0) !== 0
    const noticeId = `${candidateId}:k${keyNum}`

    const maybeEmitSwitchNotice = (ev: LiveTranscriptEvent): LiveTranscriptEvent => {
      if (
        (candidateId === state.primaryId && !sameModelKeyRotation) ||
        state.lastSwitchNoticeSent === noticeId
      ) {
        return ev
      }
      state.lastSwitchNoticeSent = noticeId
      return {
        ...ev,
        fallbackNotice: sameModelKeyRotation
          ? state.firstFailureReason
            ? `Rotated Live STT key: ${candidateId} -> Key #${keyNum} (${state.firstFailureReason})`
            : `Using ${candidateId} Key #${keyNum}`
          : state.firstFailureReason
            ? `Auto-switched Live STT: ${state.primaryId} (${state.firstFailureReason}) -> ${candidateId}`
            : `Auto-switched Live STT to ${candidateId} (${state.primaryId} in cooldown)`
      }
    }

    const handleAttemptFailure = (reason: string): void => {
      if (!isActiveAttempt()) return

      const kind = classifyProviderError(reason)
      const shortErr = formatShortError(reason)
      if (!state.firstFailureReason) {
        state.firstFailureReason = shortErr
      }
      sttCooldowns.markFailure(cacheKey, kind, shortErr)
      if (kind === 'auth') {
        state.failedAuthScopes.add(authScope)
      }

      const nextHasSameKey = state.candidates
        .slice(state.index + 1)
        .some(
          (c) =>
            `${c.provider}/${c.model}` === state.primaryId &&
            !state.failedAuthScopes.has(`${c.provider}:k${c.keyIndex ?? 0}`)
        )

      if (!settings.stt.autoFallback && !nextHasSameKey) {
        emitLiveEvent({
          streamId: state.streamId,
          speaker,
          text: '',
          isFinal: true,
          latencyMs: 0,
          provider: candidate.provider,
          model: candidate.model,
          error: reason
        })
        stopLiveChannel(speaker)
        return
      }

      state.index++
      void connectLiveAttempt(speaker, state)
    }

    const handleReconnectNeeded = (): void => {
      if (!isActiveAttempt()) return

      const recentlyActive = Date.now() - (lastAudioSentAt.get(speaker) ?? 0) < 8000
      if (recentlyActive) {
        idleClosedSpeakers.delete(speaker)
        void connectLiveAttempt(speaker, state)
      } else {
        // Sleep until speech resumes so silent periods burn zero Live API quota
        idleClosedSpeakers.add(speaker)
      }
    }

    const handleIdleSleep = (): void => {
      if (!isActiveAttempt()) return
      idleClosedSpeakers.add(speaker)
    }

    const onEvent = (ev: LiveTranscriptEvent): void => {
      if (isActiveAttempt()) {
        emitLiveEvent({ ...maybeEmitSwitchNotice(ev), streamId: state.streamId })
      }
    }
    const onSuccess = (): void => {
      if (isActiveAttempt()) sttCooldowns.markSuccess(cacheKey)
    }

    if (candidate.provider === 'gemini-live-transcribe') {
      deepgram.stopChannel(speaker)
      connectingSpeakers.add(speaker)
      try {
        await geminiLive.startChannel({
          speaker,
          apiKey: candidate.apiKey ?? store.getApiKey('gemini'),
          model: candidate.model,
          language: settings.stt.language,
          onSuccess,
          onEvent,
          onReconnectNeeded: handleReconnectNeeded,
          onIdleSleep: handleIdleSleep,
          onFailure: (reason) => handleAttemptFailure(reason)
        })
      } finally {
        if (isActiveAttempt()) connectingSpeakers.delete(speaker)
      }
      return
    }

    geminiLive.stopChannel(speaker)
    connectingSpeakers.delete(speaker)
    deepgram.startChannel({
      speaker,
      apiKey: candidate.apiKey ?? store.getApiKey('deepgram'),
      model: candidate.model,
      language: settings.stt.language,
      diarize: settings.stt.enableDiarization,
      onSuccess,
      onEvent,
      onReconnectNeeded: handleReconnectNeeded,
      onFailure: (reason) => handleAttemptFailure(reason)
    })
  }

  const startLiveChannel = async (speaker: SpeakerRole, streamId?: string): Promise<boolean> => {
    const settings = store.getSettings()
    if (settings.llm.offline) {
      stopLiveChannel(speaker)
      return false
    }
    const nextGen = (generationBySpeaker.get(speaker) ?? 0) + 1
    generationBySpeaker.set(speaker, nextGen)
    requestedSpeakers.add(speaker)
    idleClosedSpeakers.delete(speaker)

    const primaryProvider: LiveSttProviderId =
      settings.stt.provider === 'deepgram' ? 'deepgram' : 'gemini-live-transcribe'
    const primaryModel =
      primaryProvider === 'deepgram' ? settings.stt.deepgramModel : settings.stt.geminiLiveModel

    const state: SpeakerLiveSession = {
      streamId,
      attempt: 0,
      generation: nextGen,
      candidates: buildLiveSttCandidates(store),
      index: 0,
      activeProvider: primaryProvider,
      primaryId: `${primaryProvider}/${primaryModel}`,
      firstFailureReason: '',
      failedAuthScopes: new Set()
    }
    if (
      settings.stt.autoFallback &&
      state.candidates.length > 0 &&
      state.candidates.every((c) =>
        sttCooldowns.isCoolingDown(`live:${c.provider}:k${c.keyIndex ?? 0}:${c.model}`)
      )
    ) {
      connectingSpeakers.add(speaker)
      let switched = false
      try {
        switched = await triggerBatchFallback(speaker, state, 'Live STT in cooldown after timeout')
      } finally {
        if (isCurrent(speaker, state)) connectingSpeakers.delete(speaker)
      }
      if (switched || !isCurrent(speaker, state)) {
        return true
      }
    }
    liveStates.set(speaker, state)
    await connectLiveAttempt(speaker, state)
    return true
  }

  const sendLiveChunk = (speaker: SpeakerRole, pcmBuffer: ArrayBuffer): void => {
    if (!requestedSpeakers.has(speaker)) return
    if (store.getSettings().llm.offline) {
      stopLiveChannel(speaker)
      return
    }
    const bytes = new Uint8Array(pcmBuffer)
    lastAudioSentAt.set(speaker, Date.now())

    // Revive lazily closed idle socket or auto-start if provider changed mid-session
    let liveState = liveStates.get(speaker)
    const activeProvider =
      liveState?.activeProvider ??
      (store.getSettings().stt.provider === 'deepgram'
        ? 'deepgram'
        : 'gemini-live-transcribe')

    const channelAlive =
      activeProvider === 'gemini-live-transcribe'
        ? geminiLive.hasActiveChannel(speaker)
        : deepgram.hasActiveChannel(speaker)

    if (!channelAlive && !connectingSpeakers.has(speaker)) {
      if (idleClosedSpeakers.has(speaker) && liveState) {
        idleClosedSpeakers.delete(speaker)
        void connectLiveAttempt(speaker, liveState)
      } else {
        void startLiveChannel(speaker, liveState?.streamId)
        liveState = liveStates.get(speaker)
      }
    }

    const targetProvider = liveState?.activeProvider ?? activeProvider
    if (targetProvider === 'gemini-live-transcribe') {
      geminiLive.sendPcmChunk(speaker, bytes)
    } else {
      deepgram.sendPcmChunk(speaker, bytes)
    }
  }

  ipcMain.handle('stt:live:start', (_ev, speaker: SpeakerRole, streamId?: string) =>
    startLiveChannel(speaker, streamId)
  )
  ipcMain.on(
    'stt:live:chunk',
    (_ev, payload: { speaker: SpeakerRole; pcmBuffer: ArrayBuffer }) =>
      sendLiveChunk(payload.speaker, payload.pcmBuffer)
  )
  ipcMain.on('stt:live:end-turn', (_ev, speaker: SpeakerRole) => {
    const liveState = liveStates.get(speaker)
    if (!liveState || liveState.activeProvider === 'gemini-live-transcribe') {
      geminiLive.endTurn(speaker)
    }
  })
  ipcMain.handle('stt:live:stop', (_ev, speaker?: SpeakerRole) => stopLiveChannel(speaker))

  // Backward-compatible aliases
  ipcMain.handle('stt:deepgram:start', (_ev, speaker: SpeakerRole) =>
    startLiveChannel(speaker)
  )
  ipcMain.on(
    'stt:deepgram:chunk',
    (_ev, payload: { speaker: SpeakerRole; pcmBuffer: ArrayBuffer }) =>
      sendLiveChunk(payload.speaker, payload.pcmBuffer)
  )
  ipcMain.handle('stt:deepgram:stop', (_ev, speaker?: SpeakerRole) =>
    stopLiveChannel(speaker)
  )

  return {
    stopAll: () => {
      stopLiveChannel()
    }
  }
}
