import { createCipheriv, randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import type { AppSettings, ContextDocument, InterviewSession } from '../../shared/types'
import type { StoredChunk } from '../services/rag/chunker'

export interface Vault {
  documents: ContextDocument[]
  ragChunks: StoredChunk[]
  sessions: InterviewSession[]
}

export interface StoreMetadata {
  settings: AppSettings
  windowBounds: { x?: number; y?: number; width: number; height: number }
  encryptedKeys: Record<string, string>
  encryptedKeyPools?: Record<string, string[]>
  sealedVaultKey?: string
}

export interface VaultWrite {
  metadata: StoreMetadata
  documents?: ContextDocument[]
  ragChunks?: StoredChunk[]
  sessionIds: string[]
  changedSessions: InterviewSession[]
}

// The worker only stages a file. Only the main thread may replace the active
// database, so an in-flight job cannot roll back a wipe or shutdown flush.
export function stageStore(path: string, key: Uint8Array, metadata: StoreMetadata, vault: Vault): void {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const { settings } = metadata
  const customHeaders: Record<string, string> = Object.create(null)
  const customApis = settings.llm.customApis.map((profile) => {
    if (profile.headersJson) customHeaders[profile.id] = profile.headersJson
    return { ...profile, headersJson: '' }
  })
  const content = JSON.stringify({ ...vault, customHeaders })
  const encryptedVault = {
    iv: iv.toString('base64'),
    data: cipher.update(content, 'utf8', 'base64') + cipher.final('base64'),
    tag: cipher.getAuthTag().toString('base64')
  }
  const body = JSON.stringify({
    ...metadata,
    settings: { ...settings, llm: { ...settings.llm, customApis } },
    encryptedVault
  })
  writeFileSync(path, body, { mode: 0o600, flush: true })
}
