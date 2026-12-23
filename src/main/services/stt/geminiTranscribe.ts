import { GoogleGenAI, ThinkingLevel } from '@google/genai'
import type { STTBatchProvider, STTUploadParams } from './types'

const sttClientCache = new Map<string, GoogleGenAI>()

export function clearGeminiTranscriptionClients(): void {
  sttClientCache.clear()
}

function getClient(apiKey: string): GoogleGenAI {
  let client = sttClientCache.get(apiKey)
  if (!client) {
    client = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: 'v1beta' }
    })
    sttClientCache.set(apiKey, client)
  }
  return client
}

function toBcp47Hint(lang?: string): string[] {
  const clean = (lang || '').trim()
  if (!clean || clean.toLowerCase() === 'auto') return []
  if (clean.includes('-')) return [clean]
  if (clean.toLowerCase() === 'en') return ['en-US']
  return [clean]
}

export const geminiTranscribeProvider: STTBatchProvider = {
  id: 'gemini-transcribe',
  async transcribe(params: STTUploadParams): Promise<string> {
    if (!params.apiKey) {
      throw new Error('Google Gemini API key is missing. Configure it in Settings.')
    }

    const ai = getClient(params.apiKey)
    const signal = params.signal
      ? AbortSignal.any([params.signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000)
    const modelId = params.model || 'gemini-3.5-transcribe'
    const base64Audio = Buffer.from(params.audioBytes).toString('base64')
    const mimeType = params.mimeType || 'audio/wav'
    const languageCodes = toBcp47Hint(params.language)

    const isDedicatedTranscribeModel =
      modelId.startsWith('gemini-transcribe-') || modelId.startsWith('gemini-3.5-transcribe')

    if (isDedicatedTranscribeModel) {
      const interaction = await ai.interactions.create({
        model: modelId,
        input: [
          {
            type: 'audio',
            data: base64Audio,
            mime_type: mimeType
          }
        ],
        generation_config:
          languageCodes.length > 0
            ? {
                transcription_config: {
                  language_codes: languageCodes
                }
              }
            : undefined
      }, { signal })

      const directText = (interaction.output_text ?? '').trim()
      if (directText) return directText

      const outputs = (
        interaction as {
          outputs?: Array<{ type?: string; text?: string }>
        }
      ).outputs
      if (Array.isArray(outputs)) {
        const joined = outputs
          .filter((o) => o?.type === 'text' && typeof o.text === 'string')
          .map((o) => o.text!.trim())
          .filter(Boolean)
          .join(' ')
          .trim()
        if (joined) return joined
      }
      return ''
    }

    // Only a subset of Gemini 3.x Flash/Lite models support ThinkingLevel.MINIMAL;
    // Gemini 4 and Gemini 3.8 Flash return an error on 'minimal' and require 'low'.
    const minimalThinkingModels = new Set([
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
      'gemini-flash-lite-latest'
    ])
    const thinkingLevel = minimalThinkingModels.has(modelId)
      ? ThinkingLevel.MINIMAL
      : ThinkingLevel.LOW
    const langHint =
      languageCodes.length > 0 ? ` Language hint: ${languageCodes.join(', ')}.` : ''

    const response = await ai.models.generateContent({
      model: modelId,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Transcribe the spoken speech in this audio verbatim with punctuation. Output ONLY the transcript text and nothing else.${langHint}`
            },
            {
              inlineData: {
                mimeType,
                data: base64Audio
              }
            }
          ]
        }
      ],
      config: {
        abortSignal: signal,
        maxOutputTokens: 1024,
        thinkingConfig: { thinkingLevel }
      }
    })

    return (response.text ?? '').trim()
  }
}
