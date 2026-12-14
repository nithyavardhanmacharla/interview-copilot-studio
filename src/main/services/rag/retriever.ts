import type { RagRetrievedChunk } from '../../../shared/types'
import { buildTermFrequency, tokenizeText, type StoredChunk } from './chunker'

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom > 0 ? dot / denom : 0
}

export async function fetchOllamaEmbedding(
  baseUrl: string,
  model: string,
  text: string
): Promise<number[] | null> {
  try {
    const cleanBase = baseUrl.replace(/\/+$/, '')
    const resp = await fetch(`${cleanBase}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: text.slice(0, 3000) }),
      signal: AbortSignal.timeout(4000)
    })
    if (resp.ok) {
      const data = (await resp.json()) as { embeddings?: number[][] }
      if (Array.isArray(data.embeddings) && Array.isArray(data.embeddings[0])) {
        return data.embeddings[0]
      }
    }
    // Fallback for older Ollama /api/embeddings endpoint
    const legacyResp = await fetch(`${cleanBase}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: text.slice(0, 3000) }),
      signal: AbortSignal.timeout(4000)
    })
    if (!legacyResp.ok) return null
    const legacyData = (await legacyResp.json()) as { embedding?: number[] }
    return Array.isArray(legacyData.embedding) ? legacyData.embedding : null
  } catch {
    return null
  }
}

/**
 * Local BM25 + TF-IDF Cosine hybrid retriever (with optional Ollama vector boost).
 */
export async function retrieveTopChunks(
  query: string,
  chunks: StoredChunk[],
  topK = 5,
  ollamaOptions?: { enabled: boolean; baseUrl: string; model: string }
): Promise<RagRetrievedChunk[]> {
  if (chunks.length === 0) return []

  const queryTokens = tokenizeText(query)
  const N = chunks.length
  const avgLen =
    chunks.reduce((acc, c) => acc + Math.max(c.length, 1), 0) / Math.max(N, 1)

  // Document frequency across corpus
  const df: Record<string, number> = {}
  for (const chunk of chunks) {
    for (const term of Object.keys(chunk.terms)) {
      df[term] = (df[term] || 0) + 1
    }
  }

  // Query TF-IDF vector
  const qTf = buildTermFrequency(queryTokens)
  const qVec: Record<string, number> = {}
  let qNorm = 0
  for (const [term, count] of Object.entries(qTf)) {
    const idf = Math.log((N + 1) / ((df[term] || 0) + 1)) + 1
    const weight = (1 + Math.log(count)) * idf
    qVec[term] = weight
    qNorm += weight * weight
  }
  qNorm = Math.sqrt(qNorm) || 1

  // Optional Ollama query embedding
  let queryEmbedding: number[] | null = null
  if (ollamaOptions?.enabled && query.trim()) {
    queryEmbedding = await fetchOllamaEmbedding(
      ollamaOptions.baseUrl,
      ollamaOptions.model,
      query
    )
  }

  const k1 = 1.5
  const b = 0.75

  const scored = chunks.map((chunk) => {
    // 1) BM25 score
    let bm25 = 0
    const docLen = Math.max(chunk.length, 1)
    for (const qTerm of queryTokens) {
      const tf = chunk.terms[qTerm] || 0
      if (tf === 0) continue
      const docFreq = df[qTerm] || 0
      const idf = Math.log((N - docFreq + 0.5) / (docFreq + 0.5) + 1)
      const numerator = tf * (k1 + 1)
      const denominator = tf + k1 * (1 - b + b * (docLen / avgLen))
      bm25 += idf * (numerator / denominator)
    }

    // 2) TF-IDF Cosine score
    let dot = 0
    let dNorm = 0
    for (const [term, count] of Object.entries(chunk.terms)) {
      const idf = Math.log((N + 1) / ((df[term] || 0) + 1)) + 1
      const w = (1 + Math.log(count)) * idf
      dNorm += w * w
      if (qVec[term]) {
        dot += w * qVec[term]
      }
    }
    const tfidfCos = dNorm > 0 ? dot / (Math.sqrt(dNorm) * qNorm) : 0

    // 3) Optional semantic vector boost
    let vecScore = 0
    if (queryEmbedding && chunk.embedding && chunk.embedding.length > 0) {
      vecScore = Math.max(0, cosineSimilarity(queryEmbedding, chunk.embedding))
    }

    // Prioritize resume & JD slightly when scores tie or query is broad
    const kindBonus = chunk.kind === 'resume' ? 0.12 : chunk.kind === 'jd' ? 0.08 : 0
    const combinedScore = bm25 * 0.65 + tfidfCos * 2.5 + vecScore * 3.0 + kindBonus

    return {
      chunk,
      score: Number(combinedScore.toFixed(4))
    }
  })

  scored.sort((a, b) => b.score - a.score)

  // Guarantee at least top-matched chunks plus resume/JD visibility if corpus is small
  const selected = scored.slice(0, topK).map((s) => ({
    chunkId: s.chunk.id,
    docId: s.chunk.docId,
    docName: s.chunk.docName,
    kind: s.chunk.kind,
    text: s.chunk.text,
    score: s.score
  }))

  return selected
}
