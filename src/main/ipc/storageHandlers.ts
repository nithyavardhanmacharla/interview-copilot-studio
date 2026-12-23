import crypto from 'crypto'
import { app, ipcMain, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { DEFAULT_SETTINGS, normalizeGroqModel } from '../../shared/constants'
import { enforceOfflineSettings, enterOffline } from '../../shared/offline'
import type { StoreMetadata, Vault } from './vaultFile'
import { VaultWriter } from './vaultWriter'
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

type WindowBounds = StoreMetadata['windowBounds']

interface DiskDatabase extends Partial<StoreMetadata>, Partial<Vault> {
  encryptedVault?: { iv: string; tag: string; data: string }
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
  mergedModels.groq = normalizeGroqModel(mergedModels.groq)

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

  return enforceOfflineSettings({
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
  })
}

export class LocalDataStore {
  private data: StoreMetadata = {
    settings: mergeSettings(),
    windowBounds: { width: 520, height: 680 },
    encryptedKeys: {},
    encryptedKeyPools: {}
  }
  private vault: Vault = { documents: [], ragChunks: [], sessions: [] }
  private poolCache = new Map<string, string[]>()
  private writer?: VaultWriter
  private readonly filePath: string

  constructor() {
    const userDataDir = app.getPath('userData')
    mkdirSync(userDataDir, { recursive: true })
    this.filePath = join(userDataDir, 'studio-store.json')
    try {
      this.openVault()
    } catch (error) {
      // Never treat an unreadable store as a new one. Window moves, settings
      // changes and session saves can continue in memory without touching it.
      this.writer = undefined
      console.error('[LocalDataStore] Vault unavailable. Changes will remain in memory.', error)
    }
  }

  private openVault(): void {
    const parsed: DiskDatabase = existsSync(this.filePath)
      ? JSON.parse(readFileSync(this.filePath, 'utf8'))
      : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid local database')
    }
    // Older versions represented the Offline preset solely by choosing Ollama.
    // Only migrate saved choices. New hybrid configurations set offline=false.
    const legacyOllama = parsed.settings?.llm?.provider === 'ollama' &&
      parsed.settings.llm.offline === undefined
    const settings = mergeSettings(parsed.settings)
    this.data = {
      settings: legacyOllama ? enterOffline(settings) : settings,
      windowBounds: parsed.windowBounds ?? this.data.windowBounds,
      encryptedKeys: parsed.encryptedKeys ?? {},
      encryptedKeyPools: parsed.encryptedKeyPools ?? {},
      sealedVaultKey: parsed.sealedVaultKey
    }
    if (!this.osEncryptionReady()) return

    const profiles = this.data.settings.llm.customApis
    let needsMigration = profiles.some((api) => api.headersJson)
    let key: Buffer
    if (parsed.encryptedVault !== undefined) {
      if (!parsed.sealedVaultKey?.startsWith('safe:')) throw new Error('Missing vault key')
      const sealed = Buffer.from(parsed.sealedVaultKey.slice(5), 'base64')
      key = Buffer.from(safeStorage.decryptString(sealed), 'hex')
      const { iv, tag, data } = parsed.encryptedVault
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), {
        authTagLength: 16
      })
      decipher.setAuthTag(Buffer.from(tag, 'base64'))
      const decoded = JSON.parse(
        decipher.update(data, 'base64', 'utf8') + decipher.final('utf8')
      ) as Vault & { customHeaders?: Record<string, string> }
      if (![decoded.documents, decoded.ragChunks, decoded.sessions].every(Array.isArray)) {
        throw new Error('Invalid vault structure')
      }
      for (const api of profiles) {
        const headers = decoded.customHeaders?.[api.id]
        if (typeof headers === 'string') api.headersJson = headers
      }
      this.vault = {
        documents: decoded.documents,
        ragChunks: decoded.ragChunks,
        sessions: decoded.sessions
      }
    } else {
      // Older builds could leave legacy plaintext arrays even alongside a
      // sealed key. A missing ciphertext without those arrays is ambiguous.
      if (parsed.sealedVaultKey && ![parsed.documents, parsed.ragChunks, parsed.sessions].every(Array.isArray)) {
        throw new Error('Missing encrypted vault')
      }
      this.vault = {
        documents: parsed.documents ?? [],
        ragChunks: parsed.ragChunks ?? [],
        sessions: parsed.sessions ?? []
      }
      if (!Object.values(this.vault).every(Array.isArray)) throw new Error('Invalid legacy vault')
      needsMigration ||= Object.values(this.vault).some((items) => items.length > 0)
      key = crypto.randomBytes(32)
      const sealed = safeStorage.encryptString(key.toString('hex'))
      this.data.sealedVaultKey = `safe:${sealed.toString('base64')}`
    }

    const migrateSecret = (secret: string): string => {
      if (!secret.startsWith('plain:')) return secret
      needsMigration = true
      return this.encryptSecretValue(Buffer.from(secret.slice(6), 'base64').toString('utf8'))
    }
    for (const [slot, secret] of Object.entries(this.data.encryptedKeys)) {
      this.data.encryptedKeys[slot] = migrateSecret(secret)
    }
    for (const [slot, pool] of Object.entries(this.data.encryptedKeyPools ?? {})) {
      this.data.encryptedKeyPools![slot] = pool.map(migrateSecret)
    }

    this.writer = new VaultWriter(this.filePath, key, this.data, this.vault)
    if (needsMigration) {
      this.writer.schedule()
      this.flushSync()
    }
  }

  flushSync(): void {
    this.writer?.flushSync()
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
    this.writer?.schedule()
    return this.data.settings
  }

  getWindowBounds(): WindowBounds {
    return this.data.windowBounds
  }

  setWindowBounds(bounds: WindowBounds): void {
    this.data.windowBounds = bounds
    this.writer?.schedule()
  }

  private osEncryptionReady(): boolean {
    try {
      return (
        safeStorage.isEncryptionAvailable() &&
        (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend?.() !== 'basic_text')
      )
    } catch {
      return false
    }
  }

  isEncryptionAvailable(): boolean {
    return Boolean(this.writer) && this.osEncryptionReady()
  }

  private encryptSecretValue(rawValue: string): string {
    const encrypted = safeStorage.encryptString(rawValue)
    return `safe:${encrypted.toString('base64')}`
  }

  private decryptSecretValue(stored: string, label: string): string {
    try {
      if (stored.startsWith('safe:')) {
        if (!this.isEncryptionAvailable()) return ''
        const buf = Buffer.from(stored.slice(5), 'base64')
        return safeStorage.decryptString(buf)
      }
      return ''
    } catch (err) {
      console.error(`[LocalDataStore] Failed to decrypt ${label} key:`, err)
      return ''
    }
  }

  private setSecretPool(slot: string, keys: string[]): void {
    const clean = parseKeyEntries(keys.join('\n'))
    if (!this.isEncryptionAvailable()) {
      this.poolCache.set(slot, clean)
      return
    }
    this.poolCache.delete(slot)
    if (!this.data.encryptedKeyPools) {
      this.data.encryptedKeyPools = {}
    }

    if (clean.length === 0) {
      delete this.data.encryptedKeys[slot]
      delete this.data.encryptedKeyPools[slot]
      this.poolCache.set(slot, [])
      this.writer?.schedule()
      return
    }

    const encryptedList = clean.map((k) => this.encryptSecretValue(k))
    this.data.encryptedKeyPools[slot] = encryptedList
    this.data.encryptedKeys[slot] = encryptedList[0]
    this.poolCache.set(slot, clean)
    this.writer?.schedule()
  }

  private getSecretPool(slot: string, forEdit = false): string[] {
    const cached = this.poolCache.get(slot)
    if (cached !== undefined) return cached

    const poolEntries = this.data.encryptedKeyPools?.[slot]
    const rawStoredList =
      Array.isArray(poolEntries) && poolEntries.length > 0
        ? poolEntries
        : this.data.encryptedKeys[slot]
          ? [this.data.encryptedKeys[slot]]
          : []

    const values = rawStoredList.map((s) => this.decryptSecretValue(s, slot))
    const decodedList = parseKeyEntries(values.join('\n'))
    if (values.every(Boolean)) {
      this.poolCache.set(slot, decodedList)
    } else if (forEdit && this.isEncryptionAvailable()) {
      // A temporary OS decryption failure must not silently truncate a pool
      // when the user adds or removes another key.
      throw new Error('Cannot edit a partially locked API key pool. Restore OS key access first.')
    }
    return decodedList
  }

  private addSecretPool(slot: string, rawInput: string): void {
    const incoming = parseKeyEntries(rawInput)
    if (incoming.length === 0) return
    const existing = this.getSecretPool(slot, true)
    this.setSecretPool(slot, [...existing, ...incoming])
  }

  private removeSecretPoolAt(slot: string, index: number): void {
    const existing = this.getSecretPool(slot, true)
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
    this.writer?.schedule()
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
    const sessions = this.vault.sessions.slice()
    const idx = sessions.findIndex((s) => s.id === session.id)
    if (idx >= 0) sessions[idx] = session
    else sessions.unshift(session)
    this.vault.sessions = sessions.slice(0, 100)
    this.writer?.schedule()
    return this.vault.sessions
  }

  deleteSession(sessionId: string): InterviewSession[] {
    this.vault.sessions = this.vault.sessions.filter((s) => s.id !== sessionId)
    this.writer?.schedule()
    return this.vault.sessions
  }

  wipeAllLocalData(includeKeys = false): {
    docs: ContextDocument[]
    sessions: InterviewSession[]
    keyStatuses: ApiKeyStatus[]
  } {
    if (!this.writer && existsSync(this.filePath)) {
      throw new Error('Cannot clear the locked database. Unlock OS storage and restart the app first.')
    }
    const replacementKey = includeKeys && this.isEncryptionAvailable()
      ? crypto.randomBytes(32)
      : undefined
    if (replacementKey) {
      this.data.sealedVaultKey = this.encryptSecretValue(replacementKey.toString('hex'))
    }
    this.vault.documents = []
    this.vault.ragChunks = []
    this.vault.sessions = []
    if (includeKeys) {
      this.data.encryptedKeys = {}
      this.data.encryptedKeyPools = {}
      this.poolCache.clear()
      for (const api of this.data.settings.llm.customApis) api.headersJson = ''
    }
    this.writer?.schedule()
    this.writer?.flushSync(replacementKey)
    return {
      docs: [],
      sessions: [],
      keyStatuses: this.getApiKeyStatuses()
    }
  }
}

export function registerStorageHandlers(
  store: LocalDataStore,
  onSettingsChanged: (settings: AppSettings) => void,
  onBeforeWipe?: () => void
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

  ipcMain.handle('storage:upsert-session', (_ev, session: InterviewSession) => {
    if (store.getSettings().overlay.incognitoMode) return false
    store.saveSession(session)
    return true
  })

  ipcMain.handle('storage:delete-session', (_ev, sessionId: string) => {
    return store.deleteSession(sessionId)
  })

  ipcMain.handle('storage:wipe-all', (_ev, includeKeys = false) => {
    onBeforeWipe?.()
    clearAllFailoverCooldowns()
    return {
      ...store.wipeAllLocalData(Boolean(includeKeys)),
      settings: store.getSettings(),
      customKeyStatuses: store.getCustomApiKeyStatuses()
    }
  })
}
