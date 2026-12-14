import crypto from 'crypto'
import { app, ipcMain, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { DEFAULT_SETTINGS } from '../../shared/constants'
import type {
  ApiKeysPayload,
  ApiKeyStatus,
  AppSettings,
  ContextDocument,
  InterviewSession
} from '../../shared/types'
import { clearAllFailoverCooldowns } from '../services/failoverCache'
import type { StoredChunk } from '../services/rag/chunker'

interface WindowBounds {
  x?: number
  y?: number
  width: number
  height: number
}

interface EncryptedVaultBlob {
  iv: string
  tag: string
  data: string
}

interface SensitiveVault {
  documents: ContextDocument[]
  ragChunks: StoredChunk[]
  sessions: InterviewSession[]
}

interface PersistedDatabase {
  settings: AppSettings
  windowBounds: WindowBounds
  encryptedKeys: Record<string, string>
  sealedVaultKey?: string
  encryptedVault?: EncryptedVaultBlob
  documents: ContextDocument[]
  ragChunks: StoredChunk[]
  sessions: InterviewSession[]
}

const KEY_PROVIDERS: (keyof ApiKeysPayload)[] = [
  'gemini',
  'groq',
  'openai',
  'anthropic',
  'openrouter',
  'deepgram'
]

function mergeSettings(partial?: Partial<AppSettings>): AppSettings {
  return {
    audio: { ...DEFAULT_SETTINGS.audio, ...(partial?.audio ?? {}) },
    stt: { ...DEFAULT_SETTINGS.stt, ...(partial?.stt ?? {}) },
    llm: {
      ...DEFAULT_SETTINGS.llm,
      ...(partial?.llm ?? {}),
      models: {
        ...DEFAULT_SETTINGS.llm.models,
        ...(partial?.llm?.models ?? {})
      }
    },
    persona: { ...DEFAULT_SETTINGS.persona, ...(partial?.persona ?? {}) },
    overlay: { ...DEFAULT_SETTINGS.overlay, ...(partial?.overlay ?? {}) },
    hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...(partial?.hotkeys ?? {}) }
  }
}

export class LocalDataStore {
  private filePath: string
  private data: PersistedDatabase
  private vault: SensitiveVault
  private keyCache = new Map<string, string>()
  private cachedVaultKey: Buffer | null = null

  constructor() {
    const userDataDir = app.getPath('userData')
    mkdirSync(userDataDir, { recursive: true })
    this.filePath = join(userDataDir, 'studio-store.json')
    const loaded = this.loadFromDisk()
    this.data = loaded.db
    this.vault = loaded.vault

    if (loaded.needsEncryptionMigration && this.isEncryptionAvailable()) {
      this.saveToDisk()
    }
  }

  private getOrCreateVaultKey(): Buffer | null {
    if (this.cachedVaultKey) return this.cachedVaultKey
    if (!this.isEncryptionAvailable()) return null

    if (this.data.sealedVaultKey?.startsWith('safe:')) {
      try {
        const buf = Buffer.from(this.data.sealedVaultKey.slice(5), 'base64')
        const hex = safeStorage.decryptString(buf)
        const keyBuf = Buffer.from(hex, 'hex')
        if (keyBuf.length === 32) {
          this.cachedVaultKey = keyBuf
          return keyBuf
        }
      } catch (err) {
        console.error('[LocalDataStore] Failed to unseal vault key:', err)
      }
    }

    const freshKey = crypto.randomBytes(32)
    const sealed = safeStorage.encryptString(freshKey.toString('hex'))
    this.data.sealedVaultKey = `safe:${sealed.toString('base64')}`
    this.cachedVaultKey = freshKey
    return freshKey
  }

