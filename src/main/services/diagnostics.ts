import { appendFileSync } from 'fs'
import { join } from 'path'

export function logMainDiagnostic(line: string): void {
  try {
    // Dynamic require avoids hard dependency when service modules run in standalone Node tests
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electronMod = require('electron') as typeof import('electron')
    const userData = electronMod?.app?.getPath?.('userData')
    if (!userData) return
    const logPath = join(userData, 'main-diagnostics.log')
    appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, 'utf8')
  } catch {
    // ignore logging failure
  }
}
