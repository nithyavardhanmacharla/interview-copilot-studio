import { LLM_PROVIDERS } from '../../../shared/constants'
import type { GeminiThinkingLevel, LLMProviderId } from '../../../shared/types'
import type { LocalDataStore } from '../../ipc/storageHandlers'
import {
  classifyProviderError,
  extractErrorMessage,
  formatShortError,
  llmCooldowns
} from '../failoverCache'
import { fetchOllamaTags } from './ollama'
import { streamFromProvider } from './router'
import type { LLMStreamParams } from './types'

export interface LlmCandidate {
  provider: LLMProviderId
  model: string
  apiKey?: string
}

export interface LlmResolvedInfo {
  provider: LLMProviderId
  model: string
  switchedFrom?: string
  fallbackNotice?: string
}

export interface LlmAttemptInfo {
  provider: LLMProviderId
  model: string
  attemptIndex: number
  totalPlanned: number
  isFallback: boolean
  switchedFrom?: string
  reason?: string
}

const SAME_PROVIDER_LLM_FALLBACKS: Record<Exclude<LLMProviderId, 'ollama'>, string[]> = {
  gemini: [
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-2.5-flash'
  ],
  groq: ['llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct'],
  openai: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
  anthropic: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
  openrouter: ['google/gemini-2.5-flash', 'openai/gpt-4o-mini', 'anthropic/claude-3.7-sonnet']
}

const CLOUD_PROVIDER_ORDER: Exclude<LLMProviderId, 'ollama'>[] = [
  'groq',
  'gemini',
  'openai',
  'anthropic',
  'openrouter'
]

interface OllamaCacheEntry {
  baseUrl: string
  tags: string[]
  checkedAt: number
}

let ollamaCache: OllamaCacheEntry | null = null

async function getCachedOllamaTags(
  baseUrl: string,
  timeoutMs: number,
  fetchTagsFn: typeof fetchOllamaTags = fetchOllamaTags
): Promise<string[]> {
  const ttlMs = ollamaCache && ollamaCache.tags.length > 0 ? 30_000 : 15_000
  if (
    ollamaCache &&
    ollamaCache.baseUrl === baseUrl &&
    Date.now() - ollamaCache.checkedAt < ttlMs
  ) {
    return ollamaCache.tags
  }
  try {
    const tags = await fetchTagsFn(baseUrl, timeoutMs)
    ollamaCache = { baseUrl, tags, checkedAt: Date.now() }
    return tags
  } catch {
    ollamaCache = { baseUrl, tags: [], checkedAt: Date.now() }
    return []
  }
}

export function resetFailoverOllamaCache(): void {
  ollamaCache = null
}

function isVisionCompatible(provider: LLMProviderId, model: string): boolean {
  const lower = model.toLowerCase()
  switch (provider) {
    case 'gemini':
    case 'anthropic':
      return true
    case 'groq':
      return lower.includes('scout') || lower.includes('vision') || lower.includes('llama-4')
    case 'openai':
      return !lower.startsWith('o3-mini')
    case 'openrouter':
      return !lower.includes('deepseek-chat')
    case 'ollama':
      return /(vl|vision|llava|minicpm|gemma3)/.test(lower)
  }
}

function getConfiguredModel(
  store: LocalDataStore,
  providerId: LLMProviderId
): string {
  const settings = store.getSettings()
  if (providerId === 'openrouter') {
    return settings.llm.openrouterCustomModel.trim() || settings.llm.models.openrouter
  }
  return (
    settings.llm.models[providerId] ||
    LLM_PROVIDERS.find((p) => p.id === providerId)?.models[0] ||
    ''
  )
}

