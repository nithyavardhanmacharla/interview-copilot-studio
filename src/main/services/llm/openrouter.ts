import { streamOpenAICompatible } from './openaiCompatible'
import type { LLMProvider, LLMStreamParams } from './types'

export const openrouterProvider: LLMProvider = {
  id: 'openrouter',
  async streamChat(params: LLMStreamParams): Promise<void> {
    await streamOpenAICompatible(
      {
        providerLabel: 'OpenRouter',
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        extraHeaders: {
          'HTTP-Referer': 'https://localhost',
          'X-Title': 'AudioDisplayHost'
        }
      },
      params
    )
  }
}
