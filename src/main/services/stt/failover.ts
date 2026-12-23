import type { SpeakerRole, STTProviderId } from '../../../shared/types'
import { requireLoopback } from '../../../shared/offline'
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
  apiKey?: string
  keyIndex?: number
}

export interface LiveSttCandidate {
  provider: LiveSttProviderId
  model: string
  apiKey?: string
  keyIndex?: number
}

export interface BatchSttFailoverResult {
  text: string
  provider: BatchSttProviderId
  model: string
  fallbackNotice?: string
}

const BATCH_MODEL_FALLBACKS: Record<Exclude<BatchSttProviderId, 'local-whisper'>, string[]> = {
  'gemini-transcribe': [
    'gemini-3.5-transcribe',
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-4-hydrogen',
    'gemini-3.8-flash'
  ],
  'groq-whisper': ['whisper-large-v3-turbo', 'whisper-large-v3'],
  'openai-whisper': ['gpt-transcribe']
}

const LIVE_MODEL_FALLBACKS: Record<LiveSttProviderId, string[]> = {
  'gemini-live-transcribe': [
    'gemini-3.5-transcribe-live',
    'gemini-4-live'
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

const sttKeyCursors = new Map<string, number>()

function getBatchKeyPool(store: LocalDataStore, provider: BatchSttProviderId): string[] {
  switch (provider) {
    case 'groq-whisper':
      return store.getApiKeys('groq')
    case 'openai-whisper':
      return store.getApiKeys('openai')
    case 'gemini-transcribe':
      return store.getApiKeys('gemini')
    case 'local-whisper':
      return store.getApiKeys('customStt')
  }
}

function getLiveKeyPool(store: LocalDataStore, provider: LiveSttProviderId): string[] {
  return provider === 'deepgram' ? store.getApiKeys('deepgram') : store.getApiKeys('gemini')
}

function rotatedSttKeyIndices(scope: string, count: number): number[] {
  if (count <= 1) return count === 1 ? [0] : []
  const start = sttKeyCursors.get(scope) ?? 0
  sttKeyCursors.set(scope, (start + 1) % count)
  const indices: number[] = []
  for (let offset = 0; offset < count; offset++) {
    indices.push((start + offset) % count)
  }
  return indices
}

function getBatchKey(store: LocalDataStore, provider: BatchSttProviderId): string {
  return getBatchKeyPool(store, provider)[0] ?? ''
}

async function isLocalWhisperReachable(url: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const parsed = new URL(url)
    await fetch(parsed.origin, {
      method: 'GET',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(400)]) : AbortSignal.timeout(400)
    })
    return true
  } catch {
    signal?.throwIfAborted()
    return false
  }
}

async function runSingleBatchStt(options: {
  store: LocalDataStore
  signal?: AbortSignal
  candidate: BatchSttCandidate
  bytes: Uint8Array
  mimeType: string
  speaker: SpeakerRole
}): Promise<string> {
  const { store, candidate, bytes, mimeType, speaker } = options
  const settings = store.getSettings()
  const common = {
    audioBytes: bytes,
    signal: options.signal,
    mimeType,
    language: settings.stt.language,
    model: candidate.model,
    speaker
  }

  switch (candidate.provider) {
    case 'groq-whisper':
      return groqWhisperProvider.transcribe({
        ...common,
        apiKey: candidate.apiKey ?? store.getApiKey('groq')
      })
    case 'openai-whisper':
      return openaiWhisperProvider.transcribe({
        ...common,
        apiKey: candidate.apiKey ?? store.getApiKey('openai')
      })
    case 'gemini-transcribe':
      return geminiTranscribeProvider.transcribe({
        ...common,
        apiKey: candidate.apiKey ?? store.getApiKey('gemini')
      })
    case 'local-whisper':
      return localWhisperProvider.transcribe({
        ...common,
        offline: settings.llm.offline,
        apiKey: candidate.apiKey || store.getApiKey('customStt') || undefined,
        endpointUrl: settings.stt.localWhisperUrl
      })
  }
}

