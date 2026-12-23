import {
  GROQ_CHAT_MODELS,
  GROQ_VISION_MODEL,
  LLM_PROVIDERS,
  normalizeGroqModel
} from '../../../shared/constants'
import { isCloudModel, requireLoopback } from '../../../shared/offline'
import type {
  CustomApiProfile,
  GeminiThinkingLevel,
  LLMProviderId
} from '../../../shared/types'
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
  keyIndex?: number
  customProfile?: CustomApiProfile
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

const SAME_PROVIDER_LLM_FALLBACKS: Record<
  Exclude<LLMProviderId, 'ollama' | 'custom'>,
  string[]
> = {
  gemini: [
    'gemini-3.5-flash-lite',
    'gemini-3.6-flash',
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-2.5-flash'
  ],
  groq: GROQ_CHAT_MODELS,
  openai: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-5.6-luna'],
  anthropic: ['claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
  openrouter: ['google/gemini-2.5-flash', 'openai/gpt-6-luna', 'anthropic/claude-3.7-sonnet']
}

const CLOUD_PROVIDER_ORDER: Exclude<LLMProviderId, 'ollama' | 'custom'>[] = [
  'groq',
  'gemini',
  'openai',
  'anthropic',
  'openrouter'
]

interface OllamaCacheEntry {
  baseUrl: string
  offline: boolean
  tags: string[]
  checkedAt: number
}

let ollamaCache: OllamaCacheEntry | null = null

async function getCachedOllamaTags(
  baseUrl: string,
  timeoutMs: number,
  fetchTagsFn: typeof fetchOllamaTags = fetchOllamaTags,
  offline = false
): Promise<string[]> {
  const ttlMs = ollamaCache && ollamaCache.tags.length > 0 ? 30_000 : 15_000
  if (
    ollamaCache &&
    ollamaCache.baseUrl === baseUrl &&
    ollamaCache.offline === offline &&
    Date.now() - ollamaCache.checkedAt < ttlMs
  ) {
    return ollamaCache.tags
  }
  try {
    const tags = await fetchTagsFn(baseUrl, timeoutMs, offline)
    ollamaCache = { baseUrl, offline, tags, checkedAt: Date.now() }
    return tags
  } catch {
    ollamaCache = { baseUrl, offline, tags: [], checkedAt: Date.now() }
    return []
  }
}

export function resetFailoverOllamaCache(): void {
  ollamaCache = null
}

const llmKeyCursors = new Map<string, number>()

export function resetLlmKeyRotationCursors(): void {
  llmKeyCursors.clear()
}

function readBuiltInKeyPool(store: LocalDataStore, provider: Exclude<LLMProviderId, 'ollama' | 'custom'>): string[] {
  const pool =
    typeof (store as unknown as { getApiKeys?: (p: string) => string[] }).getApiKeys === 'function'
      ? store.getApiKeys(provider)
      : []
  if (pool.length > 0) return pool
  const single = store.getApiKey(provider)
  return single ? [single] : []
}

function readCustomKeyPool(store: LocalDataStore, profileId: string): string[] {
  const s = store as unknown as {
    getCustomApiKeys?: (id: string) => string[]
    getCustomApiKey?: (id: string) => string
  }
  const pool = typeof s.getCustomApiKeys === 'function' ? s.getCustomApiKeys(profileId) : []
  if (pool.length > 0) return pool
  const single = typeof s.getCustomApiKey === 'function' ? s.getCustomApiKey(profileId) : ''
  return single ? [single] : []
}

function rotatedKeyIndices(scope: string, count: number): number[] {
  if (count <= 1) return count === 1 ? [0] : []
  const start = llmKeyCursors.get(scope) ?? 0
  llmKeyCursors.set(scope, (start + 1) % count)
  const indices: number[] = []
  for (let offset = 0; offset < count; offset++) {
    indices.push((start + offset) % count)
  }
  return indices
}

function isVisionCompatible(
  provider: LLMProviderId,
  model: string,
  customProfile?: CustomApiProfile
): boolean {
  const lower = model.toLowerCase()
  switch (provider) {
    case 'gemini':
    case 'anthropic':
      return true
    case 'groq':
      return lower === GROQ_VISION_MODEL
    case 'openai':
      return !lower.startsWith('o3-') && !lower.startsWith('o1')
    case 'openrouter':
      return !lower.includes('deepseek-chat')
    case 'ollama':
      return /(vl|vision|llava|minicpm|gemma3)/.test(lower)
    case 'custom':
      return customProfile?.supportsVision ?? false
  }
}

function getConfiguredModel(
  store: LocalDataStore,
  providerId: LLMProviderId,
  override?: string
): string {
  const settings = store.getSettings()
  if (providerId === 'groq') return normalizeGroqModel(override || settings.llm.models.groq)
  if (override) return override
  if (providerId === 'openrouter') {
    return settings.llm.openrouterCustomModel.trim() || settings.llm.models.openrouter
  }
  if (providerId === 'custom') {
    const active =
      settings.llm.customApis.find((a) => a.id === settings.llm.activeCustomApiId) ??
      settings.llm.customApis[0]
    return active?.model || ''
  }
  return (
    settings.llm.models[providerId] ||
    LLM_PROVIDERS.find((p) => p.id === providerId)?.models[0] ||
    ''
  )
}

function getCandidateCacheKey(c: LlmCandidate): string {
  const k = c.keyIndex ?? 0
  return c.customProfile
    ? `custom:${c.customProfile.id}:k${k}:${c.model}`
    : `${c.provider}:k${k}:${c.model}`
}

function getCandidateAuthScope(c: LlmCandidate): string {
  const k = c.keyIndex ?? 0
  return c.customProfile ? `custom:${c.customProfile.id}:k${k}` : `${c.provider}:k${k}`
}

function isCustomCandidateReady(c: LlmCandidate): boolean {
  const p = c.customProfile
  if (!p || !p.baseUrl.trim() || !c.model.trim()) return false
  return !p.needsKey || Boolean(c.apiKey?.trim())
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
  const settings = store.getSettings()
  const offline = settings.llm.offline
  const includeCrossProvider = !offline && (options?.includeCrossProvider ?? true)
  const primaryProvider = offline ? 'ollama' : settings.llm.provider
  if (offline) requireLoopback(settings.llm.ollamaBaseUrl, 'Ollama')
  const customApis = settings.llm.customApis ?? []
  const activeCustomProfile =
    primaryProvider === 'custom'
      ? customApis.find((a) => a.id === settings.llm.activeCustomApiId) ?? customApis[0]
      : undefined

  let primaryModel = getConfiguredModel(store, primaryProvider, options?.preferredModelOverride)
  if (hasImages && primaryProvider === 'groq' && !isVisionCompatible('groq', primaryModel)) {
    if (!settings.llm.autoFallback) {
      throw new Error('GPT-OSS only accepts text. Select Qwen in Groq settings or enable automatic fallback for screenshots.')
    }
    primaryModel = GROQ_VISION_MODEL
  }
  if (offline && isCloudModel(primaryModel)) {
    throw new Error('Choose a local Ollama model in Offline mode.')
  }

  const primaryKeys =
    primaryProvider === 'ollama'
      ? []
      : primaryProvider === 'custom'
        ? activeCustomProfile
          ? readCustomKeyPool(store, activeCustomProfile.id)
          : []
        : readBuiltInKeyPool(store, primaryProvider)

  const primaryKeyIndices =
    primaryKeys.length > 0
      ? rotatedKeyIndices(
          primaryProvider === 'custom'
            ? `custom:${activeCustomProfile?.id ?? 'default'}`
            : primaryProvider,
          primaryKeys.length
        )
      : []

  const firstKeyIdx = primaryKeyIndices[0] ?? 0
  const primaryKey = primaryKeys[firstKeyIdx]

  const primary: LlmCandidate = {
    provider: primaryProvider,
    model: primaryModel,
    apiKey: primaryKey,
    keyIndex: firstKeyIdx,
    customProfile: activeCustomProfile
  }

  const seen = new Set<string>()
  const list: LlmCandidate[] = []

  const pushUnique = (candidate: LlmCandidate, allowNonVision = false): void => {
    if (!candidate.model) return
    if (candidate.provider === 'custom') {
      if (!isCustomCandidateReady(candidate)) return
    } else if (candidate.provider !== 'ollama' && !candidate.apiKey) {
      return
    }
    if (
      !allowNonVision &&
      hasImages &&
      !isVisionCompatible(candidate.provider, candidate.model, candidate.customProfile)
    ) {
      return
    }
    const key = getCandidateCacheKey(candidate)
    if (seen.has(key)) return
    seen.add(key)
    list.push(candidate)
  }

  const pushAllKeysForModel = (
    provider: Exclude<LLMProviderId, 'ollama' | 'custom'>,
    model: string,
    keys: string[],
    orderIndices: number[],
    allowNonVision = false
  ): void => {
    for (const idx of orderIndices) {
      pushUnique(
        {
          provider,
          model,
          apiKey: keys[idx],
          keyIndex: idx
        },
        allowNonVision
      )
    }
  }

  const pushAllKeysForCustom = (
    profile: CustomApiProfile,
    allowNonVision = false,
    orderIndices?: number[]
  ): void => {
    const keys = readCustomKeyPool(store, profile.id)
    if (keys.length === 0) {
      if (!profile.needsKey) {
        pushUnique(
          {
            provider: 'custom',
            model: profile.model,
            keyIndex: 0,
            customProfile: profile
          },
          allowNonVision
        )
      }
      return
    }
    const order = orderIndices ?? rotatedKeyIndices(`custom:${profile.id}`, keys.length)
    for (const idx of order) {
      pushUnique(
        {
          provider: 'custom',
          model: profile.model,
          apiKey: keys[idx],
          keyIndex: idx,
          customProfile: profile
        },
        allowNonVision
      )
    }
  }

  // Primary model across ALL saved keys for the active provider comes FIRST (so 429/quota
  // rotates seamlessly to Key #2/#3 on the exact same model before downgrading models!)
  if (primaryProvider === 'ollama') {
    pushUnique(primary, true)
  } else if (primaryProvider === 'custom') {
    if (activeCustomProfile) {
      pushAllKeysForCustom(
        { ...activeCustomProfile, model: primaryModel || activeCustomProfile.model },
        true,
        primaryKeyIndices
      )
    }
  } else if (primaryKeys.length > 0) {
    pushAllKeysForModel(primaryProvider, primaryModel, primaryKeys, primaryKeyIndices, true)
  }

  if (!settings.llm.autoFallback) {
    return {
      primary,
      ordered:
        list.length > 0
          ? llmCooldowns.orderCandidates(list, getCandidateCacheKey)
          : [primary]
    }
  }

  // 1. Same-provider alternative models
  if (primaryProvider === 'ollama') {
    const tags = await getCachedOllamaTags(
      settings.llm.ollamaBaseUrl,
      500,
      options?.fetchTagsFn,
      offline
    )
    const orderedTags = hasImages
      ? [
          ...tags.filter((t) => isVisionCompatible('ollama', t)),
          ...tags.filter((t) => !isVisionCompatible('ollama', t))
        ]
      : tags
    for (const tag of orderedTags.slice(0, 4)) {
      if (offline && isCloudModel(tag)) continue
      pushUnique({ provider: 'ollama', model: tag, keyIndex: 0 }, true)
    }
  } else if (primaryProvider === 'custom') {
    for (const profile of customApis) {
      pushAllKeysForCustom(
        profile,
        false,
        profile.id === activeCustomProfile?.id ? primaryKeyIndices : undefined
      )
    }
  } else if (primaryKeys.length > 0) {
    for (const m of SAME_PROVIDER_LLM_FALLBACKS[primaryProvider].slice(0, 4)) {
      pushAllKeysForModel(primaryProvider, m, primaryKeys, primaryKeyIndices)
    }
  }

  // 2. Cross-provider cloud fallbacks that have API keys saved
  // Note: Local Ollama is NOT probed eagerly here to avoid blocking cloud TTFT on localhost.
  if (includeCrossProvider) {
    for (const altProvider of CLOUD_PROVIDER_ORDER) {
      if (altProvider === primaryProvider) continue
      const altKeys = readBuiltInKeyPool(store, altProvider)
      if (altKeys.length === 0) continue
      const altIndices = rotatedKeyIndices(altProvider, altKeys.length)

      const configured = getConfiguredModel(store, altProvider)
      pushAllKeysForModel(altProvider, configured, altKeys, altIndices)
      const alternates = SAME_PROVIDER_LLM_FALLBACKS[altProvider]
      const compatible = hasImages ? alternates.filter((m) => isVisionCompatible(altProvider, m)) : alternates
      for (const m of compatible.slice(0, 2)) {
        pushAllKeysForModel(altProvider, m, altKeys, altIndices)
      }
    }

    if (primaryProvider !== 'custom') {
      for (const profile of customApis) {
        pushAllKeysForCustom(profile)
      }
    }
  }

  // If primary had no API key configured AND there are no fallbacks, still keep primary so caller gets the exact missing-key error
  if (list.length === 0) {
    return { primary, ordered: [primary] }
  }

  return {
    primary,
    ordered: llmCooldowns.orderCandidates(list, getCandidateCacheKey)
  }
}

async function buildLazyOllamaFallbackCandidates(
  store: LocalDataStore,
  hasImages: boolean,
  seenKeys: Set<string>,
  fetchTagsFn: typeof fetchOllamaTags = fetchOllamaTags
): Promise<LlmCandidate[]> {
  const settings = store.getSettings()
  if (settings.llm.offline || settings.llm.provider === 'ollama' || !settings.llm.autoFallback) {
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
    if (options.thinkingLevel === 'minimal') {
      return 4000
    }
    return 5500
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
  const offline = settings.llm.offline
  const includeCrossProvider = !offline && (options.includeCrossProvider ?? true)
  const includeOllamaFallback = options.includeOllamaFallback ?? true
  const streamFn = options.streamProviderFn ?? streamFromProvider

  const { primary, ordered } = await buildLlmCandidates(options.store, hasImages, {
    includeCrossProvider,
    preferredModelOverride: options.preferredModelOverride,
    fetchTagsFn: options.fetchTagsFn
  })

  const maxAttempts = Math.max(
    1,
    options.maxAttempts ?? Math.min(16, Math.max(8, ordered.length))
  )
  const failedAuthScopes = new Set<string>()
  const seenKeys = new Set(ordered.map(getCandidateCacheKey))
  const failures: string[] = []
  let firstFailureReason = ''

  const runCandidateList = async (
    candidates: LlmCandidate[],
    startAttemptIndex: number
  ): Promise<LlmResolvedInfo | null> => {
    let localIndex = startAttemptIndex

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i]
      // A mode change can arrive while the preceding attempt or tag lookup is pending.
      if (offline !== options.store.getSettings().llm.offline) {
        throw new Error('Provider mode changed. Retry in the selected mode.')
      }
      if (options.streamParams.signal?.aborted) {
        throw new Error('Request aborted')
      }
      if (failedAuthScopes.has(getCandidateAuthScope(candidate))) {
        continue
      }
      if (localIndex >= maxAttempts) {
        break
      }

      const attemptNum = localIndex + 1
      localIndex++

      const cacheKey = getCandidateCacheKey(candidate)
      const primaryKey = getCandidateCacheKey(primary)
      const switched = cacheKey !== primaryKey
      const sameModelKeyRotation =
        switched &&
        candidate.provider === primary.provider &&
        candidate.model === primary.model &&
        candidate.customProfile?.id === primary.customProfile?.id
      const keyNum = (candidate.keyIndex ?? 0) + 1
      const targetLabel = candidate.customProfile
        ? `${candidate.customProfile.name}/${candidate.model}`
        : `${candidate.provider}/${candidate.model}`
      const primaryLabel = primary.customProfile
        ? `${primary.customProfile.name}/${primary.model}`
        : `${primary.provider}/${primary.model}`
      let emittedAny = false

      const hasNextSameModelKey = (): boolean =>
        candidates
          .slice(i + 1)
          .some(
            (c) =>
              c.provider === primary.provider &&
              c.model === primary.model &&
              c.customProfile?.id === primary.customProfile?.id &&
              !failedAuthScopes.has(getCandidateAuthScope(c))
          )
      const hasMoreCloudCandidates = candidates
        .slice(i + 1)
        .some((c) => !failedAuthScopes.has(getCandidateAuthScope(c)))
      const hasMoreCandidates =
        localIndex < maxAttempts &&
        (settings.llm.autoFallback ? hasMoreCloudCandidates : hasNextSameModelKey())

      options.onAttempt?.({
        provider: candidate.provider,
        model: candidate.model,
        attemptIndex: attemptNum,
        totalPlanned: Math.min(maxAttempts, startAttemptIndex + candidates.length),
        isFallback: switched,
        ...(switched
          ? {
              switchedFrom: primaryLabel,
              reason:
                firstFailureReason ||
                (sameModelKeyRotation ? `Key cooldown -> Key #${keyNum}` : `${primaryLabel} in cooldown`)
            }
          : {})
      })

      const resolvedInfo: LlmResolvedInfo = {
        provider: candidate.provider,
        model: candidate.model,
        ...(switched
          ? {
              switchedFrom: primaryLabel,
              fallbackNotice: sameModelKeyRotation
                ? firstFailureReason
                  ? `Rotated API key: ${targetLabel} -> Key #${keyNum} (${firstFailureReason})`
                  : `Using ${targetLabel} Key #${keyNum} (primary key in cooldown)`
                : firstFailureReason
                  ? `Auto-switched LLM: ${primaryLabel} (${firstFailureReason}) -> ${targetLabel}`
                  : `Auto-switched LLM to ${targetLabel} (${primaryLabel} in cooldown)`
            }
          : {})
      }

      const callerSignal = options.streamParams.signal
      const attemptController = new AbortController()

      const attemptTtftMs = computeAttemptTtftTimeoutMs({
        explicitTimeoutMs: options.ttftTimeoutMs,
        hasMoreCandidates,
        hasImages,
        thinkingLevel:
          candidate.provider === 'gemini'
            ? (options.streamParams.geminiThinkingLevel ?? settings.llm.geminiThinkingLevel)
            : undefined
      })

      // Bound the wait even if an SDK ignores abortSignal. After the first
      // token, allow long answers but stop a completely stalled connection.
      const { promise: stopped, reject } = Promise.withResolvers<never>()
      const stop = (reason: unknown): void => {
        if (attemptController.signal.aborted) return
        reject(reason)
        attemptController.abort(reason)
      }
      const onCallerAbort = (): void => stop(callerSignal?.reason ?? new Error('Request aborted'))
      callerSignal?.addEventListener('abort', onCallerAbort, { once: true })
      const ttftTimer = setTimeout(() => {
        stop(new Error(`${candidate.provider}/${candidate.model} TTFT timeout after ${attemptTtftMs}ms`))
      }, attemptTtftMs)
      let idleTimer: NodeJS.Timeout | undefined
      const onIdle = (): void => {
        stop(new Error(`${candidate.provider}/${candidate.model} stopped responding for 60 seconds.`))
      }

      try {
        const providerPromise = streamFn(candidate.provider, {
          ...options.streamParams,
          signal: attemptController.signal,
          model: candidate.model,
          apiKey: candidate.apiKey,
          baseUrl: candidate.customProfile?.baseUrl ?? settings.llm.ollamaBaseUrl,
          offline,
          customProfile: candidate.customProfile,
          onDelta: (chunk: string) => {
            if (!chunk || attemptController.signal.aborted) {
              return
            }
            if (!emittedAny) {
              emittedAny = true
              clearTimeout(ttftTimer)
              idleTimer = setTimeout(onIdle, 60000)
              llmCooldowns.markSuccess(cacheKey)
              options.onResolved?.(resolvedInfo)
            }
            idleTimer?.refresh()
            options.streamParams.onDelta(chunk)
          }
        })

        await Promise.race([providerPromise, stopped])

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
          failedAuthScopes.add(getCandidateAuthScope(candidate))
        }
        failures.push(`${targetLabel}: ${shortErr}`)

        if (!settings.llm.autoFallback && !hasNextSameModelKey()) {
          throw err
        }
      } finally {
        clearTimeout(ttftTimer)
        clearTimeout(idleTimer)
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
