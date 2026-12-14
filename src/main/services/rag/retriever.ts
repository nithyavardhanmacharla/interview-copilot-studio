import type { RagRetrievedChunk } from '../../../shared/types'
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
  const expandedWeights: Record<string, number> = {}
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
    if (synonyms) {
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
  text: string
): Promise<number[] | null> {
  try {
    const cleanBase = baseUrl.replace(/\/+$/, '')
    const resp = await fetch(`${cleanBase}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: text.slice(0, 3000) }),
      signal: AbortSignal.timeout(1200)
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
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: text.slice(0, 3000) }),
      signal: AbortSignal.timeout(1200)
    })
    if (!legacyResp.ok) return null
    const legacyData = (await legacyResp.json()) as { embedding?: number[] }
    return Array.isArray(legacyData.embedding) ? legacyData.embedding : null
  } catch {
    return null
  }
}

/**
 * Local BM25 + Stemming/Synonym Expansion + Bigram + TF-IDF Cosine hybrid retriever
 * (with optional Ollama vector boost).
 */
export async function retrieveTopChunks(
  query: string,
  chunks: StoredChunk[],
  topK = 5,
  ollamaOptions?: { enabled: boolean; baseUrl: string; model: string }
): Promise<RagRetrievedChunk[]> {
  if (chunks.length === 0) return []

  const queryTokens = tokenizeText(query)
  const { expandedWeights, bigrams } = expandQueryTokens(queryTokens)
  const N = chunks.length
  const avgLen =
    chunks.reduce((acc, c) => acc + Math.max(c.length, 1), 0) / Math.max(N, 1)

  const df: Record<string, number> = {}
  for (const chunk of chunks) {
    for (const term of Object.keys(chunk.terms)) {
      df[term] = (df[term] || 0) + 1
    }
  }

  const qTf = buildTermFrequency(queryTokens)
  const qVec: Record<string, number> = {}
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
    // 1) Weighted BM25 score across exact + stemmed/synonym terms
    let bm25 = 0
    const docLen = Math.max(chunk.length, 1)
    const stemmedTermCounts: Record<string, number> = {}
    for (const [docTerm, count] of Object.entries(chunk.terms)) {
      const s = stemToken(docTerm)
      stemmedTermCounts[s] = (stemmedTermCounts[s] || 0) + count
    }

    for (const [qTerm, relWeight] of Object.entries(expandedWeights)) {
      const tf = chunk.terms[qTerm] || stemmedTermCounts[qTerm] || 0
      if (tf === 0) continue
      const docFreq = df[qTerm] || 0
      const idf = Math.log((N - docFreq + 0.5) / (docFreq + 0.5) + 1)
      const numerator = tf * (k1 + 1)
      const denominator = tf + k1 * (1 - b + b * (docLen / avgLen))
      bm25 += idf * (numerator / denominator) * relWeight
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

    // 3) Phrase / bigram match boost
    let phraseBoost = 0
    if (bigrams.length > 0) {
      const lowerText = chunk.text.toLowerCase()
      for (const bg of bigrams.slice(0, 12)) {
        if (lowerText.includes(bg)) phraseBoost += 0.35
      }
      phraseBoost = Math.min(phraseBoost, 1.2)
    }

    // 4) Optional semantic vector boost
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