function getBatchCacheKey(c: BatchSttCandidate): string {
  return `batch:${c.provider}:k${c.keyIndex ?? 0}:${c.model}`
}

function buildBatchCandidates(
  store: LocalDataStore,
  requestedProvider: STTProviderId
): { primary: BatchSttCandidate | null; ordered: BatchSttCandidate[] } {
  const settings = store.getSettings()
  if (settings.llm.offline) {
    requireLoopback(settings.stt.localWhisperUrl, 'Whisper')
    requestedProvider = 'local-whisper'
  }
  const primaryProvider: BatchSttProviderId = isBatchProvider(requestedProvider)
    ? requestedProvider
    : 'groq-whisper'
  const primaryModel = getBatchModel(store, primaryProvider)
  const primaryKeys = getBatchKeyPool(store, primaryProvider)
  const primaryKeyIndices = rotatedSttKeyIndices(`batch:${primaryProvider}`, primaryKeys.length)
  const primary: BatchSttCandidate = {
    provider: primaryProvider,
    model: primaryModel,
    apiKey: primaryKeys[primaryKeyIndices[0] ?? 0],
    keyIndex: primaryKeyIndices[0] ?? 0
  }

  const seen = new Set<string>()
  const list: BatchSttCandidate[] = []

  const pushUnique = (
    provider: BatchSttProviderId,
    model: string,
    apiKey?: string,
    keyIndex = 0
  ): void => {
    if (!model) return
    if (provider !== 'local-whisper' && !apiKey) return
    const key = `batch:${provider}:k${keyIndex}:${model}`
    if (seen.has(key)) return
    seen.add(key)
    list.push({ provider, model, apiKey, keyIndex })
  }

  const pushAllKeys = (
    provider: BatchSttProviderId,
    model: string,
    orderIndices?: number[]
  ): void => {
    const keys = getBatchKeyPool(store, provider)
    if (provider === 'local-whisper' && keys.length === 0) {
      pushUnique(provider, model, undefined, 0)
      return
    }
    const indices = orderIndices ?? rotatedSttKeyIndices(`batch:${provider}`, keys.length)
    for (const idx of indices) {
      pushUnique(provider, model, keys[idx], idx)
    }
  }

  if (isBatchProvider(requestedProvider)) {
    if (primaryProvider === 'local-whisper' || primaryKeys.length > 0) {
      pushAllKeys(primaryProvider, primaryModel, primaryKeyIndices)
    }
  }

  if (!settings.stt.autoFallback || settings.llm.offline) {
    return {
      primary: isBatchProvider(requestedProvider) ? primary : null,
      ordered:
        list.length > 0
          ? sttCooldowns.orderCandidates(list, getBatchCacheKey)
          : isBatchProvider(requestedProvider)
            ? [primary]
            : []
    }
  }

  if (isBatchProvider(requestedProvider) && primaryProvider !== 'local-whisper' && primaryKeys.length > 0) {
    for (const m of BATCH_MODEL_FALLBACKS[primaryProvider].slice(0, 4)) {
      pushAllKeys(primaryProvider, m, primaryKeyIndices)
    }
  }

  for (const altProvider of CROSS_BATCH_PROVIDER_ORDER) {
    if (!getBatchKey(store, altProvider)) continue
    pushAllKeys(altProvider, getBatchModel(store, altProvider))
    for (const m of BATCH_MODEL_FALLBACKS[altProvider].slice(0, 2)) {
      pushAllKeys(altProvider, m)
    }
  }

  if (primaryProvider !== 'local-whisper') {
    pushAllKeys('local-whisper', settings.stt.localWhisperModel)
  }

  if (list.length === 0) {
    return {
      primary: isBatchProvider(requestedProvider) ? primary : null,
      ordered: isBatchProvider(requestedProvider) ? [primary] : []
    }
  }

  return {
    primary: isBatchProvider(requestedProvider) ? primary : list[0],
    ordered: sttCooldowns.orderCandidates(list, getBatchCacheKey)
  }
}

