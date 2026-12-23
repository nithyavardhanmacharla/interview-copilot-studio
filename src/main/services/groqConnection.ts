import type { LocalDataStore } from '../ipc/storageHandlers'

const IDLE_MS = 10_000
const FAILURE_BACKOFF_MS = 60_000

// Groq Whisper and chat share this origin and the main process fetch pool.
// One anonymous GET can establish DNS, TCP and TLS while speech is in progress.
// Do not issue keep-alives in the background or wait for this on the audio path.
export function createGroqWarmer(store: Pick<LocalDataStore, 'getSettings' | 'getApiKey'>) {
  let pending: AbortController | undefined
  let lastHint = -Infinity
  let retryAfter = -Infinity

  function cancel(): void {
    pending?.abort()
    pending = undefined
  }

  async function warm(): Promise<void> {
    const { llm, stt, audio } = store.getSettings()
    if (llm.offline || stt.provider !== 'groq-whisper' || audio.earlyTranscription === false ||
        (!audio.captureMicrophone && !audio.captureSystemAudio) || !store.getApiKey('groq')) return
    const now = Date.now()
    const idle = now - lastHint
    lastHint = now
    if (pending || idle < IDLE_MS || now < retryAfter) return

    const controller = new AbortController()
    pending = controller
    try {
      const response = await fetch('https://api.groq.com/', {
        method: 'GET',
        credentials: 'omit',
        redirect: 'manual',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2500)])
      })
      // Drain even a redirect/error response so fetch can reuse the socket.
      await response.arrayBuffer()
      if (response.status === 429 || response.status >= 500) {
        retryAfter = Date.now() + FAILURE_BACKOFF_MS
      }
    } catch {
      // Never penalize a real transcription or update provider fallback state.
      if (!controller.signal.aborted) retryAfter = Date.now() + FAILURE_BACKOFF_MS
    } finally {
      if (pending === controller) pending = undefined
    }
  }
  return { warm, cancel }
}
