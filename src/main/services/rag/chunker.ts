import type { DocumentKind } from '../../../shared/types'

export interface StoredChunk {
  id: string
  docId: string
  docName: string
  kind: DocumentKind
  index: number
  text: string
  terms: Record<string, number>
  length: number
  embedding?: number[]
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of',
  'with', 'by', 'from', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should',
  'can', 'may', 'might', 'this', 'that', 'these', 'those', 'it', 'its', 'as',
  'if', 'then', 'than', 'when', 'where', 'how', 'what', 'which', 'who', 'why',
  'i', 'me', 'my', 'we', 'our', 'you', 'your', 'they', 'their', 'not', 'no', 'so'
])

export function tokenizeText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_+#.-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
}

export function buildTermFrequency(tokens: string[]): Record<string, number> {
  const tf: Record<string, number> = Object.create(null)
  for (const tok of tokens) {
    tf[tok] = (tf[tok] || 0) + 1
  }
  return tf
}

/**
 * Splits a document into ~500-token (~1800 char) overlapping chunks with clean boundary snapping.
 */
export function chunkDocument(
  docId: string,
  docName: string,
  kind: DocumentKind,
  rawText: string,
  targetChars = 1800,
  overlapChars = 300
): StoredChunk[] {
  const cleaned = rawText.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  if (!cleaned) return []

  const chunks: StoredChunk[] = []
  let start = 0
  let index = 0

  while (start < cleaned.length) {
    let end = Math.min(start + targetChars, cleaned.length)

    if (end < cleaned.length) {
      // Snap back to paragraph or sentence boundary if available
      const slice = cleaned.slice(start, end)
      const paraBreak = slice.lastIndexOf('\n\n')
      const lineBreak = slice.lastIndexOf('\n')
      const sentenceBreak = slice.lastIndexOf('. ')

      if (paraBreak > targetChars * 0.55) {
        end = start + paraBreak + 2
      } else if (sentenceBreak > targetChars * 0.55) {
        end = start + sentenceBreak + 2
      } else if (lineBreak > targetChars * 0.55) {
        end = start + lineBreak + 1
      }
    }

    const text = cleaned.slice(start, end).trim()
    if (text.length > 0) {
      const tokens = tokenizeText(text)
      chunks.push({
        id: `${docId}::chunk_${index}`,
        docId,
        docName,
        kind,
        index,
        text,
        terms: buildTermFrequency(tokens),
        length: tokens.length
      })
      index++
    }

    if (end >= cleaned.length) break
    const nextStart = Math.max(end - overlapChars, start + 1)
    start = nextStart
  }

  return chunks
}
