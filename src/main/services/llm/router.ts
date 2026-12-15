import type { LLMProviderId } from '../../../shared/types'
import { anthropicProvider } from './anthropic'
import { customProvider } from './custom'
import { geminiProvider } from './gemini'
import { groqProvider } from './groq'
import { ollamaProvider } from './ollama'
import { openaiProvider } from './openai'
import { openrouterProvider } from './openrouter'
import type { LLMProvider, LLMStreamParams } from './types'

const PROVIDERS: Record<LLMProviderId, LLMProvider> = {
  gemini: geminiProvider,
  groq: groqProvider,
  openai: openaiProvider,
  anthropic: anthropicProvider,
  openrouter: openrouterProvider,
  ollama: ollamaProvider,
  custom: customProvider
}

export async function streamFromProvider(
  providerId: LLMProviderId,
  params: LLMStreamParams
): Promise<void> {
  const provider = PROVIDERS[providerId]
  if (!provider) {
    throw new Error(`Unsupported LLM provider: ${providerId}`)
  }
  await provider.streamChat(params)
}
