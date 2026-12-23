import { app, ipcMain } from 'electron'
import { requireLoopback } from '../../shared/offline'
import type { OfflineReadinessResult, UpdateCheckResult } from '../../shared/types'
import { fetchOllamaTags } from '../services/llm/ollama'
import type { LocalDataStore } from './storageHandlers'

const GITHUB_RELEASE_API =
  'https://api.github.com/repos/nithyavardhanmacharla/interview-copilot-studio/releases/latest'

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0
    const vb = pb[i] ?? 0
    if (va > vb) return 1
    if (va < vb) return -1
  }
  return 0
}

export function registerAppHandlers(store: LocalDataStore): void {
  ipcMain.handle('app:check-updates', async (): Promise<UpdateCheckResult> => {
    const currentVersion = app.getVersion() || '1.0.0'
    if (store.getSettings().llm.offline) {
      return { currentVersion, updateAvailable: false, error: 'Leave Offline mode to check for updates.' }
    }
    try {
      const resp = await fetch(GITHUB_RELEASE_API, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `AudioDisplayHost/${currentVersion}`
        },
        signal: AbortSignal.timeout(4500)
      })
      if (!resp.ok) {
        return {
          currentVersion,
          updateAvailable: false,
          error: `GitHub returned HTTP ${resp.status}`
        }
      }
      const data = (await resp.json()) as {
        tag_name?: string
        html_url?: string
        body?: string
      }
      const latestVersion = (data.tag_name || '').replace(/^v/i, '').trim()
      if (!latestVersion) {
        return { currentVersion, updateAvailable: false }
      }
      return {
        currentVersion,
        latestVersion,
        updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
        releaseUrl:
          data.html_url ||
          'https://github.com/nithyavardhanmacharla/interview-copilot-studio/releases',
        releaseNotes: data.body?.slice(0, 600)
      }
    } catch (err) {
      return {
        currentVersion,
        updateAvailable: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  })

  ipcMain.handle(
    'app:check-offline-readiness',
    async (): Promise<OfflineReadinessResult> => {
      const settings = store.getSettings()
      const ollamaBaseUrl = settings.llm.ollamaBaseUrl || 'http://localhost:11434'
      const whisperUrl =
        settings.stt.localWhisperUrl || 'http://localhost:8000/v1/audio/transcriptions'

      const ollamaCheck = (async () => {
        try {
          const models = await fetchOllamaTags(ollamaBaseUrl, 1500, settings.llm.offline)
          const visionModels = models.filter((m) =>
            /(vl|vision|llava|minicpm|gemma3)/i.test(m)
          )
          const embeddingModels = models.filter((m) =>
            /(embed|nomic|bge|mxbai|snowflake)/i.test(m)
          )
          return {
            reachable: true,
            baseUrl: ollamaBaseUrl,
            models,
            visionModels,
            embeddingModels
          }
        } catch (err) {
          return {
            reachable: false,
            baseUrl: ollamaBaseUrl,
            models: [],
            visionModels: [],
            embeddingModels: [],
            error: err instanceof Error ? err.message : 'Not reachable'
          }
        }
      })()

      const whisperCheck = (async () => {
        try {
          if (settings.llm.offline) requireLoopback(whisperUrl, 'Whisper')
          const parsedUrl = new URL(whisperUrl)
          const healthUrl = `${parsedUrl.origin}/health`
          const resp = await fetch(healthUrl, {
            method: 'GET',
            redirect: settings.llm.offline ? 'error' : 'follow',
            signal: AbortSignal.timeout(1500)
          }).catch(() =>
            fetch(parsedUrl.origin, {
              method: 'GET',
              redirect: settings.llm.offline ? 'error' : 'follow',
              signal: AbortSignal.timeout(1500)
            })
          )
          return {
            reachable: true,
            url: whisperUrl,
            statusCode: resp.status
          }
        } catch (err) {
          return {
            reachable: false,
            url: whisperUrl,
            error: err instanceof Error ? err.message : 'Not reachable'
          }
        }
      })()

      return {
        ollama: await ollamaCheck,
        localWhisper: await whisperCheck
      }
    }
  )
}
