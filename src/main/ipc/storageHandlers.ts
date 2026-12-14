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

interface PersistedDatabase {
  settings: AppSettings
  windowBounds: WindowBounds
  encryptedKeys: Record<string, string> // base64 encrypted or fallback prefix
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
  private keyCache = new Map<string, string>()

  constructor() {
    const userDataDir = app.getPath('userData')
    mkdirSync(userDataDir, { recursive: true })
    this.filePath = join(userDataDir, 'studio-store.json')
    this.data = this.loadFromDisk()
  }

  private loadFromDisk(): PersistedDatabase {
    const fallback: PersistedDatabase = {
      settings: mergeSettings(),
      windowBounds: { width: 520, height: 680 },
      encryptedKeys: {},
      documents: [],
      ragChunks: [],
      sessions: []
    }

    if (!existsSync(this.filePath)) {
      return fallback
    }

    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedDatabase>
      return {
        settings: mergeSettings(parsed.settings),
        windowBounds: parsed.windowBounds ?? fallback.windowBounds,
        encryptedKeys: parsed.encryptedKeys ?? {},
        documents: Array.isArray(parsed.documents) ? parsed.documents : [],
        ragChunks: Array.isArray(parsed.ragChunks) ? parsed.ragChunks : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : []
      }
    } catch (err) {
      console.error('[LocalDataStore] Failed to parse store, using defaults:', err)
      return fallback
    }
  }

  private saveToDisk(): void {
    const tmpPath = `${this.filePath}.tmp`
    writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf8')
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
      // Fallback warning surfaced to UI via encryptionAvailable: false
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
    return this.data.documents
  }

  setDocumentsAndChunks(docs: ContextDocument[], chunks: StoredChunk[]): void {
    this.data.documents = docs
    this.data.ragChunks = chunks
    this.saveToDisk()
  }

  getRagChunks(): StoredChunk[] {
    return this.data.ragChunks
  }

  getSessions(): InterviewSession[] {
    return this.data.sessions
  }

  saveSession(session: InterviewSession): InterviewSession[] {
    const idx = this.data.sessions.findIndex((s) => s.id === session.id)
    if (idx >= 0) {
      this.data.sessions[idx] = session
    } else {
      this.data.sessions.unshift(session)
    }
    this.data.sessions = this.data.sessions.slice(0, 100)
    this.saveToDisk()
    return this.data.sessions
  }

  deleteSession(sessionId: string): InterviewSession[] {
    this.data.sessions = this.data.sessions.filter((s) => s.id !== sessionId)
    this.saveToDisk()
    return this.data.sessions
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
}
