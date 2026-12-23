import type { RagRetrievedChunk } from '../../../shared/types'
import { isCloudModel, requireLoopback } from '../../../shared/offline'
import { buildTermFrequency, tokenizeText, type StoredChunk } from './chunker'

const INTERVIEW_SYNONYMS: Record<string, string[]> = {
  cache: ['redis', 'memcached', 'cdn', 'in-memory', 'caching'],
  redis: ['cache', 'caching', 'in-memory'],
  latency: ['performance', 'speed', 'fast', 'throughput', 'p99', 'ttft'],
  performance: ['latency', 'optimization', 'throughput', 'speed', 'profiling'],
  database: ['sql', 'postgres', 'postgresql', 'mysql', 'nosql', 'dynamodb', 'mongodb', 'db'],
  db: ['database', 'sql', 'postgres', 'nosql'],
  sql: ['database', 'postgres', 'mysql', 'query', 'index', 'join'],
  scaling: ['scale', 'sharding', 'partitioning', 'replication', 'load', 'balancer', 'horizontal'],
  scale: ['scaling', 'sharding', 'partitioning', 'throughput', 'distributed'],
  distributed: ['microservices', 'kafka', 'consensus', 'replication', 'sharding'],
  auth: ['authentication', 'authorization', 'oauth', 'jwt', 'rbac', 'sso', 'security'],
  security: ['auth', 'encryption', 'oauth', 'jwt', 'rbac', 'tls'],
  queue: ['kafka', 'rabbitmq', 'sqs', 'async', 'worker', 'pub', 'sub'],
  kafka: ['queue', 'streaming', 'event', 'async', 'pubsub'],
  kubernetes: ['k8s', 'docker', 'container', 'helm', 'pod'],
  k8s: ['kubernetes', 'docker', 'container'],
  docker: ['container', 'kubernetes', 'deployment'],
  conflict: ['disagreement', 'disagreed', 'stakeholder', 'tradeoff', 'compromise', 'challenge'],
  leadership: ['led', 'mentor', 'mentored', 'owned', 'ownership', 'architected'],
  outage: ['incident', 'postmortem', 'rollback', 'monitoring', 'debug', 'alerting'],
  incident: ['outage', 'postmortem', 'debug', 'debugging', 'reliability'],
  api: ['rest', 'graphql', 'grpc', 'endpoint', 'gateway', 'backend'],
  react: ['frontend', 'ui', 'typescript', 'hooks', 'component', 'render'],
  testing: ['unit', 'integration', 'e2e', 'ci', 'cd', 'qa']
}

function stemToken(token: string): string {
  if (token.length <= 4) return token
  if (token.endsWith('ies')) return `${token.slice(0, -3)}y`
  if (token.endsWith('ing')) return token.slice(0, -3)
  if (token.endsWith('ed')) return token.slice(0, -2)
  if (token.endsWith('es')) return token.slice(0, -2)
  if (token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1)
  return token
}

