import { postMultipartTranscription, type STTBatchProvider, type STTUploadParams } from './types'

export const openaiWhisperProvider: STTBatchProvider = {
  id: 'openai-whisper',
  async transcribe(params: STTUploadParams): Promise<string> {
    if (!params.apiKey) {
      throw new Error('OpenAI API key is missing. Configure it in Settings.')
    }
    return postMultipartTranscription({
      signal: params.signal,
      providerLabel: 'OpenAI Whisper',
      endpoint: 'https://api.openai.com/v1/audio/transcriptions',
      apiKey: params.apiKey,
      audioBytes: params.audioBytes,
      mimeType: params.mimeType,
      model: params.model || 'gpt-transcribe',
      language: params.language
    })
  }
}
