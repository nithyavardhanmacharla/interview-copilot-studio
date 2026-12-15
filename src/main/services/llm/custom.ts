import type {
  CustomApiProfile,
  CustomApiProtocol,
  CustomApiTestResult
} from '../../../shared/types'
import { streamAnthropicCompatible } from './anthropic'
import { streamOpenAICompatible } from './openaiCompatible'
import type { LLMProvider, LLMStreamParams } from './types'

export function parseCustomHeadersJson(raw?: string): Record<string, string> {
  const trimmed = (raw || '').trim()
  if (!trimmed) return {}

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch (err) {
    throw new Error(
      `Invalid Custom Headers JSON: ${err instanceof Error ? err.message : String(err)}`
    )
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Custom Headers JSON must be a JSON object like {"x-api-key":"..."}')
  }

  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(parsed)) {
    const key = k.trim()
    if (!key) continue
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[key] = String(v)
    }
  }
  return out
}

export function resolveCustomEndpoint(rawUrl: string, protocol: CustomApiProtocol): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new Error('Custom API Base URL is empty. Add it in Settings -> Custom APIs.')
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Invalid Custom API URL: "${trimmed}"`)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Custom API URL must start with http:// or https://')
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '')

  if (protocol === 'anthropic-messages') {
    if (cleanPath.endsWith('/messages')) {
      parsed.pathname = cleanPath
      return parsed.toString()
    }
    if (/\/v\d+([a-z0-9-]*)?$/i.test(cleanPath)) {
      parsed.pathname = `${cleanPath}/messages`
      return parsed.toString()
    }
    parsed.pathname = `${cleanPath}/v1/messages`
    return parsed.toString()
  }

  // OpenAI-compatible Chat Completions endpoint normalization
  if (
    cleanPath.endsWith('/chat/completions') ||
    cleanPath.endsWith('/responses') ||
    cleanPath.endsWith('/messages')
  ) {
    parsed.pathname = cleanPath
    return parsed.toString()
  }
  if (
    cleanPath.endsWith('/openai') ||
    cleanPath.endsWith('/api') ||
    /\/v\d+([a-z0-9-]*)?$/i.test(cleanPath)
  ) {
    parsed.pathname = `${cleanPath}/chat/completions`
    return parsed.toString()
  }
  parsed.pathname = `${cleanPath}/v1/chat/completions`
  return parsed.toString()
}

export function resolveModelsDiscoveryUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    let cleanPath = parsed.pathname.replace(/\/+$/, '')
    if (cleanPath.endsWith('/chat/completions')) {
      cleanPath = cleanPath.slice(0, -'/chat/completions'.length)
    } else if (cleanPath.endsWith('/messages')) {
      cleanPath = cleanPath.slice(0, -'/messages'.length)
    }
    if (!cleanPath || cleanPath === '') {
      parsed.pathname = '/v1/models'
    } else {
      parsed.pathname = `${cleanPath}/models`
    }
    return parsed.toString()
  } catch {
    return ''
  }
}

export const customProvider: LLMProvider = {
  id: 'custom',
  async streamChat(params: LLMStreamParams): Promise<void> {
    const profile = params.customProfile
    const rawUrl = profile?.baseUrl || params.baseUrl || ''
    const protocol: CustomApiProtocol = profile?.protocol ?? 'openai-chat'
    const label = profile?.name?.trim() || 'Custom API'
    const endpoint = resolveCustomEndpoint(rawUrl, protocol)
    const extraHeaders = parseCustomHeadersJson(profile?.headersJson)
    const allowEmptyKey = profile ? !profile.needsKey : false

    if (protocol === 'anthropic-messages') {
      await streamAnthropicCompatible(
        {
          providerLabel: label,
          endpoint,
          allowEmptyKey,
          extraHeaders
        },
        params
      )
      return
    }

    await streamOpenAICompatible(
      {
        providerLabel: label,
        endpoint,
        allowEmptyKey,
        extraHeaders,
        isReasoningModel: (model) => /^(o[134]|gpt-5|gpt-6)/i.test(model.trim())
      },
      params
    )
  }
}

async function fetchModelsBestEffort(
  profile: CustomApiProfile,
  apiKey: string,
  extraHeaders: Record<string, string>
): Promise<string[]> {
  const modelsUrl = resolveModelsDiscoveryUrl(profile.baseUrl)
  if (!modelsUrl) return []

  try {
    const headers: Record<string, string> = {
      ...(profile.protocol === 'anthropic-messages'
        ? {
            'anthropic-version': '2023-06-01',
            ...(apiKey ? { 'x-api-key': apiKey } : {})
          }
        : apiKey
          ? { Authorization: `Bearer ${apiKey}` }
          : {}),
      ...extraHeaders
    }
    const resp = await fetch(modelsUrl, {
      headers,
      signal: AbortSignal.timeout(2500)
    })
    if (!resp.ok) return []
    const json = (await resp.json()) as { data?: Array<{ id?: string }> }
    if (!Array.isArray(json.data)) return []
    return json.data
      .map((item) => item?.id?.trim() || '')
      .filter(Boolean)
      .slice(0, 40)
  } catch {
    return []
  }
}

export async function testCustomApiConnection(
  profile: CustomApiProfile,
  apiKey: string
): Promise<CustomApiTestResult> {
  const startedAt = Date.now()
  try {
    const resolvedUrl = resolveCustomEndpoint(profile.baseUrl, profile.protocol)
    const extraHeaders = parseCustomHeadersJson(profile.headersJson)
    const cleanKey = apiKey.trim()

    if (profile.needsKey && !cleanKey) {
      return {
        ok: false,
        resolvedUrl,
        error: `API key is required for "${profile.name || 'Custom API'}".`
      }
    }

    const availableModels = await fetchModelsBestEffort(profile, cleanKey, extraHeaders)
    const modelToTest = profile.model.trim() || availableModels[0] || ''
    if (!modelToTest) {
      return {
        ok: false,
        resolvedUrl,
        availableModels,
        error: 'Model ID is required (no default model returned by /models).'
      }
    }

    let reply = ''
    await customProvider.streamChat({
      model: modelToTest,
      apiKey: cleanKey,
      customProfile: { ...profile, model: modelToTest },
      systemPrompt: 'Reply strictly with OK.',
      messages: [{ role: 'user', content: 'Say OK' }],
      temperature: 0,
      maxTokens: 16,
      signal: AbortSignal.timeout(10000),
      onDelta: (d) => {
        reply += d
      }
    })

    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      resolvedUrl,
      sampleReply: reply.trim().slice(0, 80) || 'OK',
      availableModels
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}