function expandQueryTokens(tokens: string[]): {
  primary: string[]
  expandedWeights: Record<string, number>
  bigrams: string[]
} {
  const expandedWeights: Record<string, number> = Object.create(null)
  const addWeight = (term: string, weight: number): void => {
    if (!term || term.length < 2) return
    expandedWeights[term] = Math.max(expandedWeights[term] || 0, weight)
  }

  for (const tok of tokens) {
    addWeight(tok, 1.0)
    const stemmed = stemToken(tok)
    if (stemmed !== tok) {
      addWeight(stemmed, 0.85)
    }
    const synonyms = INTERVIEW_SYNONYMS[tok] ?? INTERVIEW_SYNONYMS[stemmed]
    if (Array.isArray(synonyms)) {
      for (const syn of synonyms) {
        addWeight(syn, 0.6)
      }
    }
  }

  const bigrams: string[] = []
  for (let i = 0; i < tokens.length - 1; i++) {
    bigrams.push(`${tokens[i]} ${tokens[i + 1]}`)
  }

  return { primary: tokens, expandedWeights, bigrams }
}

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
  text: string,
  offline = false,
  signal?: AbortSignal
): Promise<number[] | null> {
  try {
    if (offline) {
      requireLoopback(baseUrl, 'Ollama embeddings')
      if (isCloudModel(model)) return null
    }
    const cleanBase = baseUrl.replace(/\/+$/, '')
    const request = {
      method: 'POST',
      redirect: offline ? 'error' : 'follow',
      headers: { 'Content-Type': 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(1200)]) : AbortSignal.timeout(1200)
    } as const
    const resp = await fetch(`${cleanBase}/api/embed`, {
      ...request,
      body: JSON.stringify({ model, input: text.slice(0, 3000) })
    })
    if (resp.ok) {
      const data = (await resp.json()) as { embeddings?: number[][] }
      if (Array.isArray(data.embeddings) && Array.isArray(data.embeddings[0])) {
        return data.embeddings[0]
      }
      return null
    }
    if (resp.status !== 404) {
      return null
    }
    // Fallback for older Ollama /api/embeddings endpoint
    const legacyResp = await fetch(`${cleanBase}/api/embeddings`, {
      ...request,
      body: JSON.stringify({ model, prompt: text.slice(0, 3000) })
    })
    if (!legacyResp.ok) return null
    const legacyData = (await legacyResp.json()) as { embedding?: number[] }
    return Array.isArray(legacyData.embedding) ? legacyData.embedding : null
  } catch {
    signal?.throwIfAborted()
    return null
  }
}

interface Posting {
  index: number
  bm25: number
  tfidf: number
}

// The store replaces the array on import, delete and wipe. A weak key lets
// obsolete indexes and their contents be collected with the replaced corpus.
const corpusIndexes = new WeakMap<StoredChunk[], ReturnType<typeof buildIndex>>()

function buildIndex(chunks: StoredChunk[]) {
  const N = chunks.length
  const avgLen = chunks.reduce((sum, c) => sum + Math.max(c.length, 1), 0) / N
  const df: Record<string, number> = Object.create(null)
  for (const chunk of chunks) {
    for (const term of Object.keys(chunk.terms)) {
      df[term] = (df[term] || 0) + 1
    }
  }

  const postings = new Map<string, Posting[]>()
  const k1 = 1.5
  const b = 0.75
  const documents = chunks.map((chunk, index) => {
    const lengthPenalty = k1 * (1 - b + b * (Math.max(chunk.length, 1) / avgLen))
    function addPosting(term: string, tf: number, tfidf: number): void {
      const freq = df[term] || 0
      const idf = Math.log((N - freq + 0.5) / (freq + 0.5) + 1)
      let list = postings.get(term)
      if (!list) {
        list = []
        postings.set(term, list)
      }
      list.push({
        index,
        bm25: idf * ((tf * (k1 + 1)) / (tf + lengthPenalty)),
        tfidf
      })
    }

    const stems: Record<string, number> = Object.create(null)
    let norm = 0
    for (const [term, count] of Object.entries(chunk.terms)) {
      const idf = Math.log((N + 1) / (df[term] + 1)) + 1
      const weight = (1 + Math.log(count)) * idf
      norm += weight * weight
      addPosting(term, count, weight)
      // Exact matches take precedence over stemmed matches.
      const stem = stemToken(term)
      if (stem !== term && !Object.hasOwn(chunk.terms, stem)) {
        stems[stem] = (stems[stem] || 0) + count
      }
    }
    for (const [stem, count] of Object.entries(stems)) addPosting(stem, count, 0)
    return { norm: Math.sqrt(norm), lowerText: chunk.text.toLowerCase() }
  })
  return { df, postings, documents, hasVectors: chunks.some((c) => c.embedding?.length) }
}

/**
 * Local BM25 + Stemming/Synonym Expansion + Bigram + TF-IDF Cosine hybrid retriever
 * (with optional Ollama vector boost).
 */
