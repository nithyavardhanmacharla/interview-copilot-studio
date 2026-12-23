import { streamOpenAICompatible } from './openaiCompatible'
import type { LLMProvider, LLMStreamParams } from './types'

export const groqProvider: LLMProvider = {
  id: 'groq',
  async streamChat(params: LLMStreamParams): Promise<void> {
    const gptOss = params.model.startsWith('openai/gpt-oss-')
    await streamOpenAICompatible(
      {
        providerLabel: 'Groq',
        endpoint: 'https://api.groq.com/openai/v1/chat/completions',
        completionOptions: {
          temperature: params.temperature,
          // GPT-OSS counts reasoning toward the limit, even for the 8-token YES/NO check.
          max_completion_tokens: gptOss ? Math.max(params.maxTokens, 128) : params.maxTokens,
          ...(gptOss && { reasoning_effort: 'low', include_reasoning: false })
        }
      },
      params
    )
  }
}
