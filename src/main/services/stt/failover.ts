import type { SpeakerRole, STTProviderId } from '../../../shared/types'
import type { LocalDataStore } from '../../ipc/storageHandlers'
import {
  classifyProviderError,
  formatShortError,
  sttCooldowns
} from '../failoverCache'
import { geminiTranscribeProvider } from './geminiTranscribe'
import { groqWhisperProvider } from './groqWhisper'
import { localWhisperProvider } from './localWhisper'
import { openaiWhisperProvider } from './openaiWhisper'

export type BatchSttProviderId =
  | 'groq-whisper'
  | 'openai-whisper'
  | 'gemini-transcribe'
  | 'local-whisper'

export type LiveSttProviderId = 'gemini-live-transcribe' | 'deepgram'

export interface BatchSttCandidate {
  provider: BatchSttProviderId
  model: string
}

export interface LiveSttCandidate {
  provider: LiveSttProviderId
  model: string
}

export interface BatchSttFailoverResult {
  text: string
  provider: BatchSttProviderId
  model: string
  fallbackNotice?: string
}

const BATCH_MODEL_FALLBACKS: Record<Exclude<BatchSttProviderId, 'local-whisper'>, string[]> = {
  'gemini-transcribe': [
    'gemini-transcribe-1',
    'gemini-3.5-transcribe',
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-4-hydrogen',
    'gemini-3.8-flash'
  ],
  'groq-whisper': ['whisper-large-v3-turbo', 'whisper-large-v3'],
  'openai-whisper': ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe', 'whisper-1']
}

const LIVE_MODEL_FALLBACKS: Record<LiveSttProviderId, string[]> = {
  'gemini-live-transcribe': [
    'gemini-transcribe-live-1',
    'gemini-3.5-transcribe-live',
    'gemini-4-live',
    'gemini-3.8-live',
    'gemini-3.1-flash-live-preview'
  ],
  deepgram: ['nova-3', 'nova-2', 'nova-2-meeting']
}

const CROSS_BATCH_PROVIDER_ORDER: Exclude<BatchSttProviderId, 'local-whisper'>[] = [
  'groq-whisper',
  'gemini-transcribe',
  'openai-whisper'
]

function isBatchProvider(provider: STTProviderId): provider is BatchSttProviderId {
  return (
    provider === 'groq-whisper' ||
    provider === 'openai-whisper' ||
    provider === 'gemini-transcribe' ||
    provider === 'local-whisper'
  )
}

function getBatchModel(store: LocalDataStore, provider: BatchSttProviderId): string {
  const stt = store.getSettings().stt
  switch (provider) {
    case 'groq-whisper':
      return stt.groqModel
    case 'openai-whisper':
      return stt.openaiModel
    case 'gemini-transcribe':
      return stt.geminiTranscribeModel
    case 'local-whisper':
      return stt.localWhisperModel
  }
}

function getBatchKey(store: LocalDataStore, provider: BatchSttProviderId): string {
  switch (provider) {
    case 'groq-whisper':
      return store.getApiKey('groq')
    case 'openai-whisper':
      return store.getApiKey('openai')
    case 'gemini-transcribe':
      return store.getApiKey('gemini')
    case 'local-whisper':
      return 'local'
  }
}

async function isLocalWhisperReachable(url: string): Promise<boolean> {
  try {
    const parsed = new URL(url)
    await fetch(parsed.origin, {
      method: 'GET',
      signal: AbortSignal.timeout(400)
    })
    return true
  } catch (err) {
    // Only true network refusal/timeout means unreachable; HTTP 404 from localhost server means server IS listening
    const msg = formatShortError(err).toLowerCase()
    return !msg.includes('fetch failed') && !msg.includes('timeout') && !msg.includes('abort')
  }
}

