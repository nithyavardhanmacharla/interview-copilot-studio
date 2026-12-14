export type ErrorKind = 'auth' | 'unavailable' | 'transient'

interface CooldownEntry {
  until: number
  kind: ErrorKind
  reason: string
}

const AUTH_TTL_MS = 10 * 60 * 1000
const UNAVAILABLE_TTL_MS = 10 * 60 * 1000
const TRANSIENT_TTL_MS = 2 * 60 * 1000

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name
  return String(err)
}

/**
 * Classifies provider/model failures so invalid API keys skip remaining models
 * on that provider immediately, while quota/not-found/transient errors rotate
 * to healthy models first and cool down temporarily.
 */
export function classifyProviderError(err: unknown): ErrorKind {
  const msg = extractErrorMessage(err).toLowerCase()

  if (
    /api key.*(not configured|not set|missing|invalid|expired|revoked)|invalid api key|incorrect api key|unauthorized|permission[_ ]denied|authentication|\b401\b|\b403\b|api_key_invalid/.test(
      msg
    )
  ) {
    return 'auth'
  }

  if (
    /not found|does not exist|deprecated|not supported|unsupported|invalid[_ ]argument|unknown model|modality|thinking level|\b400\b|\b404\b|\b1007\b|\b1008\b/.test(
      msg
    )
  ) {
    return 'unavailable'
  }

  return 'transient'
}

export function formatShortError(err: unknown, maxLen = 90): string {
  const clean = extractErrorMessage(err).replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, maxLen - 1)}…`
}

export class ModelCooldownTracker {
  private entries = new Map<string, CooldownEntry>()

  private prune(key: string): CooldownEntry | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    if (Date.now() >= entry.until) {
      this.entries.delete(key)
      return undefined
    }
    return entry
  }

  isCoolingDown(key: string): boolean {
    return Boolean(this.prune(key))
  }

  markFailure(key: string, kind: ErrorKind, reason: string): void {
    const ttl =
      kind === 'auth'
        ? AUTH_TTL_MS
        : kind === 'unavailable'
          ? UNAVAILABLE_TTL_MS
          : TRANSIENT_TTL_MS
    this.entries.set(key, {
      until: Date.now() + ttl,
      kind,
      reason
    })
  }

  markSuccess(key: string): void {
    this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
  }

  /**
   * Places non-cooling-down candidates ahead of cooling-down ones so repeat calls
   * jump straight to a working model without hitting dead endpoints every turn.
   */
  orderCandidates<T>(candidates: T[], getKey: (item: T) => string): T[] {
    if (candidates.length <= 1) return candidates
    const healthy: T[] = []
    const cooling: T[] = []
    for (const item of candidates) {
      if (this.isCoolingDown(getKey(item))) {
        cooling.push(item)
      } else {
        healthy.push(item)
      }
    }
    return healthy.length > 0 ? [...healthy, ...cooling] : candidates
  }
}

export const llmCooldowns = new ModelCooldownTracker()
export const sttCooldowns = new ModelCooldownTracker()

export function clearAllFailoverCooldowns(): void {
  llmCooldowns.clear()
  sttCooldowns.clear()
}
