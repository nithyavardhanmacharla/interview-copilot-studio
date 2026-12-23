import { isCloudModel, requireLoopback } from '../../../shared/offline'
import type { LLMProvider, LLMStreamParams } from './types'

export async function fetchOllamaTags(
  baseUrl = 'http://localhost:11434',
  timeoutMs = 4000,
  offline = false
): Promise<string[]> {
  if (offline) requireLoopback(baseUrl, 'Ollama')
  const cleanBase = baseUrl.replace(/\/+$/, '')
  const resp = await fetch(`${cleanBase}/api/tags`, {
    method: 'GET',
    redirect: offline ? 'error' : 'follow',
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!resp.ok) {
    throw new Error(`Ollama /api/tags returned HTTP ${resp.status}`)
  }
  const data = (await resp.json()) as { models?: Array<{ name?: string }> }
  return (data.models ?? [])
    .map((m) => m.name)
    .filter((name): name is string =>
      typeof name === 'string' && name.length > 0 && !(offline && isCloudModel(name))
    )
}

export const ollamaProvider: LLMProvider = {
  id: 'ollama',
  async streamChat(params: LLMStreamParams): Promise<void> {
    const cleanBase = (params.baseUrl || 'http://localhost:11434').replace(/\/+$/, '')
    if (params.offline) {
      requireLoopback(cleanBase, 'Ollama')
      if (isCloudModel(params.model)) throw new Error('Choose a local Ollama model in Offline mode.')
    }

    const messages: Array<Record<string, unknown>> = [
      { role: 'system', content: params.systemPrompt }
    ]

    for (const msg of params.messages) {
      const entry: Record<string, unknown> = {
        role: msg.role,
        content: msg.content
      }
      if (msg.images && msg.images.length > 0 && msg.role === 'user') {
        entry.images = msg.images.map((img) => img.base64Data)
      }
      messages.push(entry)
    }

    const response = await fetch(`${cleanBase}/api/chat`, {
      method: 'POST',
      redirect: params.offline ? 'error' : 'follow',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: params.model,
        messages,
        stream: true,
        options: {
          temperature: params.temperature,
          num_predict: params.maxTokens
        }
      }),
      signal: params.signal
    })

    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText)
      throw new Error(`Ollama (${response.status}): ${errText.slice(0, 400)}`)
    }

    if (!response.body) {
      throw new Error('Ollama returned an empty response stream.')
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
        if (!line) continue
        try {
          const parsed = JSON.parse(line) as {
            message?: { content?: string }
            done?: boolean
            error?: string
          }
          if (parsed.error) {
            throw new Error(parsed.error)
          }
          if (parsed.message?.content) {
            params.onDelta(parsed.message.content)
          }
        } catch (err) {
          if (err instanceof SyntaxError) continue
          throw err
        }
      }
    }
  }
}