async function runSingleBatchStt(options: {
  store: LocalDataStore
  candidate: BatchSttCandidate
  bytes: Uint8Array
  mimeType: string
  speaker: SpeakerRole
}): Promise<string> {
  const { store, candidate, bytes, mimeType, speaker } = options
  const settings = store.getSettings()
  const common = {
    audioBytes: bytes,
    mimeType,
    language: settings.stt.language,
    model: candidate.model,
    speaker
  }

  switch (candidate.provider) {
    case 'groq-whisper':
      return groqWhisperProvider.transcribe({
        ...common,
        apiKey: store.getApiKey('groq')
      })
    case 'openai-whisper':
      return openaiWhisperProvider.transcribe({
        ...common,
        apiKey: store.getApiKey('openai')
      })
    case 'gemini-transcribe':
      return geminiTranscribeProvider.transcribe({
        ...common,
        apiKey: store.getApiKey('gemini')
      })
    case 'local-whisper':
      return localWhisperProvider.transcribe({
        ...common,
        endpointUrl: settings.stt.localWhisperUrl
      })
  }
}

async function buildBatchCandidates(
  store: LocalDataStore,
  requestedProvider: STTProviderId
): Promise<{ primary: BatchSttCandidate | null; ordered: BatchSttCandidate[] }> {
  const settings = store.getSettings()
  const primaryProvider: BatchSttProviderId = isBatchProvider(requestedProvider)
    ? requestedProvider
    : 'groq-whisper'
  const primaryModel = getBatchModel(store, primaryProvider)
  const primary: BatchSttCandidate = { provider: primaryProvider, model: primaryModel }

  if (!settings.stt.autoFallback) {
    return { primary, ordered: isBatchProvider(requestedProvider) ? [primary] : [] }
  }

  const seen = new Set<string>()
  const list: BatchSttCandidate[] = []

  const pushUnique = (provider: BatchSttProviderId, model: string): void => {
    if (!model) return
    if (provider !== 'local-whisper' && !getBatchKey(store, provider)) return
    const key = `batch:${provider}:${model}`
    if (seen.has(key)) return
    seen.add(key)
    list.push({ provider, model })
  }

  if (isBatchProvider(requestedProvider)) {
    if (primaryProvider === 'local-whisper' || getBatchKey(store, primaryProvider)) {
      pushUnique(primaryProvider, primaryModel)
    }

    if (primaryProvider !== 'local-whisper' && getBatchKey(store, primaryProvider)) {
      for (const m of BATCH_MODEL_FALLBACKS[primaryProvider].slice(0, 4)) {
        pushUnique(primaryProvider, m)
      }
    }
  }

  for (const altProvider of CROSS_BATCH_PROVIDER_ORDER) {
    if (!getBatchKey(store, altProvider)) continue
    pushUnique(altProvider, getBatchModel(store, altProvider))
    for (const m of BATCH_MODEL_FALLBACKS[altProvider].slice(0, 2)) {
      pushUnique(altProvider, m)
    }
  }

  if (
    primaryProvider !== 'local-whisper' &&
    (await isLocalWhisperReachable(settings.stt.localWhisperUrl))
  ) {
    pushUnique('local-whisper', settings.stt.localWhisperModel)
  }

  if (list.length === 0) {
    return {
      primary: isBatchProvider(requestedProvider) ? primary : null,
      ordered: isBatchProvider(requestedProvider) ? [primary] : []
    }
  }

  return {
    primary: isBatchProvider(requestedProvider) ? primary : list[0],
    ordered: sttCooldowns.orderCandidates(list, (c) => `batch:${c.provider}:${c.model}`)
  }
}