export async function buildLlmCandidates(
  store: LocalDataStore,
  hasImages: boolean,
  options?: {
    includeCrossProvider?: boolean
    preferredModelOverride?: string
    fetchTagsFn?: typeof fetchOllamaTags
  }
): Promise<{ primary: LlmCandidate; ordered: LlmCandidate[] }> {
  const includeCrossProvider = options?.includeCrossProvider ?? true
  const settings = store.getSettings()
  const primaryProvider = settings.llm.provider
  const primaryModel =
    options?.preferredModelOverride || getConfiguredModel(store, primaryProvider)
  const primaryKey =
    primaryProvider === 'ollama' ? undefined : store.getApiKey(primaryProvider)

  const primary: LlmCandidate = {
    provider: primaryProvider,
    model: primaryModel,
    apiKey: primaryKey
  }

  if (!settings.llm.autoFallback) {
    return { primary, ordered: [primary] }
  }

  const seen = new Set<string>()
  const list: LlmCandidate[] = []

  const pushUnique = (candidate: LlmCandidate, allowNonVision = false): void => {
    if (!candidate.model) return
    if (candidate.provider !== 'ollama' && !candidate.apiKey) return
    if (!allowNonVision && hasImages && !isVisionCompatible(candidate.provider, candidate.model)) {
      return
    }
    const key = `${candidate.provider}:${candidate.model}`
    if (seen.has(key)) return
    seen.add(key)
    list.push(candidate)
  }

  // Always allow user's explicit primary pick as first logical candidate (ordered below if cooled down)
  if (primaryProvider === 'ollama' || primaryKey) {
    pushUnique(primary, true)
  }

  // 1. Same-provider alternative models
  if (primaryProvider === 'ollama') {
    const tags = await getCachedOllamaTags(
      settings.llm.ollamaBaseUrl,
      500,
      options?.fetchTagsFn
    )
    const orderedTags = hasImages
      ? [
          ...tags.filter((t) => isVisionCompatible('ollama', t)),
          ...tags.filter((t) => !isVisionCompatible('ollama', t))
        ]
      : tags
    for (const tag of orderedTags.slice(0, 4)) {
      pushUnique({ provider: 'ollama', model: tag }, true)
    }
  } else if (primaryKey) {
    for (const m of SAME_PROVIDER_LLM_FALLBACKS[primaryProvider].slice(0, 4)) {
      pushUnique({ provider: primaryProvider, model: m, apiKey: primaryKey })
    }
  }

  // 2. Cross-provider cloud fallbacks that have API keys saved
  // Note: Local Ollama is NOT probed eagerly here to avoid blocking cloud TTFT on localhost.
  if (includeCrossProvider) {
    for (const altProvider of CLOUD_PROVIDER_ORDER) {
      if (altProvider === primaryProvider) continue
      const altKey = store.getApiKey(altProvider)
      if (!altKey) continue

      const configured = getConfiguredModel(store, altProvider)
      pushUnique({ provider: altProvider, model: configured, apiKey: altKey })
      for (const m of SAME_PROVIDER_LLM_FALLBACKS[altProvider].slice(0, 2)) {
        pushUnique({ provider: altProvider, model: m, apiKey: altKey })
      }
    }
  }

  // If primary had no API key configured AND there are no fallbacks, still keep primary so caller gets the exact missing-key error
  if (list.length === 0) {
    return { primary, ordered: [primary] }
  }

  return {
    primary,
    ordered: llmCooldowns.orderCandidates(list, (c) => `${c.provider}:${c.model}`)
  }
}

async function buildLazyOllamaFallbackCandidates(
  store: LocalDataStore,
  hasImages: boolean,
  seenKeys: Set<string>,
  fetchTagsFn: typeof fetchOllamaTags = fetchOllamaTags
): Promise<LlmCandidate[]> {
  const settings = store.getSettings()
  if (settings.llm.provider === 'ollama' || !settings.llm.autoFallback) {
    return []
  }
  const tags = await getCachedOllamaTags(settings.llm.ollamaBaseUrl, 450, fetchTagsFn)
  if (tags.length === 0) return []

  const results: LlmCandidate[] = []
  const addIfNew = (model: string): void => {
    const key = `ollama:${model}`
    if (!model || seenKeys.has(key)) return
    seenKeys.add(key)
    results.push({ provider: 'ollama', model })
  }

  const preferredOllama = getConfiguredModel(store, 'ollama')
  if (tags.includes(preferredOllama)) {
    addIfNew(preferredOllama)
  }
  const orderedTags = hasImages
    ? [...tags.filter((t) => isVisionCompatible('ollama', t)), ...tags]
    : tags
  if (orderedTags[0]) {
    addIfNew(orderedTags[0])
  }
  return results
}

