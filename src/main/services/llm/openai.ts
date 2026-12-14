import { streamOpenAICompatible } from './openaiCompatible'
import type { LLMProvider, LLMStreamParams } from './types'

export const openaiProvider: LLMProvider = {
  id: 'openai',
  async streamChat(params: LLMStreamParams): Promise<void> {
    await streamOpenAICompatible(
      {
        providerLabel: 'OpenAI',
        endpoint: 'https://api.openai.com/v1/chat/completions',
        isReasoningModel: (model) => /^o[134]/.test(model.trim())
      },
      params
    )
  }
}
