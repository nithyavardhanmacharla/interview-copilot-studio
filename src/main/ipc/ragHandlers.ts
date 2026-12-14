import { BrowserWindow, dialog, ipcMain } from 'electron'
import { basename } from 'path'
import type { ContextDocument, DocumentKind } from '../../shared/types'
import { chunkDocument, type StoredChunk } from '../services/rag/chunker'
import { parseDocumentFromBuffer, parseDocumentFromPath } from '../services/rag/parser'
import { fetchOllamaEmbedding, retrieveTopChunks } from '../services/rag/retriever'
import type { LocalDataStore } from './storageHandlers'

async function maybeAttachOllamaEmbeddings(
  chunks: StoredChunk[],
  store: LocalDataStore
): Promise<StoredChunk[]> {
  const settings = store.getSettings()
  if (!settings.persona.useOllamaEmbeddings) return chunks

  const out: StoredChunk[] = []
  for (const chunk of chunks) {
    const emb = await fetchOllamaEmbedding(
      settings.llm.ollamaBaseUrl,
      settings.persona.ollamaEmbeddingModel || 'nomic-embed-text',
      chunk.text
    )
    out.push(emb ? { ...chunk, embedding: emb } : chunk)
  }
  return out
}

async function addDocumentToStore(
  store: LocalDataStore,
  input: {
    name: string
    kind: DocumentKind
    text: string
    fileType: string
    sizeBytes: number
  }
): Promise<ContextDocument> {
  const id = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const rawChunks = chunkDocument(id, input.name, input.kind, input.text)
  const chunks = await maybeAttachOllamaEmbeddings(rawChunks, store)

  const doc: ContextDocument = {
    id,
    name: input.name,
    kind: input.kind,
    fileType: input.fileType,
    sizeBytes: input.sizeBytes,
    charCount: input.text.length,
    chunkCount: chunks.length,
    createdAt: Date.now(),
    preview: input.text.slice(0, 260),
    fullText: input.text
  }

  const nextDocs = [...store.getDocuments(), doc]
  const nextChunks = [...store.getRagChunks(), ...chunks]
  store.setDocumentsAndChunks(nextDocs, nextChunks)
  return doc
}

export function registerRagHandlers(
  store: LocalDataStore,
  getMainWindow: () => BrowserWindow | null
): void {
  ipcMain.handle('rag:list-docs', () => store.getDocuments())

  ipcMain.handle('rag:open-and-ingest-files', async (_ev, kind: DocumentKind) => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Select Resume, Job Description, or Project Documents',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Documents', extensions: ['pdf', 'docx', 'md', 'txt'] },
        { name: 'All Files', extensions: ['*'] }
      ]
    })

    if (result.canceled || result.filePaths.length === 0) {
      return { docs: store.getDocuments(), added: [] as ContextDocument[] }
    }

    const added: ContextDocument[] = []
    for (const filePath of result.filePaths) {
      const parsed = await parseDocumentFromPath(filePath)
      if (!parsed.text.trim()) {
        throw new Error(`No extractable text found in ${basename(filePath)}`)
      }
      const doc = await addDocumentToStore(store, {
        name: basename(filePath),
        kind,
        text: parsed.text,
        fileType: parsed.fileType,
        sizeBytes: parsed.sizeBytes
      })
      added.push(doc)
    }

    return { docs: store.getDocuments(), added }
  })

  ipcMain.handle(
    'rag:ingest-buffer',
    async (
      _ev,
      payload: { name: string; kind: DocumentKind; buffer: ArrayBuffer }
    ) => {
      const parsed = await parseDocumentFromBuffer(
        Buffer.from(payload.buffer),
        payload.name,
        payload.name
      )
      if (!parsed.text.trim()) {
        throw new Error(`No extractable text found in ${payload.name}`)
      }
      const doc = await addDocumentToStore(store, {
        name: payload.name,
        kind: payload.kind,
        text: parsed.text,
        fileType: parsed.fileType,
        sizeBytes: parsed.sizeBytes
      })
      return { docs: store.getDocuments(), added: [doc] }
    }
  )

  ipcMain.handle(
    'rag:ingest-text',
    async (
      _ev,
      payload: { name: string; kind: DocumentKind; text: string }
    ) => {
      const trimmed = payload.text.trim()
      if (!trimmed) {
        throw new Error('Cannot save empty document text.')
      }
      const doc = await addDocumentToStore(store, {
        name: payload.name.trim() || `${payload.kind.toUpperCase()} Note`,
        kind: payload.kind,
        text: trimmed,
        fileType: 'text',
        sizeBytes: Buffer.byteLength(trimmed, 'utf8')
      })
      return { docs: store.getDocuments(), added: [doc] }
    }
  )

  ipcMain.handle('rag:delete-doc', (_ev, docId: string) => {
    const nextDocs = store.getDocuments().filter((d) => d.id !== docId)
    const nextChunks = store.getRagChunks().filter((c) => c.docId !== docId)
    store.setDocumentsAndChunks(nextDocs, nextChunks)
    return nextDocs
  })

  ipcMain.handle(
    'rag:retrieve',
    async (_ev, payload: { query: string; topK?: number }) => {
      const settings = store.getSettings()
      return retrieveTopChunks(
        payload.query,
        store.getRagChunks(),
        payload.topK ?? 5,
        {
          enabled: settings.persona.useOllamaEmbeddings,
          baseUrl: settings.llm.ollamaBaseUrl,
          model: settings.persona.ollamaEmbeddingModel || 'nomic-embed-text'
        }
      )
    }
  )
}