function computeAttemptTtftTimeoutMs(options: {
  explicitTimeoutMs?: number
  hasMoreCandidates: boolean
  hasImages: boolean
  thinkingLevel?: GeminiThinkingLevel
}): number {
  if (options.explicitTimeoutMs && options.explicitTimeoutMs > 0) {
    return options.explicitTimeoutMs
  }
  if (options.hasMoreCandidates) {
    if (options.hasImages) return 12000
    if (options.thinkingLevel === 'high' || options.thinkingLevel === 'xhigh') {
      return 16000
    }
    return 6500
  }
  return options.hasImages ? 45000 : 35000
}

export async function streamWithFailover(options: {
  store: LocalDataStore
  streamParams: Omit<LLMStreamParams, 'model' | 'apiKey' | 'baseUrl'>
  hasImages?: boolean
  maxAttempts?: number
  includeCrossProvider?: boolean
  includeOllamaFallback?: boolean
  preferredModelOverride?: string
  ttftTimeoutMs?: number
  onAttempt?: (info: LlmAttemptInfo) => void
  onResolved?: (info: LlmResolvedInfo) => void
  streamProviderFn?: typeof streamFromProvider
  fetchTagsFn?: typeof fetchOllamaTags
}): Promise<LlmResolvedInfo> {
  const settings = options.store.getSettings()
  const hasImages = Boolean(options.hasImages)
  const includeCrossProvider = options.includeCrossProvider ?? true
  const includeOllamaFallback = options.includeOllamaFallback ?? true
  const streamFn = options.streamProviderFn ?? streamFromProvider

  const { primary, ordered } = await buildLlmCandidates(options.store, hasImages, {
    includeCrossProvider,
    preferredModelOverride: options.preferredModelOverride,
    fetchTagsFn: options.fetchTagsFn
  })

  const maxAttempts = Math.max(1, options.maxAttempts ?? 6)
  const failedProvidersAuth = new Set<LLMProviderId>()
  const seenKeys = new Set(ordered.map((c) => `${c.provider}:${c.model}`))
  const failures: string[] = []
  let firstFailureReason = ''

  const runCandidateList = async (
    candidates: LlmCandidate[],
    startAttemptIndex: number
  ): Promise<LlmResolvedInfo | null> => {
    let localIndex = startAttemptIndex

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i]
      if (options.streamParams.signal?.aborted) {
        throw new Error('Request aborted')
      }
      if (failedProvidersAuth.has(candidate.provider)) {
        continue
      }
      if (localIndex >= maxAttempts) {
        break
      }

      const attemptNum = localIndex + 1
      localIndex++

      const cacheKey = `${candidate.provider}:${candidate.model}`
      const primaryKey = `${primary.provider}:${primary.model}`
      const switched = cacheKey !== primaryKey
      let emittedAny = false

      const hasMoreCloudCandidates = candidates
        .slice(i + 1)
        .some((c) => !failedProvidersAuth.has(c.provider))
      const hasMoreCandidates =
        localIndex < maxAttempts &&
        settings.llm.autoFallback &&
        hasMoreCloudCandidates

      options.onAttempt?.({
        provider: candidate.provider,
        model: candidate.model,
        attemptIndex: attemptNum,
        totalPlanned: Math.min(maxAttempts, startAttemptIndex + candidates.length),
        isFallback: switched,
        ...(switched
          ? {
              switchedFrom: primaryKey,
              reason: firstFailureReason || `${primaryKey} in cooldown`
            }
          : {})
      })

      const resolvedInfo: LlmResolvedInfo = {
        provider: candidate.provider,
        model: candidate.model,
        ...(switched
          ? {
              switchedFrom: primaryKey,
              fallbackNotice: firstFailureReason
                ? `Auto-switched LLM: ${primaryKey} (${firstFailureReason}) -> ${cacheKey}`
                : `Auto-switched LLM to ${cacheKey} (${primaryKey} in cooldown)`
            }
          : {})
      }

      const callerSignal = options.streamParams.signal
      const attemptController = new AbortController()
      const onCallerAbort = (): void => {
        attemptController.abort(callerSignal?.reason ?? new Error('Request aborted'))
      }
      callerSignal?.addEventListener('abort', onCallerAbort, { once: true })

      const attemptTtftMs = computeAttemptTtftTimeoutMs({
        explicitTimeoutMs: options.ttftTimeoutMs,
        hasMoreCandidates,
        hasImages,
        thinkingLevel: options.streamParams.geminiThinkingLevel
      })

      let ttftTimer: ReturnType<typeof setTimeout> | null = null
      let timedOutBeforeFirstToken = false
      const clearTtftTimer = (): void => {
        if (ttftTimer !== null) {
          clearTimeout(ttftTimer)
          ttftTimer = null
        }
      }

      const ttftRacePromise = new Promise<never>((_resolve, reject) => {
        ttftTimer = setTimeout(() => {
          if (!emittedAny && !callerSignal?.aborted) {
            timedOutBeforeFirstToken = true
            const timeoutErr = new Error(
              `${candidate.provider}/${candidate.model} TTFT timeout after ${attemptTtftMs}ms`
            )
            attemptController.abort(timeoutErr)
            reject(timeoutErr)
          }
        }, attemptTtftMs)
      })

      try {
        const providerPromise = streamFn(candidate.provider, {
          ...options.streamParams,
          signal: attemptController.signal,
          model: candidate.model,
          apiKey: candidate.apiKey,
          baseUrl: settings.llm.ollamaBaseUrl,
          onDelta: (chunk: string) => {
            if (!chunk || timedOutBeforeFirstToken || attemptController.signal.aborted) {
              return
            }
            if (!emittedAny) {
              emittedAny = true
              clearTtftTimer()
              llmCooldowns.markSuccess(cacheKey)
              options.onResolved?.(resolvedInfo)
            }
            options.streamParams.onDelta(chunk)
          }
        })

        // Prevent unhandled rejection if TTFT timeout rejects before socket closes
        void providerPromise.catch(() => {})

        await Promise.race([providerPromise, ttftRacePromise])

        if (callerSignal?.aborted) {
          throw new Error('Request aborted')
        }

        if (!emittedAny) {
          throw new Error(`${candidate.provider}/${candidate.model} returned empty output.`)
        }

        return resolvedInfo
      } catch (err) {
        if (callerSignal?.aborted) {
          throw err
        }
        // If text already streamed to the user, avoid switching mid-sentence and mangling output
        if (emittedAny) {
          throw err
        }

        const kind = classifyProviderError(err)
        const shortErr = formatShortError(err)
        if (!firstFailureReason) {
          firstFailureReason = shortErr
        }
        llmCooldowns.markFailure(cacheKey, kind, shortErr)
        if (kind === 'auth') {
          failedProvidersAuth.add(candidate.provider)
        }
        failures.push(`${cacheKey}: ${shortErr}`)

        if (!settings.llm.autoFallback) {
          throw err
        }
      } finally {
        clearTtftTimer()
        callerSignal?.removeEventListener('abort', onCallerAbort)
      }
    }

    return null
  }

  const cloudResult = await runCandidateList(ordered, 0)
  if (cloudResult) {
    return cloudResult
  }

  // Lazy last-resort Ollama probe ONLY after all cloud candidates failed
  if (
    !options.streamParams.signal?.aborted &&
    includeCrossProvider &&
    includeOllamaFallback &&
    settings.llm.autoFallback &&
    failures.length < maxAttempts
  ) {
    const ollamaCandidates = await buildLazyOllamaFallbackCandidates(
      options.store,
      hasImages,
      seenKeys,
      options.fetchTagsFn
    )
    if (ollamaCandidates.length > 0) {
      const ollamaResult = await runCandidateList(ollamaCandidates, failures.length)
      if (ollamaResult) {
        return ollamaResult
      }
    }
  }

  throw new Error(
    failures.length > 1
      ? `All fallback LLM models failed (${failures.slice(0, 3).join(' | ')})`
      : failures[0] || extractErrorMessage(new Error('No available LLM provider configured.'))
  )
}
