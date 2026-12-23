import {
  GoogleGenAI,
  ThinkingLevel,
  type Content,
  type GenerateContentConfig,
  type Part
} from '@google/genai'
import type { GeminiThinkingLevel } from '../../../shared/types'
import type { LLMProvider, LLMStreamParams } from './types'

const clientCache = new Map<string, GoogleGenAI>()

export function clearGeminiClients(): void {
  clientCache.clear()
}

function getClient(apiKey: string): GoogleGenAI {
  let client = clientCache.get(apiKey)
  if (!client) {
    // Disable SDK-level multi-attempt exponential backoff (default 5 attempts up to 60s)
    // so failover.ts can switch immediately on transient 429/503/high-demand responses.
    client = new GoogleGenAI({
      apiKey,
      httpOptions: {
        retryOptions: {
          attempts: 1
        }
      }
    })
    clientCache.set(apiKey, client)
  }
  return client
}

function supportsMinimalThinking(model: string): boolean {
  return (
    model.startsWith('gemini-3.6') ||
    model.startsWith('gemini-3.5-flash-lite') ||
    model.startsWith('gemini-3.1-flash-lite') ||
    model.startsWith('gemini-3-flash-preview')
  )
}

function supportsThinkingLevel(model: string): boolean {
  return (
    model.startsWith('gemini-4') ||
    model.startsWith('gemini-3') ||
    model === 'gemini-flash-latest' ||
    model === 'gemini-pro-latest'
  )
}

function shouldOmitSamplingParams(model: string): boolean {
  return (
    model.startsWith('gemini-4') ||
    model.startsWith('gemini-3.6') ||
    model.startsWith('gemini-3.7') ||
    model.startsWith('gemini-3.8') ||
    model.startsWith('gemini-3.5') ||
    model.startsWith('gemini-3.1')
  )
}

function resolveThinkingLevel(
  model: string,
  requested?: GeminiThinkingLevel
): ThinkingLevel | undefined {
  if (!supportsThinkingLevel(model)) return undefined

  const level = requested ?? 'low'
  const supportsXHigh =
    model.startsWith('gemini-4-hydrogen') || model.startsWith('gemini-4-neon')

  switch (level) {
    case 'minimal':
      return supportsMinimalThinking(model) ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW
    case 'low':
      return ThinkingLevel.LOW
    case 'medium':
      return ThinkingLevel.MEDIUM
    case 'high':
      return ThinkingLevel.HIGH
    case 'xhigh':
      return supportsXHigh ? ThinkingLevel.XHIGH : ThinkingLevel.HIGH
    default:
      return ThinkingLevel.LOW
  }
}

export const geminiProvider: LLMProvider = {
  id: 'gemini',
  async streamChat(params: LLMStreamParams): Promise<void> {
    if (!params.apiKey) {
      throw new Error('Google Gemini API key is not configured. Add it in Settings.')
    }

    const ai = getClient(params.apiKey)
    const modelId = params.model || 'gemini-4-hydrogen'

    const contents: Content[] = params.messages.map((msg) => {
      const parts: Part[] = [{ text: msg.content }]
      if (msg.images && msg.images.length > 0 && msg.role === 'user') {
        for (const img of msg.images) {
          parts.push({
            inlineData: {
              mimeType: img.mimeType,
              data: img.base64Data
            }
          })
        }
      }
      return {
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts
      }
    })

    const thinkingLevel = resolveThinkingLevel(modelId, params.geminiThinkingLevel)
    const isLowThinking =
      thinkingLevel === ThinkingLevel.MINIMAL || thinkingLevel === ThinkingLevel.LOW

    const config: GenerateContentConfig = {
      systemInstruction: params.systemPrompt,
      maxOutputTokens: thinkingLevel
        ? Math.max(params.maxTokens, isLowThinking ? 4096 : 8192)
        : params.maxTokens,
      abortSignal: params.signal
    }

    if (!shouldOmitSamplingParams(modelId)) {
      config.temperature = params.temperature
    }

    if (thinkingLevel) {
      config.thinkingConfig = { thinkingLevel }
    } else if (modelId.startsWith('gemini-2.5') && params.geminiThinkingLevel === 'minimal') {
      config.thinkingConfig = { thinkingBudget: 0 }
    }

    const responseStream = await ai.models.generateContentStream({
      model: modelId,
      contents,
      config
    })

    for await (const chunk of responseStream) {
      if (params.signal?.aborted) break
      const text = chunk.text
      if (text) {
        params.onDelta(text)
      }
    }
  }
}