export async function transcribeWithFailover(options: {
  store: LocalDataStore
  requestedProvider: STTProviderId
  bytes: Uint8Array
  mimeType: string
  speaker: SpeakerRole
}): Promise<BatchSttFailoverResult> {
  const settings = options.store.getSettings()
  const { primary, ordered } = await buildBatchCandidates(
    options.store,
    options.requestedProvider
  )

  if (ordered.length === 0) {
    throw new Error('No batch STT provider or API key is configured.')
  }

  const failedProvidersAuth = new Set<BatchSttProviderId>()
  const failures: string[] = []
  let firstFailureReason = ''

  for (const candidate of ordered) {
    if (failedProvidersAuth.has(candidate.provider)) continue

    const cacheKey = `batch:${candidate.provider}:${candidate.model}`
    try {
      const text = await runSingleBatchStt({
        store: options.store,
        candidate,
        bytes: options.bytes,
        mimeType: options.mimeType,
        speaker: options.speaker
      })
      sttCooldowns.markSuccess(cacheKey)

      const primaryId = primary ? `${primary.provider}/${primary.model}` : ''
      const activeId = `${candidate.provider}/${candidate.model}`
      const switched = Boolean(primary && activeId !== primaryId)

      return {
        text,
        provider: candidate.provider,
        model: candidate.model,
        ...(switched
          ? {
              fallbackNotice: firstFailureReason
                ? `Auto-switched STT: ${primaryId} (${firstFailureReason}) -> ${activeId}`
                : `Auto-switched STT to ${activeId} (${primaryId} in cooldown)`
            }
          : {})
      }
    } catch (err) {
      const kind = classifyProviderError(err)
      const shortErr = formatShortError(err)
      if (!firstFailureReason) {
        firstFailureReason = shortErr
      }
      sttCooldowns.markFailure(cacheKey, kind, shortErr)
      if (kind === 'auth') {
        failedProvidersAuth.add(candidate.provider)
      }
      failures.push(`${candidate.provider}/${candidate.model}: ${shortErr}`)

      if (!settings.stt.autoFallback) {
        throw err
      }
    }
  }

  throw new Error(
    failures.length > 1
      ? `All fallback STT models failed (${failures.slice(0, 3).join(' | ')})`
      : failures[0] || 'Speech-to-Text failed.'
  )
}

export function buildLiveSttCandidates(store: LocalDataStore): LiveSttCandidate[] {
  const settings = store.getSettings()
  const primaryProvider: LiveSttProviderId =
    settings.stt.provider === 'deepgram' ? 'deepgram' : 'gemini-live-transcribe'
  const primaryModel =
    primaryProvider === 'deepgram'
      ? settings.stt.deepgramModel
      : settings.stt.geminiLiveModel

  if (!settings.stt.autoFallback) {
    return [{ provider: primaryProvider, model: primaryModel }]
  }

  const seen = new Set<string>()
  const list: LiveSttCandidate[] = []

  const pushUnique = (provider: LiveSttProviderId, model: string): void => {
    if (!model) return
    const key = provider === 'deepgram' ? store.getApiKey('deepgram') : store.getApiKey('gemini')
    if (!key) return
    const id = `live:${provider}:${model}`
    if (seen.has(id)) return
    seen.add(id)
    list.push({ provider, model })
  }

  // Primary first (if key present), then same-provider models, then cross-live provider
  pushUnique(primaryProvider, primaryModel)
  for (const m of LIVE_MODEL_FALLBACKS[primaryProvider]) {
    pushUnique(primaryProvider, m)
  }

  const altProvider: LiveSttProviderId =
    primaryProvider === 'gemini-live-transcribe' ? 'deepgram' : 'gemini-live-transcribe'
  const altModel =
    altProvider === 'deepgram'
      ? settings.stt.deepgramModel
      : settings.stt.geminiLiveModel
  pushUnique(altProvider, altModel)
  for (const m of LIVE_MODEL_FALLBACKS[altProvider].slice(0, 3)) {
    pushUnique(altProvider, m)
  }

  if (list.length === 0) {
    return [{ provider: primaryProvider, model: primaryModel }]
  }

  return sttCooldowns.orderCandidates(list, (c) => `live:${c.provider}:${c.model}`)
}

export async function findHealthyBatchFallbackProvider(
  store: LocalDataStore
): Promise<BatchSttProviderId | null> {
  const settings = store.getSettings()
  if (!settings.stt.autoFallback) return null
  for (const provider of CROSS_BATCH_PROVIDER_ORDER) {
    if (getBatchKey(store, provider)) {
      return provider
    }
  }
  if (await isLocalWhisperReachable(settings.stt.localWhisperUrl)) {
    return 'local-whisper'
  }
  return null
}
