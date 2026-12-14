import { LLM_PROVIDERS } from '../../../shared/constants'
import type { LLMProviderId } from '../../../shared/types'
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

const SAME_PROVIDER_LLM_FALLBACKS: Record<Exclude<LLMProviderId, 'ollama'>, string[]> = {
  gemini: [
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.1-flash-lite',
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

async function buildLlmCandidates(
  store: LocalDataStore,
  hasImages: boolean,
  includeCrossProvider = true
): Promise<{ primary: LlmCandidate; ordered: LlmCandidate[] }> {
  const settings = store.getSettings()
  const primaryProvider = settings.llm.provider
  const primaryModel = getConfiguredModel(store, primaryProvider)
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
    try {
      const tags = await fetchOllamaTags(settings.llm.ollamaBaseUrl, 600)
      const orderedTags = hasImages
        ? [
            ...tags.filter((t) => isVisionCompatible('ollama', t)),
            ...tags.filter((t) => !isVisionCompatible('ollama', t))
          ]
        : tags
      for (const tag of orderedTags.slice(0, 4)) {
        pushUnique({ provider: 'ollama', model: tag }, true)
      }
    } catch {
      // Ollama offline or unreachable
    }
  } else if (primaryKey) {
    for (const m of SAME_PROVIDER_LLM_FALLBACKS[primaryProvider].slice(0, 4)) {
      pushUnique({ provider: primaryProvider, model: m, apiKey: primaryKey })
    }
  }

  // 2. Cross-provider cloud fallbacks that have API keys saved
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

    // 3. Local Ollama as last-resort offline fallback (quick localhost probe)
    if (primaryProvider !== 'ollama') {
      try {
        const tags = await fetchOllamaTags(settings.llm.ollamaBaseUrl, 500)
        if (tags.length > 0) {
          const preferredOllama = getConfiguredModel(store, 'ollama')
          if (tags.includes(preferredOllama)) {
            pushUnique({ provider: 'ollama', model: preferredOllama }, true)
          }
          const orderedTags = hasImages
            ? [
                ...tags.filter((t) => isVisionCompatible('ollama', t)),
                ...tags
              ]
            : tags
          if (orderedTags[0]) {
            pushUnique({ provider: 'ollama', model: orderedTags[0] }, true)
          }
        }
      } catch {
        // Local Ollama not running; skip immediately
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

export async function streamWithFailover(options: {
  store: LocalDataStore
  streamParams: Omit<LLMStreamParams, 'model' | 'apiKey' | 'baseUrl'>
  hasImages?: boolean
  maxAttempts?: number
  onResolved?: (info: LlmResolvedInfo) => void
}): Promise<LlmResolvedInfo> {
  const settings = options.store.getSettings()
  const { primary, ordered } = await buildLlmCandidates(
    options.store,
    Boolean(options.hasImages)
  )

  const maxAttempts = Math.min(options.maxAttempts ?? 6, ordered.length)
  const failedProvidersAuth = new Set<LLMProviderId>()
  const failures: string[] = []
  let firstFailureReason = ''

  let attempted = 0
  for (const candidate of ordered) {
    if (options.streamParams.signal?.aborted) {
      throw new Error('Request aborted')
    }
    if (failedProvidersAuth.has(candidate.provider)) {
      continue
    }
    if (attempted >= maxAttempts) {
      break
    }
    attempted++

    const cacheKey = `${candidate.provider}:${candidate.model}`
    const primaryKey = `${primary.provider}:${primary.model}`
    const switched = cacheKey !== primaryKey
    let emittedAny = false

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

    try {
      await streamFromProvider(candidate.provider, {
        ...options.streamParams,
        model: candidate.model,
        apiKey: candidate.apiKey,
        baseUrl: settings.llm.ollamaBaseUrl,
        onDelta: (chunk: string) => {
          if (!chunk) return
          if (!emittedAny) {
            emittedAny = true
            llmCooldowns.markSuccess(cacheKey)
            options.onResolved?.(resolvedInfo)
          }
          options.streamParams.onDelta(chunk)
        }
      })

      if (options.streamParams.signal?.aborted) {
        throw new Error('Request aborted')
      }

      if (!emittedAny) {
        throw new Error(`${candidate.provider}/${candidate.model} returned empty output.`)
      }

      return resolvedInfo
    } catch (err) {
      if (options.streamParams.signal?.aborted) {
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
    }
  }

  throw new Error(
    failures.length > 1
      ? `All fallback LLM models failed (${failures.slice(0, 3).join(' | ')})`
      : failures[0] || extractErrorMessage(new Error('No available LLM provider configured.'))
  )
}
