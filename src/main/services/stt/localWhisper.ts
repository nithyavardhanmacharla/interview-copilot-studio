import { postMultipartTranscription, type STTBatchProvider, type STTUploadParams } from './types'

export const localWhisperProvider: STTBatchProvider = {
  id: 'local-whisper',
  async transcribe(params: STTUploadParams): Promise<string> {
    const endpoint =
      params.endpointUrl?.trim() || 'http://localhost:8000/v1/audio/transcriptions'
    return postMultipartTranscription({
      signal: params.signal,
      offline: params.offline,
      providerLabel: 'Custom / Local Whisper',
      endpoint,
      apiKey: params.apiKey,
      audioBytes: params.audioBytes,
      mimeType: params.mimeType,
      model: params.model || 'Systran/faster-whisper-small',
      language: params.language
    })
  }
}
