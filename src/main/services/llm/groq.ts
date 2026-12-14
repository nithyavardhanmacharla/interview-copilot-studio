import { streamOpenAICompatible } from './openaiCompatible'
import type { LLMProvider, LLMStreamParams } from './types'

export const groqProvider: LLMProvider = {
  id: 'groq',
  async streamChat(params: LLMStreamParams): Promise<void> {
    await streamOpenAICompatible(
      {
        providerLabel: 'Groq',
        endpoint: 'https://api.groq.com/openai/v1/chat/completions'
      },
      params
    )
  }
}