  private decryptVault(parsed: Partial<PersistedDatabase>): SensitiveVault | null {
    if (!parsed.encryptedVault || !parsed.sealedVaultKey?.startsWith('safe:')) {
      return null
    }
    if (!this.isEncryptionAvailable()) return null

    try {
      const keyBuf = Buffer.from(
        safeStorage.decryptString(Buffer.from(parsed.sealedVaultKey.slice(5), 'base64')),
        'hex'
      )
      if (keyBuf.length !== 32) return null
      this.cachedVaultKey = keyBuf

      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        keyBuf,
        Buffer.from(parsed.encryptedVault.iv, 'base64')
      )
      decipher.setAuthTag(Buffer.from(parsed.encryptedVault.tag, 'base64'))
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(parsed.encryptedVault.data, 'base64')),
        decipher.final()
      ]).toString('utf8')

      const decoded = JSON.parse(plaintext) as Partial<SensitiveVault>
      return {
        documents: Array.isArray(decoded.documents) ? decoded.documents : [],
        ragChunks: Array.isArray(decoded.ragChunks) ? decoded.ragChunks : [],
        sessions: Array.isArray(decoded.sessions) ? decoded.sessions : []
      }
    } catch (err) {
      console.error('[LocalDataStore] Failed to decrypt local vault:', err)
      return null
    }
  }

  private loadFromDisk(): {
    db: PersistedDatabase
    vault: SensitiveVault
    needsEncryptionMigration: boolean
  } {
    const emptyVault: SensitiveVault = { documents: [], ragChunks: [], sessions: [] }
    const fallbackDb: PersistedDatabase = {
      settings: mergeSettings(),
      windowBounds: { width: 520, height: 680 },
      encryptedKeys: {},
      documents: [],
      ragChunks: [],
      sessions: []
    }

    if (!existsSync(this.filePath)) {
      return { db: fallbackDb, vault: emptyVault, needsEncryptionMigration: false }
    }

    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedDatabase>
      const decryptedVault = this.decryptVault(parsed)

      const plainDocuments = Array.isArray(parsed.documents) ? parsed.documents : []
      const plainChunks = Array.isArray(parsed.ragChunks) ? parsed.ragChunks : []
      const plainSessions = Array.isArray(parsed.sessions) ? parsed.sessions : []
      const hasPlainData =
        plainDocuments.length > 0 || plainChunks.length > 0 || plainSessions.length > 0

      const vault: SensitiveVault = decryptedVault ?? {
        documents: plainDocuments,
        ragChunks: plainChunks,
        sessions: plainSessions
      }

      const db: PersistedDatabase = {
        settings: mergeSettings(parsed.settings),
        windowBounds: parsed.windowBounds ?? fallbackDb.windowBounds,
        encryptedKeys: parsed.encryptedKeys ?? {},
        sealedVaultKey: parsed.sealedVaultKey,
        encryptedVault: parsed.encryptedVault,
        documents: decryptedVault ? [] : plainDocuments,
        ragChunks: decryptedVault ? [] : plainChunks,
        sessions: decryptedVault ? [] : plainSessions
      }

      return {
        db,
        vault,
        needsEncryptionMigration: !decryptedVault && hasPlainData
      }
    } catch (err) {
      console.error('[LocalDataStore] Failed to parse store, using defaults:', err)
      return { db: fallbackDb, vault: emptyVault, needsEncryptionMigration: false }
    }
  }

  private saveToDisk(): void {
    const vaultKey = this.getOrCreateVaultKey()
    let diskDb: PersistedDatabase

    if (vaultKey) {
      const iv = crypto.randomBytes(12)
      const cipher = crypto.createCipheriv('aes-256-gcm', vaultKey, iv)
      const plaintext = Buffer.from(JSON.stringify(this.vault), 'utf8')
      const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
      const tag = cipher.getAuthTag()

      this.data.encryptedVault = {
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        data: ciphertext.toString('base64')
      }
      diskDb = {
        ...this.data,
        documents: [],
        ragChunks: [],
        sessions: []
      }
    } else {
      delete this.data.encryptedVault
      diskDb = {
        ...this.data,
        documents: this.vault.documents,
        ragChunks: this.vault.ragChunks,
        sessions: this.vault.sessions
      }
    }

    const tmpPath = `${this.filePath}.tmp`
    writeFileSync(tmpPath, JSON.stringify(diskDb, null, 2), 'utf8')
    renameSync(tmpPath, this.filePath)
  }

  getSettings(): AppSettings {
    return this.data.settings
  }

  updateSettings(next: AppSettings): AppSettings {
    this.data.settings = mergeSettings(next)
    this.saveToDisk()
    return this.data.settings
  }

  getWindowBounds(): WindowBounds {
    return this.data.windowBounds
  }

  setWindowBounds(bounds: WindowBounds): void {
    this.data.windowBounds = bounds
    this.saveToDisk()
  }

  isEncryptionAvailable(): boolean {
    try {
      return safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  }

  setApiKey(provider: keyof ApiKeysPayload, rawValue: string): void {
    const trimmed = rawValue.trim()
    this.keyCache.delete(provider)
    if (!trimmed) {
      delete this.data.encryptedKeys[provider]
      this.saveToDisk()
      return
    }

    if (this.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(trimmed)
      this.data.encryptedKeys[provider] = `safe:${encrypted.toString('base64')}`
    } else {
      const encoded = Buffer.from(trimmed, 'utf8').toString('base64')
      this.data.encryptedKeys[provider] = `plain:${encoded}`
    }
    this.keyCache.set(provider, trimmed)
    this.saveToDisk()
  }

  getApiKey(provider: keyof ApiKeysPayload): string {
    const cached = this.keyCache.get(provider)
    if (cached !== undefined) return cached

    const stored = this.data.encryptedKeys[provider]
    if (!stored) {
      this.keyCache.set(provider, '')
      return ''
    }

    try {
      let decoded = ''
      if (stored.startsWith('safe:')) {
        if (!this.isEncryptionAvailable()) return ''
        const buf = Buffer.from(stored.slice(5), 'base64')
        decoded = safeStorage.decryptString(buf)
      } else if (stored.startsWith('plain:')) {
        decoded = Buffer.from(stored.slice(6), 'base64').toString('utf8')
      }
      this.keyCache.set(provider, decoded)
      return decoded
    } catch (err) {
      console.error(`[LocalDataStore] Failed to decrypt ${provider} key:`, err)
      return ''
    }
  }

  getApiKeyStatuses(): ApiKeyStatus[] {
    const encryptionAvailable = this.isEncryptionAvailable()
    return KEY_PROVIDERS.map((provider) => {
      const val = this.getApiKey(provider)
      const maskedPreview =
        val.length > 8
          ? `${val.slice(0, 4)}••••${val.slice(-4)}`
          : val.length > 0
            ? '••••••••'
            : ''
      return {
        provider,
        configured: val.length > 0,
        maskedPreview,
        encryptionAvailable
      }
    })
  }

  getDocuments(): ContextDocument[] {
    return this.vault.documents
  }

  setDocumentsAndChunks(docs: ContextDocument[], chunks: StoredChunk[]): void {
    this.vault.documents = docs
    this.vault.ragChunks = chunks
    this.saveToDisk()
  }

  getRagChunks(): StoredChunk[] {
    return this.vault.ragChunks
  }

  getSessions(): InterviewSession[] {
    return this.vault.sessions
  }

  saveSession(session: InterviewSession): InterviewSession[] {
    if (this.data.settings.overlay.incognitoMode) {
      return this.vault.sessions
    }
    const idx = this.vault.sessions.findIndex((s) => s.id === session.id)
    if (idx >= 0) {
      this.vault.sessions[idx] = session
    } else {
      this.vault.sessions.unshift(session)
    }
    this.vault.sessions = this.vault.sessions.slice(0, 100)
    this.saveToDisk()
    return this.vault.sessions
  }

  deleteSession(sessionId: string): InterviewSession[] {
    this.vault.sessions = this.vault.sessions.filter((s) => s.id !== sessionId)
    this.saveToDisk()
    return this.vault.sessions
  }

  wipeAllLocalData(includeKeys = false): {
    docs: ContextDocument[]
    sessions: InterviewSession[]
    keyStatuses: ApiKeyStatus[]
  } {
    this.vault = { documents: [], ragChunks: [], sessions: [] }
    if (includeKeys) {
      this.data.encryptedKeys = {}
      this.keyCache.clear()
      delete this.data.sealedVaultKey
      this.cachedVaultKey = null
    }
    this.saveToDisk()
    return {
      docs: [],
      sessions: [],
      keyStatuses: this.getApiKeyStatuses()
    }
  }
}

