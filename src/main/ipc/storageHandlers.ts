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
  CustomApiKeyStatus,
  CustomApiProfile,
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
  encryptedKeyPools?: Record<string, string[]>
  sealedVaultKey?: string
  encryptedVault?: EncryptedVaultBlob
  documents: ContextDocument[]
  ragChunks: StoredChunk[]
  sessions: InterviewSession[]
}

function parseKeyEntries(raw: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of raw.split(/[\r\n,;]+/)) {
    const trimmed = part.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

const KEY_PROVIDERS: (keyof ApiKeysPayload)[] = [
  'gemini',
  'groq',
  'openai',
  'anthropic',
  'openrouter',
  'deepgram',
  'customStt'
]

const LEGACY_SPOKEN_TONE =
  'Concise, natural, first-person spoken cadence. Avoid robotic corporate buzzwords.'

const DEPRECATED_OPENAI_HEAVY_MODELS = new Set([
  'gpt-4o',
  'gpt-4.1',
  'o3',
  'o3-pro',
  'o1',
  'gpt-5',
  'gpt-5-pro',
  'gpt-5.2-chat-latest'
])

const DEPRECATED_OPENAI_LIGHT_MODELS = new Set([
  'gpt-4o-mini',
  'gpt-4.1-mini',
  'o3-mini',
  'o1-mini',
  'gpt-5-mini',
  'gpt-5-nano',
  'gpt-5.4-nano'
])

const DEPRECATED_OPENAI_STT_MODELS = new Set([
  'whisper-1',
  'gpt-4o-transcribe',
  'gpt-4o-mini-transcribe',
  'gpt-4o-transcribe-diarize'
])

function migrateOpenAiLlmModel(model?: string): string | undefined {
  if (!model) return model
  const normalized = model.trim()
  if (DEPRECATED_OPENAI_HEAVY_MODELS.has(normalized)) return 'gpt-6.2-sol'
  if (DEPRECATED_OPENAI_LIGHT_MODELS.has(normalized)) return 'gpt-6-luna'
  return model
}

function mergeSettings(partial?: Partial<AppSettings>): AppSettings {
  const personaInput = { ...(partial?.persona ?? {}) }
  if (personaInput.toneInstructions === LEGACY_SPOKEN_TONE) {
    personaInput.toneInstructions = DEFAULT_SETTINGS.persona.toneInstructions
  }
  if (
    personaInput.languageSimplicity !== 'simple-spoken' &&
    personaInput.languageSimplicity !== 'balanced' &&
    personaInput.languageSimplicity !== 'deep-technical'
  ) {
    personaInput.languageSimplicity = DEFAULT_SETTINGS.persona.languageSimplicity
  }
  const llmInput = { ...(partial?.llm ?? {}) }
  if (llmInput.maxTokens === 1100) {
    llmInput.maxTokens = DEFAULT_SETTINGS.llm.maxTokens
  }
  if (llmInput.openrouterCustomModel === 'openai/gpt-4o-mini') {
    llmInput.openrouterCustomModel = 'openai/gpt-6-luna'
  }
  const mergedModels = {
    ...DEFAULT_SETTINGS.llm.models,
    ...(partial?.llm?.models ?? {})
  }
  mergedModels.openai = migrateOpenAiLlmModel(mergedModels.openai) || DEFAULT_SETTINGS.llm.models.openai

  const audioInput = { ...(partial?.audio ?? {}) }
  if (audioInput.maxChunkDurationMs === 8000) {
    audioInput.maxChunkDurationMs = DEFAULT_SETTINGS.audio.maxChunkDurationMs
  }
  if (audioInput.silenceDurationMs === 950) {
    audioInput.silenceDurationMs = DEFAULT_SETTINGS.audio.silenceDurationMs
  }

  const sttInput = { ...(partial?.stt ?? {}) }
  if (sttInput.openaiModel && DEPRECATED_OPENAI_STT_MODELS.has(sttInput.openaiModel.trim())) {
    sttInput.openaiModel = DEFAULT_SETTINGS.stt.openaiModel
  }
  if (sttInput.geminiTranscribeModel?.trim() === 'gemini-transcribe-1') {
    sttInput.geminiTranscribeModel = DEFAULT_SETTINGS.stt.geminiTranscribeModel
  }
  if (sttInput.geminiLiveModel?.trim() === 'gemini-transcribe-live-1') {
    sttInput.geminiLiveModel = DEFAULT_SETTINGS.stt.geminiLiveModel
  }

  const rawCustomApis = Array.isArray(partial?.llm?.customApis) ? partial.llm.customApis : []
  const seenCustomIds = new Set<string>()
  const sanitizedCustomApis: CustomApiProfile[] = []
  for (const item of rawCustomApis) {
    if (!item || typeof item !== 'object') continue
    const id = String(item.id || '').trim()
    if (!id || seenCustomIds.has(id)) continue
    seenCustomIds.add(id)
    sanitizedCustomApis.push({
      id,
      name: String(item.name || 'Custom API').trim() || 'Custom API',
      protocol: item.protocol === 'anthropic-messages' ? 'anthropic-messages' : 'openai-chat',
      baseUrl: String(item.baseUrl || '').trim(),
      model: String(item.model || '').trim(),
      supportsVision: Boolean(item.supportsVision),
      needsKey: item.needsKey !== false,
      headersJson: typeof item.headersJson === 'string' ? item.headersJson.trim() : ''
    })
  }

  let activeCustomApiId = String(partial?.llm?.activeCustomApiId || '').trim()
  if (!sanitizedCustomApis.some((a) => a.id === activeCustomApiId)) {
    activeCustomApiId = sanitizedCustomApis[0]?.id ?? ''
  }

  return {
    audio: { ...DEFAULT_SETTINGS.audio, ...audioInput },
    stt: { ...DEFAULT_SETTINGS.stt, ...sttInput },
    llm: {
      ...DEFAULT_SETTINGS.llm,
      ...llmInput,
      models: mergedModels,
      customApis: sanitizedCustomApis,
      activeCustomApiId
    },
    persona: { ...DEFAULT_SETTINGS.persona, ...personaInput },
    overlay: { ...DEFAULT_SETTINGS.overlay, ...(partial?.overlay ?? {}) },
    hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...(partial?.hotkeys ?? {}) }
  }
}