export async function transcribeWithFailover(options: {
  store: LocalDataStore
  signal?: AbortSignal
  preview?: boolean
  requestedProvider: STTProviderId
  bytes: Uint8Array
  mimeType: string
  speaker: SpeakerRole
}): Promise<BatchSttFailoverResult> {
  const settings = options.store.getSettings()
  const offline = settings.llm.offline
  options.signal?.throwIfAborted()
  const { primary, ordered } = buildBatchCandidates(
    options.store,
    options.requestedProvider
  )

  // A pause might be mid-sentence. Never fan an unconfirmed clip out to
  // fallback providers or try additional models or keys.
  if (options.preview) {
    const first = ordered[0]
    if (offline || first?.provider !== 'groq-whisper' || first.model !== primary?.model || !first.apiKey) {
      throw new Error('No active Groq Whisper candidate for early transcription.')
    }
    ordered.length = 1
  }

  if (ordered.length === 0) {
    throw new Error('No batch STT provider or API key is configured.')
  }

  const failedAuthScopes = new Set<string>()
  const failures: string[] = []
  let firstFailureReason = ''
  let localReachable: boolean | undefined

  for (let i = 0; i < ordered.length; i++) {
    const candidate = ordered[i]
    const authScope = `${candidate.provider}:k${candidate.keyIndex ?? 0}`
    if (failedAuthScopes.has(authScope)) continue

    options.signal?.throwIfAborted()
    if (offline !== options.store.getSettings().llm.offline) {
      throw new Error('Speech mode changed. Retry in the selected mode.')
    }
    // Defer the local server probe until a local fallback is actually needed.
    if (candidate.provider === 'local-whisper' && primary?.provider !== 'local-whisper') {
      localReachable ??= await isLocalWhisperReachable(settings.stt.localWhisperUrl, options.signal)
      if (!localReachable) continue
      options.signal?.throwIfAborted()
      if (offline !== options.store.getSettings().llm.offline) {
        throw new Error('Speech mode changed. Retry in the selected mode.')
      }
    }

    const cacheKey = getBatchCacheKey(candidate)
    try {
      const text = await runSingleBatchStt({
        store: options.store,
        signal: options.signal,
        candidate,
        bytes: options.bytes,
        mimeType: options.mimeType,
        speaker: options.speaker
      })
      options.signal?.throwIfAborted()
      sttCooldowns.markSuccess(cacheKey)

      const primaryId = primary ? `${primary.provider}/${primary.model}` : ''
      const activeId = `${candidate.provider}/${candidate.model}`
      const sameModelKeyRotation =
        Boolean(primary) &&
        candidate.provider === primary?.provider &&
        candidate.model === primary?.model &&
        (candidate.keyIndex ?? 0) !== (primary?.keyIndex ?? 0)
      const switched = Boolean(primary && (activeId !== primaryId || sameModelKeyRotation))
      const keyNum = (candidate.keyIndex ?? 0) + 1

      return {
        text,
        provider: candidate.provider,
        model: candidate.model,
        ...(switched
          ? {
              fallbackNotice: sameModelKeyRotation
                ? firstFailureReason
                  ? `Rotated STT key: ${activeId} -> Key #${keyNum} (${firstFailureReason})`
                  : `Using ${activeId} Key #${keyNum} (primary key in cooldown)`
                : firstFailureReason
                  ? `Auto-switched STT: ${primaryId} (${firstFailureReason}) -> ${activeId}`
                  : `Auto-switched STT to ${activeId} (${primaryId} in cooldown)`
            }
          : {})
      }
    } catch (err) {
      options.signal?.throwIfAborted()
      // Only a confirmed clip may put a key or model in cooldown.
      if (options.preview) throw err
      const kind = classifyProviderError(err)
      const shortErr = formatShortError(err)
      if (!firstFailureReason) {
        firstFailureReason = shortErr
      }
      sttCooldowns.markFailure(cacheKey, kind, shortErr)
      if (kind === 'auth') {
        failedAuthScopes.add(authScope)
      }
      failures.push(`${candidate.provider}/${candidate.model}: ${shortErr}`)

      const nextHasSameModelKey = ordered
        .slice(i + 1)
        .some(
          (c) =>
            c.provider === primary?.provider &&
            c.model === primary?.model &&
            !failedAuthScopes.has(`${c.provider}:k${c.keyIndex ?? 0}`)
        )
      if (!settings.stt.autoFallback && !nextHasSameModelKey) {
        throw err
      }
    }
  }

  throw new Error(
    failures.length > 1
      ? `All fallback STT models failed (${failures.slice(0, 3).join(' | ')})`
      : failures[0] || 'No batch STT key is configured and local Whisper is unavailable.'
  )
}

