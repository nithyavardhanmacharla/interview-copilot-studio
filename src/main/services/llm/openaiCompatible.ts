import type { LLMStreamParams } from './types'

interface OpenAICompatibleConfig {
  providerLabel: string
  endpoint: string
  allowEmptyKey?: boolean
  extraHeaders?: Record<string, string>
  completionOptions?: {
    max_completion_tokens: number
    temperature: number
    reasoning_effort?: string
    include_reasoning?: boolean
  }
  isReasoningModel?: (model: string) => boolean
  resolveReasoningEffort?: (model: string, params: LLMStreamParams) => string | undefined
}

export async function streamOpenAICompatible(
  config: OpenAICompatibleConfig,
  params: LLMStreamParams
): Promise<void> {
  const apiKey = params.apiKey?.trim() || ''
  if (!apiKey && !config.allowEmptyKey) {
    throw new Error(`${config.providerLabel} API key is not configured. Add it in Settings.`)
  }

  const formattedMessages: Array<Record<string, unknown>> = [
    { role: 'system', content: params.systemPrompt }
  ]

  for (const msg of params.messages) {
    if (msg.images && msg.images.length > 0 && msg.role === 'user') {
      const parts: Array<Record<string, unknown>> = [{ type: 'text', text: msg.content }]
      for (const img of msg.images) {
        parts.push({
          type: 'image_url',
          image_url: {
            url: `data:${img.mimeType};base64,${img.base64Data}`
          }
        })
      }
      formattedMessages.push({ role: 'user', content: parts })
    } else {
      formattedMessages.push({ role: msg.role, content: msg.content })
    }
  }

  const reasoning = config.isReasoningModel ? config.isReasoningModel(params.model) : false
  const body: Record<string, unknown> = {
    model: params.model,
    messages: formattedMessages,
    stream: true
  }

  if (config.completionOptions) {
    Object.assign(body, config.completionOptions)
  } else if (reasoning) {
    const effort = config.resolveReasoningEffort?.(params.model, params)
    body.max_completion_tokens =
      effort && effort !== 'none' && effort !== 'minimal'
        ? Math.max(params.maxTokens, 4096)
        : params.maxTokens
    if (effort) {
      body.reasoning_effort = effort
    }
  } else {
    body.temperature = params.temperature
    body.max_tokens = params.maxTokens
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...(config.extraHeaders ?? {})
  }

  const response = await fetch(config.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: params.signal
  })

  if (!response.ok) {
    const errText = await response.text().catch(() => response.statusText)
    throw new Error(`${config.providerLabel} (${response.status}): ${errText.slice(0, 400)}`)
  }

  if (!response.body) {
    throw new Error(`${config.providerLabel} returned an empty response stream.`)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''

    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line || !line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') return

      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string } }>
          error?: { message?: string }
        }
        if (parsed.error?.message) {
          throw new Error(parsed.error.message)
        }
        const delta = parsed.choices?.[0]?.delta?.content
        if (delta) {
          params.onDelta(delta)
        }
      } catch (err) {
        if (err instanceof SyntaxError) continue
        throw err
      }
    }
  }
}
