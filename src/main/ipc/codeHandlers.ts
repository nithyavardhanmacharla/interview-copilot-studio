import { spawn } from 'child_process'
import { app, ipcMain } from 'electron'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CodeRunRequest, CodeRunResult } from '../../shared/types'

const RUN_TIMEOUT_MS = 3500
const MAX_OUTPUT_CHARS = 32_768

function normalizeLanguage(raw: string): 'python' | 'javascript' | 'typescript' | null {
  const clean = raw.trim().toLowerCase()
  if (clean === 'python' || clean === 'py' || clean === 'python3') return 'python'
  if (clean === 'javascript' || clean === 'js' || clean === 'node') return 'javascript'
  if (clean === 'typescript' || clean === 'ts') return 'typescript'
  return null
}

function executeProcess(
  command: string,
  args: string[],
  options: { cwd: string; stdin?: string; env: NodeJS.ProcessEnv; runtimeLabel: string }
): Promise<CodeRunResult> {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true
    })

    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGKILL')
      } catch {
        // ignore
      }
    }, RUN_TIMEOUT_MS)

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS) {
        stdout += chunk.toString('utf8').slice(0, MAX_OUTPUT_CHARS - stdout.length)
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS) {
        stderr += chunk.toString('utf8').slice(0, MAX_OUTPUT_CHARS - stderr.length)
      }
    })

    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(err)
    })

    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({
        ok: !timedOut && code === 0,
        stdout: stdout.trimEnd(),
        stderr: timedOut
          ? `${stderr.trimEnd()}\n[Execution timed out after ${RUN_TIMEOUT_MS}ms]`.trim()
          : stderr.trimEnd(),
        exitCode: code,
        timedOut,
        durationMs: Date.now() - started,
        runtimeUsed: options.runtimeLabel
      })
    })

    if (options.stdin) {
      child.stdin?.write(options.stdin)
    }
    child.stdin?.end()
  })
}

async function runSnippetLocally(req: CodeRunRequest): Promise<CodeRunResult> {
  const lang = normalizeLanguage(req.language)
  if (!lang) {
    return {
      ok: false,
      stdout: '',
      stderr: `Local dry-run supports Python, JavaScript, and TypeScript (got "${req.language}").`,
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      runtimeUsed: 'unsupported'
    }
  }

  const tempDir = mkdtempSync(join(app.getPath('temp'), 'adh-code-'))
  try {
    if (lang === 'python') {
      const scriptPath = join(tempDir, 'solution.py')
      writeFileSync(scriptPath, req.code, 'utf8')
      const env = { ...process.env, PYTHONIOENCODING: 'utf-8' }
      try {
        return await executeProcess('python', [scriptPath], {
          cwd: tempDir,
          stdin: req.stdin,
          env,
          runtimeLabel: 'python'
        })
      } catch (err) {
        const nodeErr = err as NodeJS.ErrnoException
        if (nodeErr.code === 'ENOENT' && process.platform === 'win32') {
          try {
            return await executeProcess('py', ['-3', scriptPath], {
              cwd: tempDir,
              stdin: req.stdin,
              env,
              runtimeLabel: 'py -3'
            })
          } catch (pyErr) {
            return {
              ok: false,
              stdout: '',
              stderr: `Python runtime not found in PATH (${pyErr instanceof Error ? pyErr.message : String(pyErr)}).`,
              exitCode: null,
              timedOut: false,
              durationMs: 0,
              runtimeUsed: 'python (missing)'
            }
          }
        }
        return {
          ok: false,
          stdout: '',
          stderr: `Python failed to launch: ${err instanceof Error ? err.message : String(err)}`,
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          runtimeUsed: 'python'
        }
      }
    }

    const ext = lang === 'typescript' ? 'ts' : 'js'
    const scriptPath = join(tempDir, `solution.${ext}`)
    writeFileSync(scriptPath, req.code, 'utf8')

    // Spawn Electron's bundled Node runtime safely with ELECTRON_RUN_AS_NODE=1
    return await executeProcess(process.execPath, [scriptPath], {
      cwd: tempDir,
      stdin: req.stdin,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      runtimeLabel: lang === 'typescript' ? 'Node TS (bundled)' : 'Node JS (bundled)'
    })
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch {
      // ignore cleanup error
    }
  }
}

export function registerCodeHandlers(): void {
  ipcMain.handle('code:run-snippet', async (_ev, req: CodeRunRequest): Promise<CodeRunResult> => {
    return runSnippetLocally(req)
  })
}
