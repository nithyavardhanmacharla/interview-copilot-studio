import type { CustomApiProfile, GeminiThinkingLevel } from '../../../shared/types'

export interface ChatImageInput {
  mimeType: string
  base64Data: string
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
  images?: ChatImageInput[]
}

export interface LLMStreamParams {
  model: string
  apiKey?: string
  baseUrl?: string
  offline?: boolean
  customProfile?: CustomApiProfile
  systemPrompt: string
  messages: ChatTurn[]
  temperature: number
  maxTokens: number
  geminiThinkingLevel?: GeminiThinkingLevel
  signal?: AbortSignal
  onDelta: (chunkText: string) => void
}

export interface LLMProvider {
  id: string
  streamChat: (params: LLMStreamParams) => Promise<void>
}

export function parseDataUrl(input: string): ChatImageInput {
  const match = input.match(/^data:([^;]+);base64,(.+)$/)
  if (match) {
    return {
      mimeType: match[1] || 'image/png',
      base64Data: match[2]
    }
  }
  return {
    mimeType: 'image/png',
    base64Data: input
  }
}