export class LocalDataStore {
  private filePath: string
  private data: PersistedDatabase
  private vault: SensitiveVault
  private poolCache = new Map<string, string[]>()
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
      encryptedKeyPools: {},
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
        encryptedKeyPools: parsed.encryptedKeyPools ?? {},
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
    const validCustomSlots = new Set(
      this.data.settings.llm.customApis.map((api) => `custom:${api.id}`)
    )
    for (const slot of Object.keys(this.data.encryptedKeys)) {
      if (slot.startsWith('custom:') && !validCustomSlots.has(slot)) {
        delete this.data.encryptedKeys[slot]
        this.poolCache.delete(slot)
      }
    }
    if (this.data.encryptedKeyPools) {
      for (const slot of Object.keys(this.data.encryptedKeyPools)) {
        if (slot.startsWith('custom:') && !validCustomSlots.has(slot)) {
          delete this.data.encryptedKeyPools[slot]
          this.poolCache.delete(slot)
        }
      }
    }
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

  private encryptSecretValue(rawValue: string): string {
    if (this.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(rawValue)
      return `safe:${encrypted.toString('base64')}`
    }
    const encoded = Buffer.from(rawValue, 'utf8').toString('base64')
    return `plain:${encoded}`
  }

  private decryptSecretValue(stored: string, label: string): string {
    try {
      if (stored.startsWith('safe:')) {
        if (!this.isEncryptionAvailable()) return ''
        const buf = Buffer.from(stored.slice(5), 'base64')
        return safeStorage.decryptString(buf)
      }
      if (stored.startsWith('plain:')) {
        return Buffer.from(stored.slice(6), 'base64').toString('utf8')
      }
      return ''
    } catch (err) {
      console.error(`[LocalDataStore] Failed to decrypt ${label} key:`, err)
      return ''
    }
  }

  private setSecretPool(slot: string, keys: string[]): void {
    const clean = parseKeyEntries(keys.join('\n'))
    this.poolCache.delete(slot)
    if (!this.data.encryptedKeyPools) {
      this.data.encryptedKeyPools = {}
    }

    if (clean.length === 0) {
      delete this.data.encryptedKeys[slot]
      delete this.data.encryptedKeyPools[slot]
      this.poolCache.set(slot, [])
      this.saveToDisk()
      return
    }

    const encryptedList = clean.map((k) => this.encryptSecretValue(k))
    this.data.encryptedKeyPools[slot] = encryptedList
    this.data.encryptedKeys[slot] = encryptedList[0]
    this.poolCache.set(slot, clean)
    this.saveToDisk()
  }

  private getSecretPool(slot: string): string[] {
    const cached = this.poolCache.get(slot)
    if (cached !== undefined) return cached

    const poolEntries = this.data.encryptedKeyPools?.[slot]
    const rawStoredList =
      Array.isArray(poolEntries) && poolEntries.length > 0
        ? poolEntries
        : this.data.encryptedKeys[slot]
          ? [this.data.encryptedKeys[slot]]
          : []

    const decodedList = parseKeyEntries(
      rawStoredList
        .map((s) => this.decryptSecretValue(s, slot))
        .filter(Boolean)
        .join('\n')
    )
    this.poolCache.set(slot, decodedList)
    return decodedList
  }

  private addSecretPool(slot: string, rawInput: string): void {
    const incoming = parseKeyEntries(rawInput)
    if (incoming.length === 0) return
    const existing = this.getSecretPool(slot)
    this.setSecretPool(slot, [...existing, ...incoming])
  }