export async function retrieveTopChunks(
  query: string,
  chunks: StoredChunk[],
  topK = 5,
  ollamaOptions?: { enabled: boolean; baseUrl: string; model: string; offline?: boolean; signal?: AbortSignal }
): Promise<RagRetrievedChunk[]> {
  if (chunks.length === 0) return []

  const queryTokens = tokenizeText(query)
  const { expandedWeights, bigrams } = expandQueryTokens(queryTokens)
  const N = chunks.length
  const corpus = corpusIndexes.get(chunks) ?? buildIndex(chunks)
  corpusIndexes.set(chunks, corpus)
  const { df, postings, documents, hasVectors } = corpus

  const qTf = buildTermFrequency(queryTokens)
  const qVec: Record<string, number> = Object.create(null)
  let qNorm = 0
  for (const [term, count] of Object.entries(qTf)) {
    const idf = Math.log((N + 1) / ((df[term] || 0) + 1)) + 1
    const weight = (1 + Math.log(count)) * idf
    qVec[term] = weight
    qNorm += weight * weight
  }
  for (const [expTerm, boost] of Object.entries(expandedWeights)) {
    if (!qVec[expTerm]) {
      const idf = Math.log((N + 1) / ((df[expTerm] || 0) + 1)) + 1
      const w = boost * idf * 0.7
      qVec[expTerm] = w
      qNorm += w * w
    }
  }
  qNorm = Math.sqrt(qNorm) || 1

  const embedding = ollamaOptions?.enabled && hasVectors && query.trim()
    ? fetchOllamaEmbedding(ollamaOptions.baseUrl, ollamaOptions.model, query,
        ollamaOptions.offline, ollamaOptions.signal)
    : null

  const bm25Scores = new Float64Array(N)
  const dots = new Float64Array(N)
  for (const [term, weight] of Object.entries(expandedWeights)) {
    for (const posting of postings.get(term) ?? []) {
      bm25Scores[posting.index] += posting.bm25 * weight
      dots[posting.index] += posting.tfidf * qVec[term]
    }
  }

  const queryEmbedding = await embedding
  const phrases = bigrams.slice(0, 12)
  const scored = chunks.map((chunk, index) => {
    const { norm, lowerText } = documents[index]
    const bm25 = bm25Scores[index]
    const tfidfCos = norm > 0 ? dots[index] / (norm * qNorm) : 0

    // Phrase / bigram match boost
    let phraseBoost = 0
    if (bigrams.length > 0) {
      for (const bg of phrases) {
        if (lowerText.includes(bg)) phraseBoost += 0.35
      }
      phraseBoost = Math.min(phraseBoost, 1.2)
    }

    // Optional semantic vector boost
    let vecScore = 0
    if (queryEmbedding && chunk.embedding && chunk.embedding.length > 0) {
      vecScore = Math.max(0, cosineSimilarity(queryEmbedding, chunk.embedding))
    }

    const kindBonus = chunk.kind === 'resume' ? 0.14 : chunk.kind === 'jd' ? 0.08 : 0
    const combinedScore =
      bm25 * 0.65 + tfidfCos * 2.5 + phraseBoost + vecScore * 3.0 + kindBonus

    return {
      chunk,
      score: Number(combinedScore.toFixed(4))
    }
  })

  scored.sort((a, b) => b.score - a.score)

  const picked = scored.slice(0, topK)
  // Always ensure the primary resume header/summary chunk is visible if corpus lacks high overlap
  const hasResumeHeader = picked.some((p) => p.chunk.kind === 'resume' && p.chunk.index === 0)
  if (!hasResumeHeader) {
    const resumeHead = scored.find((s) => s.chunk.kind === 'resume' && s.chunk.index === 0)
    if (resumeHead) {
      if (picked.length >= topK && picked.length > 1) {
        picked[picked.length - 1] = resumeHead
      } else {
        picked.push(resumeHead)
      }
    }
  }

  return picked.map((s) => ({
    chunkId: s.chunk.id,
    docId: s.chunk.docId,
    docName: s.chunk.docName,
    kind: s.chunk.kind,
    text: s.chunk.text,
    score: s.score
  }))
}
