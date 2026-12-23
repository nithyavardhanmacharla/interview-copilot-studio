import { ipcMain } from 'electron'
import createRunner from './snippetWorker?nodeWorker'
import type { CodeRunRequest, CodeRunResult } from '../../shared/types'

const RUN_TIMEOUT_MS = 3500
const MAX_INPUT_BYTES = 256 * 1024

function normalizeLanguage(raw: string): 'python' | 'javascript' | 'typescript' | null {
  const clean = raw.trim().toLowerCase()
  if (clean === 'python' || clean === 'py' || clean === 'python3') return 'python'
  if (clean === 'javascript' || clean === 'js' || clean === 'node') return 'javascript'
  if (clean === 'typescript' || clean === 'ts') return 'typescript'
  return null
}

export function registerCodeHandlers(): () => void {
  let cancel: (() => void) | undefined

  ipcMain.handle('code:run-snippet', (_ev, req: CodeRunRequest): Promise<CodeRunResult> => {
    const language = normalizeLanguage(req.language)
    if (!language) throw new Error('Choose Python, JavaScript or TypeScript.')
    if (Buffer.byteLength(req.code) + Buffer.byteLength(req.stdin ?? '') > MAX_INPUT_BYTES) {
      throw new Error('Code and input must fit within 256 KiB.')
    }
    if (cancel) throw new Error('A snippet is already running.')
    const runtimeUsed = language === 'python' ? 'Python 3.12 (WASI)' : 'QuickJS (WebAssembly)'
    const started = Date.now()
    return new Promise((resolve) => {
      const worker = createRunner({
        workerData: { language, code: req.code, stdin: req.stdin ?? '' },
        env: {},
        resourceLimits: { maxOldGenerationSizeMb: 96 }
      })
      const timer = setTimeout(() => finish({
        timedOut: true, stderr: 'Execution timed out after 3.5 seconds.'
      }), RUN_TIMEOUT_MS)
      const finish = (result: Partial<CodeRunResult>): void => {
        if (cancel !== abort) return
        cancel = undefined
        clearTimeout(timer)
        void worker.terminate()
        resolve({
          ok: false, stdout: '', stderr: '', timedOut: false, exitCode: null,
          ...result, runtimeUsed, durationMs: Date.now() - started
        })
      }
      const abort = (): void => finish({ stderr: 'Execution cancelled.' })
      cancel = abort
      worker.once('message', finish)
      worker.once('error', (err) => finish({ stderr: String(err) }))
      worker.once('exit', () => finish({ stderr: 'The isolated runtime stopped.' }))
    })
  })
  return () => cancel?.()
}
