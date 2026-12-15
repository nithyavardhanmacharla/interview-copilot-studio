import type { LLMProvider, LLMStreamParams } from './types'

export interface AnthropicCompatibleConfig {
  providerLabel: string
  endpoint: string
  allowEmptyKey?: boolean
  extraHeaders?: Record<string, string>
}

export async function streamAnthropicCompatible(
  config: AnthropicCompatibleConfig,
  params: LLMStreamParams
): Promise<void> {
  const apiKey = params.apiKey?.trim() || ''
  if (!apiKey && !config.allowEmptyKey) {
    throw new Error(`${config.providerLabel} API key is not configured. Add it in Settings.`)
  }

  const messages = params.messages.map((msg) => {
    if (msg.images && msg.images.length > 0 && msg.role === 'user') {
      const blocks: Array<Record<string, unknown>> = []
      for (const img of msg.images) {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: img.mimeType,
            data: img.base64Data
          }
        })
      }
      blocks.push({ type: 'text', text: msg.content })
      return { role: 'user', content: blocks }
    }
    return { role: msg.role, content: msg.content }
  })

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    ...(apiKey ? { 'x-api-key': apiKey } : {}),
    ...(config.extraHeaders ?? {})
  }

  const response = await fetch(config.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: params.model,
      system: params.systemPrompt,
      messages,
      max_tokens: params.maxTokens,
      temperature: params.temperature,
      stream: true
    }),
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
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue

      try {
        const parsed = JSON.parse(payload) as {
          type?: string
          delta?: { type?: string; text?: string }
          error?: { message?: string }
        }
        if (parsed.type === 'error' && parsed.error?.message) {
          throw new Error(parsed.error.message)
        }
        if (
          parsed.type === 'content_block_delta' &&
          parsed.delta?.type === 'text_delta' &&
          parsed.delta.text
        ) {
          params.onDelta(parsed.delta.text)
        }
      } catch (err) {
        if (err instanceof SyntaxError) continue
        throw err
      }
    }
  }
}

export const anthropicProvider: LLMProvider = {
  id: 'anthropic',
  async streamChat(params: LLMStreamParams): Promise<void> {
    await streamAnthropicCompatible(
      {
        providerLabel: 'Anthropic',
        endpoint: 'https://api.anthropic.com/v1/messages'
      },
      params
    )
  }
}
