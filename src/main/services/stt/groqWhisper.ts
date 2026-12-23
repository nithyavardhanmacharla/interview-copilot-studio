import { postMultipartTranscription, type STTBatchProvider, type STTUploadParams } from './types'

export const groqWhisperProvider: STTBatchProvider = {
  id: 'groq-whisper',
  async transcribe(params: STTUploadParams): Promise<string> {
    if (!params.apiKey) {
      throw new Error('Groq API key is missing. Configure it in Settings.')
    }
    return postMultipartTranscription({
      signal: params.signal,
      providerLabel: 'Groq Whisper',
      endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions',
      apiKey: params.apiKey,
      audioBytes: params.audioBytes,
      mimeType: params.mimeType,
      model: params.model || 'whisper-large-v3-turbo',
      language: params.language
    })
  }
}
