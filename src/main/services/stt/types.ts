import type { SpeakerRole, STTProviderId } from '../../../shared/types'

export interface STTUploadParams {
  signal?: AbortSignal
  offline?: boolean
  audioBytes: Uint8Array
  mimeType: string
  language: string
  model: string
  apiKey?: string
  endpointUrl?: string
  speaker: SpeakerRole
}

export interface STTBatchProvider {
  id: STTProviderId
  transcribe: (params: STTUploadParams) => Promise<string>
}

export async function postMultipartTranscription(options: {
  signal?: AbortSignal
  offline?: boolean
  providerLabel: string
  endpoint: string
  apiKey?: string
  audioBytes: Uint8Array
  mimeType: string
  model: string
  language: string
}): Promise<string> {
  const form = new FormData()
  const ext = options.mimeType.includes('wav')
    ? 'wav'
    : options.mimeType.includes('ogg')
      ? 'ogg'
      : options.mimeType.includes('mp4')
        ? 'mp4'
        : 'webm'

  const blob = new Blob([Buffer.from(options.audioBytes)], {
    type: options.mimeType || 'audio/webm'
  })
  form.append('file', blob, `audio.${ext}`)
  if (options.model) {
    form.append('model', options.model)
  }
  const cleanLang = (options.language || '').trim()
  if (cleanLang && cleanLang.toLowerCase() !== 'auto') {
    form.append('language', cleanLang)
  }
  form.append('response_format', 'json')

  const headers: Record<string, string> = {}
  if (options.apiKey) {
    headers.Authorization = `Bearer ${options.apiKey}`
  }

  const resp = await fetch(options.endpoint, {
    method: 'POST',
    headers,
    body: form,
    redirect: options.offline ? 'error' : 'follow',
    signal: options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000)
  })

  if (!resp.ok) {
    const errText = await resp.text().catch(() => resp.statusText)
    throw new Error(`${options.providerLabel} STT (${resp.status}): ${errText.slice(0, 300)}`)
  }

  const data = (await resp.json()) as {
    text?: string
    segments?: Array<{ speaker?: string; text?: string }>
  }
  if (data.text) return data.text.trim()
  if (Array.isArray(data.segments)) {
    const distinctSpeakers = new Set(
      data.segments.map((s) => s.speaker?.trim()).filter(Boolean)
    )
    return data.segments
      .map((s) => {
        const txt = s.text?.trim() ?? ''
        if (!txt) return ''
        return distinctSpeakers.size > 1 && s.speaker
          ? `[${s.speaker}] ${txt}`
          : txt
      })
      .filter(Boolean)
      .join(' ')
      .trim()
  }
  return ''
}
