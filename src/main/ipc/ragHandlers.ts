import { BrowserWindow, dialog, ipcMain } from 'electron'
import { basename } from 'path'
import type { ContextDocument, DocumentKind } from '../../shared/types'
import { streamWithFailover } from '../services/llm/failover'
import type { ChatImageInput } from '../services/llm/types'
import { chunkDocument, type StoredChunk } from '../services/rag/chunker'
import { parseDocumentFromBuffer, parseDocumentFromPath } from '../services/rag/parser'
import { fetchOllamaEmbedding, retrieveTopChunks } from '../services/rag/retriever'
import type { LocalDataStore } from './storageHandlers'

async function extractTextViaVisionOcr(
  store: LocalDataStore,
  images: ChatImageInput[],
  filename: string,
  signal: AbortSignal
): Promise<string> {
  const settings = store.getSettings()
  let extracted = ''
  try {
    await streamWithFailover({
      store,
      hasImages: true,
      maxAttempts: 4,
      preferredModelOverride:
        settings.llm.provider === 'gemini' ? 'gemini-3.5-flash-lite' : undefined,
      ttftTimeoutMs: 15000,
      streamParams: {
        systemPrompt:
          'You are an accurate document OCR engine. Extract ALL visible text verbatim, preserving sections, bullet points, job titles, skills, and metrics. Output only the extracted plain text/Markdown with no commentary.',
        messages: [
          {
            role: 'user',
            content: `Extract all readable text from these document page(s) (${filename}).`,
            images
          }
        ],
        temperature: 0,
        maxTokens: 2500,
        geminiThinkingLevel: 'minimal',
        signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
        onDelta: (chunk) => {
          extracted += chunk
        }
      }
    })
  } catch (err) {
    throw new Error(
      `OCR required for image/scanned file "${filename}", but Vision OCR failed: ${err instanceof Error ? err.message : String(err)}`
    )
  }
  return extracted.trim()
}

async function resolveParsedDocumentText(
  store: LocalDataStore,
  parsed: { text: string; ocrImages?: ChatImageInput[] },
  label: string,
  signal: AbortSignal
): Promise<string> {
  signal.throwIfAborted()
  if (parsed.text.trim().length >= 80) {
    return parsed.text.trim()
  }
  if (parsed.ocrImages && parsed.ocrImages.length > 0) {
    const ocrText = await extractTextViaVisionOcr(store, parsed.ocrImages, label, signal)
    return [parsed.text.trim(), ocrText].filter(Boolean).join('\n\n').trim()
  }
  return parsed.text.trim()
}

async function maybeAttachOllamaEmbeddings(
  chunks: StoredChunk[],
  store: LocalDataStore,
  signal: AbortSignal
): Promise<StoredChunk[]> {
  const settings = store.getSettings()
  if (!settings.persona.useOllamaEmbeddings) return chunks

  const out: StoredChunk[] = []
  for (const chunk of chunks) {
    signal.throwIfAborted()
    const emb = await fetchOllamaEmbedding(
      settings.llm.ollamaBaseUrl,
      settings.persona.ollamaEmbeddingModel || 'nomic-embed-text',
      chunk.text,
      settings.llm.offline,
      signal
    )
    out.push(emb ? { ...chunk, embedding: emb } : chunk)
  }
  return out
}

async function addDocumentToStore(
  store: LocalDataStore,
  signal: AbortSignal,
  input: {
    name: string
    kind: DocumentKind
    text: string
    fileType: string
    sizeBytes: number
  }
): Promise<ContextDocument> {
  signal.throwIfAborted()
  const id = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const rawChunks = chunkDocument(id, input.name, input.kind, input.text)
  const chunks = await maybeAttachOllamaEmbeddings(rawChunks, store, signal)
  signal.throwIfAborted()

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
): () => void {
  let imports = new AbortController()
  ipcMain.handle('rag:list-docs', () => store.getDocuments())

  ipcMain.handle('rag:open-and-ingest-files', async (_ev, kind: DocumentKind) => {
    const { signal } = imports
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Select Resume, Job Description, Spreadsheet, or Image Documents',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Documents, Sheets & Images',
          extensions: [
            'pdf',
            'docx',
            'xlsx',
            'xls',
            'csv',
            'md',
            'txt',
            'png',
            'jpg',
            'jpeg',
            'webp'
          ]
        },
        { name: 'All Files', extensions: ['*'] }
      ]
    })

    if (result.canceled || result.filePaths.length === 0) {
      return { docs: store.getDocuments(), added: [] as ContextDocument[] }
    }

    const added: ContextDocument[] = []
    for (const filePath of result.filePaths) {
      signal.throwIfAborted()
      const fileLabel = basename(filePath)
      const parsed = await parseDocumentFromPath(filePath)
      const extractedText = await resolveParsedDocumentText(store, parsed, fileLabel, signal)
      if (!extractedText) {
        throw new Error(`No extractable text found in ${fileLabel}`)
      }
      const doc = await addDocumentToStore(store, signal, {
        name: fileLabel,
        kind,
        text: extractedText,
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
      const { signal } = imports
      const parsed = await parseDocumentFromBuffer(
        Buffer.from(payload.buffer),
        payload.name,
        payload.name
      )
      const extractedText = await resolveParsedDocumentText(store, parsed, payload.name, signal)
      if (!extractedText) {
        throw new Error(`No extractable text found in ${payload.name}`)
      }
      const doc = await addDocumentToStore(store, signal, {
        name: payload.name,
        kind: payload.kind,
        text: extractedText,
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
      const { signal } = imports
      const trimmed = payload.text.trim()
      if (!trimmed) {
        throw new Error('Cannot save empty document text.')
      }
      const doc = await addDocumentToStore(store, signal, {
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
          offline: settings.llm.offline,
          signal: imports.signal,
          baseUrl: settings.llm.ollamaBaseUrl,
          model: settings.persona.ollamaEmbeddingModel || 'nomic-embed-text'
        }
      )
    }
  )
  return () => {
    imports.abort()
    imports = new AbortController()
  }
}