export function buildLiveSttCandidates(store: LocalDataStore): LiveSttCandidate[] {
  const settings = store.getSettings()
  if (settings.llm.offline) return []
  const primaryProvider: LiveSttProviderId =
    settings.stt.provider === 'deepgram' ? 'deepgram' : 'gemini-live-transcribe'
  const primaryModel =
    primaryProvider === 'deepgram'
      ? settings.stt.deepgramModel
      : settings.stt.geminiLiveModel

  const seen = new Set<string>()
  const list: LiveSttCandidate[] = []

  const pushAllLiveKeys = (
    provider: LiveSttProviderId,
    model: string,
    orderIndices?: number[]
  ): void => {
    if (!model) return
    const keys = getLiveKeyPool(store, provider)
    const indices = orderIndices ?? rotatedSttKeyIndices(`live:${provider}`, keys.length)
    for (const idx of indices) {
      const id = `live:${provider}:k${idx}:${model}`
      if (seen.has(id)) continue
      seen.add(id)
      list.push({ provider, model, apiKey: keys[idx], keyIndex: idx })
    }
  }

  const primaryLiveKeys = getLiveKeyPool(store, primaryProvider)
  const primaryLiveIndices = rotatedSttKeyIndices(`live:${primaryProvider}`, primaryLiveKeys.length)
  pushAllLiveKeys(primaryProvider, primaryModel, primaryLiveIndices)

  if (!settings.stt.autoFallback) {
    return list.length > 0
      ? sttCooldowns.orderCandidates(list, (c) => `live:${c.provider}:k${c.keyIndex ?? 0}:${c.model}`)
      : [{ provider: primaryProvider, model: primaryModel, keyIndex: 0 }]
  }

  for (const m of LIVE_MODEL_FALLBACKS[primaryProvider]) {
    pushAllLiveKeys(primaryProvider, m, primaryLiveIndices)
  }

  const altProvider: LiveSttProviderId =
    primaryProvider === 'gemini-live-transcribe' ? 'deepgram' : 'gemini-live-transcribe'
  const altModel =
    altProvider === 'deepgram'
      ? settings.stt.deepgramModel
      : settings.stt.geminiLiveModel
  pushAllLiveKeys(altProvider, altModel)
  for (const m of LIVE_MODEL_FALLBACKS[altProvider].slice(0, 3)) {
    pushAllLiveKeys(altProvider, m)
  }

  if (list.length === 0) {
    return [{ provider: primaryProvider, model: primaryModel, keyIndex: 0 }]
  }

  return sttCooldowns.orderCandidates(
    list,
    (c) => `live:${c.provider}:k${c.keyIndex ?? 0}:${c.model}`
  )
}

export async function findHealthyBatchFallbackProvider(
  store: LocalDataStore
): Promise<BatchSttProviderId | null> {
  const settings = store.getSettings()
  if (settings.llm.offline || !settings.stt.autoFallback) return null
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
