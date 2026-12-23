import { randomUUID } from 'node:crypto'
import { renameSync, rmSync } from 'node:fs'
import type { Worker } from 'node:worker_threads'
import createVaultWorker from './vaultWorker?nodeWorker'
import { stageStore, type StoreMetadata, type Vault, type VaultWrite } from './vaultFile'

const BATCH_INTERVAL_MS = 250

// One writer per unlocked vault. Throttle rather than debounce so a steady
// stream of transcripts still reaches disk at regular intervals.
export class VaultWriter {
  private worker?: Worker
  private timer?: NodeJS.Timeout
  private busy = false
  private dirty = false
  private previous?: Vault

  constructor(
    private path: string,
    private key: Buffer,
    private metadata: StoreMetadata,
    private vault: Vault
  ) {}

  schedule(): void {
    this.dirty = true
    if (this.timer || this.busy) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.dispatch()
    }, BATCH_INTERVAL_MS)
  }

  private dispatch(): void {
    try {
      this.worker ??= this.startWorker()
      const previous = this.previous
      const { documents, ragChunks, sessions } = this.vault
      const known = new Set(previous?.sessions)
      const update: VaultWrite = {
        metadata: this.metadata,
        documents: previous?.documents === documents ? undefined : documents,
        ragChunks: previous?.ragChunks === ragChunks ? undefined : ragChunks,
        sessionIds: sessions.map((session) => session.id),
        changedSessions: sessions.filter((session) => !known.has(session))
      }
      this.worker.postMessage(update)
      this.previous = { documents, ragChunks, sessions }
      this.busy = true
      this.dirty = false
    } catch (error) {
      this.recover(error)
    }
  }

  private startWorker(): Worker {
    const path = `${this.path}.${randomUUID()}.tmp`
    const worker = createVaultWorker({ workerData: { path, key: this.key } })
    worker.on('message', () => {
      if (worker !== this.worker) return
      try {
        renameSync(path, this.path)
        this.busy = false
        if (this.dirty) this.schedule()
      } catch (error) {
        this.recover(error)
      }
    })
    worker.on('error', (error) => {
      if (worker === this.worker) this.recover(error)
    })
    worker.on('exit', (code) => {
      try {
        rmSync(path, { force: true })
      } catch (error) {
        console.error('[VaultWriter] Could not remove staged file', error)
      }
      if (worker === this.worker) this.recover(new Error(`Unexpected worker exit ${code}`))
    })
    worker.unref()
    return worker
  }

  private recover(error: unknown): void {
    console.error('[VaultWriter] Background save failed, retrying synchronously', error)
    try {
      this.flushSync()
    } catch (writeError) {
      // Keep dirty: the next change or quit will retry the complete snapshot.
      console.error('[VaultWriter] Could not persist the vault', writeError)
    }
  }

  // Electron will-quit does not wait for promises. Detach any ongoing job
  // first, then synchronously commit only if a snapshot is outstanding.
  flushSync(replacementKey?: Buffer): void {
    clearTimeout(this.timer)
    this.timer = undefined
    void this.worker?.terminate()
    this.worker = undefined
    this.previous = undefined
    if (replacementKey) {
      this.key.fill(0)
      this.key = replacementKey
      this.dirty = true
    }
    if (!this.busy && !this.dirty) return
    this.busy = false
    this.dirty = true
    const tmp = `${this.path}.tmp`
    stageStore(tmp, this.key, this.metadata, this.vault)
    renameSync(tmp, this.path)
    this.dirty = false
  }
}