export function registerStorageHandlers(
  store: LocalDataStore,
  onSettingsChanged: (settings: AppSettings) => void
): void {
  ipcMain.handle('storage:get-settings', () => store.getSettings())

  ipcMain.handle('storage:save-settings', (_ev, nextSettings: AppSettings) => {
    const saved = store.updateSettings(nextSettings)
    clearAllFailoverCooldowns()
    onSettingsChanged(saved)
    return saved
  })

  ipcMain.handle('storage:get-key-statuses', () => store.getApiKeyStatuses())

  ipcMain.handle(
    'storage:set-api-key',
    (_ev, payload: { provider: keyof ApiKeysPayload; value: string }) => {
      store.setApiKey(payload.provider, payload.value)
      clearAllFailoverCooldowns()
      return store.getApiKeyStatuses()
    }
  )

  ipcMain.handle('storage:get-sessions', () => store.getSessions())

  ipcMain.handle('storage:save-session', (_ev, session: InterviewSession) => {
    return store.saveSession(session)
  })

  ipcMain.handle('storage:delete-session', (_ev, sessionId: string) => {
    return store.deleteSession(sessionId)
  })

  ipcMain.handle('storage:wipe-all', (_ev, includeKeys = false) => {
    clearAllFailoverCooldowns()
    return store.wipeAllLocalData(Boolean(includeKeys))
  })
}