  private removeSecretPoolAt(slot: string, index: number): void {
    const existing = this.getSecretPool(slot)
    if (index < 0 || index >= existing.length) return
    const next = existing.filter((_, idx) => idx !== index)
    this.setSecretPool(slot, next)
  }

  private maskSecret(val: string): string {
    if (val.length > 8) return `${val.slice(0, 4)}••••${val.slice(-4)}`
    if (val.length > 0) return '••••••••'
    return ''
  }

  setApiKey(provider: keyof ApiKeysPayload, rawValue: string): void {
    this.setSecretPool(provider, parseKeyEntries(rawValue))
  }

  addApiKey(provider: keyof ApiKeysPayload, rawValue: string): void {
    this.addSecretPool(provider, rawValue)
  }

  removeApiKey(provider: keyof ApiKeysPayload, index: number): void {
    this.removeSecretPoolAt(provider, index)
  }

  getApiKeys(provider: keyof ApiKeysPayload): string[] {
    return this.getSecretPool(provider)
  }

  getApiKey(provider: keyof ApiKeysPayload): string {
    return this.getApiKeys(provider)[0] ?? ''
  }

  setCustomApiKey(profileId: string, rawValue: string): void {
    const id = profileId.trim()
    if (!id) return
    this.setSecretPool(`custom:${id}`, parseKeyEntries(rawValue))
  }

  addCustomApiKey(profileId: string, rawValue: string): void {
    const id = profileId.trim()
    if (!id) return
    this.addSecretPool(`custom:${id}`, rawValue)
  }

  removeCustomApiKey(profileId: string, index: number): void {
    const id = profileId.trim()
    if (!id) return
    this.removeSecretPoolAt(`custom:${id}`, index)
  }

  getCustomApiKeys(profileId: string): string[] {
    const id = profileId.trim()
    if (!id) return []
    return this.getSecretPool(`custom:${id}`)
  }

  getCustomApiKey(profileId: string): string {
    return this.getCustomApiKeys(profileId)[0] ?? ''
  }

  getApiKeyStatuses(): ApiKeyStatus[] {
    const encryptionAvailable = this.isEncryptionAvailable()
    return KEY_PROVIDERS.map((provider) => {
      const vals = this.getApiKeys(provider)
      const previews = vals.map((val, index) => ({
        index,
        maskedPreview: this.maskSecret(val)
      }))
      return {
        provider,
        configured: vals.length > 0,
        maskedPreview: previews[0]?.maskedPreview ?? '',
        encryptionAvailable,
        keyCount: vals.length,
        keys: previews
      }
    })
  }

  getCustomApiKeyStatuses(): CustomApiKeyStatus[] {
    const encryptionAvailable = this.isEncryptionAvailable()
    return this.data.settings.llm.customApis.map((api) => {
      const vals = this.getCustomApiKeys(api.id)
      const previews = vals.map((val, index) => ({
        index,
        maskedPreview: this.maskSecret(val)
      }))
      return {
        id: api.id,
        configured: vals.length > 0,
        maskedPreview: previews[0]?.maskedPreview ?? '',
        encryptionAvailable,
        keyCount: vals.length,
        keys: previews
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
      this.data.encryptedKeyPools = {}
      this.poolCache.clear()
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

  ipcMain.handle(
    'storage:add-api-key',
    (_ev, payload: { provider: keyof ApiKeysPayload; value: string }) => {
      store.addApiKey(payload.provider, payload.value)
      clearAllFailoverCooldowns()
      return store.getApiKeyStatuses()
    }
  )

  ipcMain.handle(
    'storage:remove-api-key',
    (_ev, payload: { provider: keyof ApiKeysPayload; index: number }) => {
      store.removeApiKey(payload.provider, payload.index)
      clearAllFailoverCooldowns()
      return store.getApiKeyStatuses()
    }
  )

  ipcMain.handle('storage:get-custom-key-statuses', () => store.getCustomApiKeyStatuses())

  ipcMain.handle(
    'storage:set-custom-key',
    (_ev, payload: { id: string; value: string }) => {
      store.setCustomApiKey(payload.id, payload.value)
      clearAllFailoverCooldowns()
      return store.getCustomApiKeyStatuses()
    }
  )

  ipcMain.handle(
    'storage:add-custom-key',
    (_ev, payload: { id: string; value: string }) => {
      store.addCustomApiKey(payload.id, payload.value)
      clearAllFailoverCooldowns()
      return store.getCustomApiKeyStatuses()
    }
  )

  ipcMain.handle(
    'storage:remove-custom-key',
    (_ev, payload: { id: string; index: number }) => {
      store.removeCustomApiKey(payload.id, payload.index)
      clearAllFailoverCooldowns()
      return store.getCustomApiKeyStatuses()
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
