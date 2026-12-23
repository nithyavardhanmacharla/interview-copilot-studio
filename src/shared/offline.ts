import type { AppSettings } from './types'
import { DEFAULT_SETTINGS } from './constants'

// Offline is a policy across both providers. Selecting Ollama on its own
// still supports installations that use a remote server or cloud speech.
export function enforceOfflineSettings(settings: AppSettings): AppSettings {
  if (!settings.llm.offline) return settings
  return {
    ...settings,
    llm: { ...settings.llm, provider: 'ollama' },
    stt: { ...settings.stt, provider: 'local-whisper' }
  }
}

export function enterOffline(settings: AppSettings): AppSettings {
  if (settings.llm.offline) return enforceOfflineSettings(settings)
  return enforceOfflineSettings({
    ...settings,
    llm: {
      ...settings.llm,
      offline: true,
      previousProviders: { llm: settings.llm.provider, stt: settings.stt.provider }
    }
  })
}

export function leaveOffline(settings: AppSettings): AppSettings {
  if (!settings.llm.offline) return settings
  const { previousProviders, ...llm } = settings.llm
  return {
    ...settings,
    llm: { ...llm, offline: false, provider: previousProviders?.llm ?? DEFAULT_SETTINGS.llm.provider },
    stt: { ...settings.stt, provider: previousProviders?.stt ?? DEFAULT_SETTINGS.stt.provider }
  }
}

export function isLoopbackUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username && !url.password &&
      (url.hostname === 'localhost' || url.hostname === '[::1]' ||
        /^127(?:\.\d{1,3}){3}$/.test(url.hostname))
    )
  } catch {
    return false
  }
}

export function requireLoopback(raw: string, service: string): void {
  if (!isLoopbackUrl(raw)) {
    throw new Error(`Offline mode requires a loopback URL for ${service}. Use localhost, 127.0.0.1 or [::1].`)
  }
}

export function isCloudModel(model: string): boolean {
  return /(?:^|[-:])cloud(?:[-:]|$)/i.test(model.trim())
}
