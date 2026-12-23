import { BrowserWindow, ipcMain } from 'electron'
import { GROQ_DEFAULT_MODEL } from '../../shared/constants'
import type {
  CustomApiProfile,
  InterviewSession,
  LLMStreamEvent,
  LLMStreamRequest
} from '../../shared/types'
import { testCustomApiConnection } from '../services/llm/custom'
import { fetchOllamaTags } from '../services/llm/ollama'
import { streamWithFailover, type LlmResolvedInfo } from '../services/llm/failover'
import { parseDataUrl, type ChatTurn } from '../services/llm/types'
import { buildDebriefPrompt, buildSystemPrompt } from '../services/prompts/modePrompts'
import { retrieveTopChunks } from '../services/rag/retriever'
import type { LanCompanionServer } from '../services/companion/lanServer'
import type { LocalDataStore } from './storageHandlers'

interface SpokenPreview {
  req: LLMStreamRequest
  controller: AbortController
  events: LLMStreamEvent[]
  committedId?: string
  valid: () => boolean
  timeout: NodeJS.Timeout
  finished?: Promise<void>
}

export function registerLlmHandlers(
  store: LocalDataStore,
  getMainWindow: () => BrowserWindow | null,
  lanServer: LanCompanionServer
): () => void {
  let sessionWork = new AbortController()
  const activeControllers = new Map<string, AbortController>()
  let preview: SpokenPreview | undefined

  function discardPreview(): void {
    if (!preview) return
    clearTimeout(preview.timeout)
    preview.controller.abort()
    preview = undefined
  }

  function cancelAll(): void {
    discardPreview()
    sessionWork.abort()
    sessionWork = new AbortController()
    for (const ctrl of activeControllers.values()) ctrl.abort()
    activeControllers.clear()
  }

  function emitEvent(event: LLMStreamEvent): void {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send('llm:stream-event', event)
    }
  }

  ipcMain.handle('llm:ollama-tags', async (_ev, baseUrl?: string) => {
    const settings = store.getSettings()
    return fetchOllamaTags(baseUrl || settings.llm.ollamaBaseUrl, 4000, settings.llm.offline)
  })

  ipcMain.handle(
    'llm:test-custom-api',
    async (
      _ev,
      payload: { profile: CustomApiProfile; apiKeyOverride?: string }
    ) => {
      if (store.getSettings().llm.offline) {
        return { ok: false, error: 'Leave Offline mode before testing a custom API.' }
      }
      const storedKey = payload.profile.id ? store.getCustomApiKey(payload.profile.id) : ''
      const key = payload.apiKeyOverride?.trim() || storedKey
      return testCustomApiConnection(payload.profile, key)
    }
  )

  ipcMain.handle('llm:stream-abort', (_ev, requestId?: string) => {
    if (requestId) {
      if (preview?.req.requestId === requestId) discardPreview()
      const ctrl = activeControllers.get(requestId)
      if (ctrl) {
        ctrl.abort()
        activeControllers.delete(requestId)
      }
      return true
    }
    cancelAll()
    return true
  })

  async function generate(req: LLMStreamRequest, controller: AbortController, draft?: SpokenPreview): Promise<void> {
    const publish = (event: LLMStreamEvent): void => {
      if (!draft) emitEvent(event)
      else if (draft.committedId) emitEvent({ ...event, requestId: draft.committedId })
      else draft.events.push(event)
    }

    const startedAt = Date.now()
    let ttftMs: number | undefined
    let accumulated = ''
    let lastCompanionSyncAt = 0

    try {
      const settings = store.getSettings()
      const activeCustom =
        settings.llm.provider === 'custom'
          ? settings.llm.customApis.find((a) => a.id === settings.llm.activeCustomApiId) ??
            settings.llm.customApis[0]
          : undefined
      let resolvedLlm: LlmResolvedInfo = {
        provider: settings.llm.provider,
        model:
          settings.llm.provider === 'openrouter'
            ? settings.llm.openrouterCustomModel.trim() || settings.llm.models.openrouter
            : settings.llm.provider === 'custom'
              ? activeCustom?.model || ''
              : settings.llm.models[settings.llm.provider]
      }

      // Retrieve top personal context chunks via local BM25 + TF-IDF
      const searchQuery = [req.question, req.transcriptContext.slice(-600)]
        .filter(Boolean)
        .join('\n')

      const ragChunks = await retrieveTopChunks(
        searchQuery,
        store.getRagChunks(),
        5,
        {
          enabled: settings.persona.useOllamaEmbeddings,
          offline: settings.llm.offline,
          signal: controller.signal,
          baseUrl: settings.llm.ollamaBaseUrl,
          model: settings.persona.ollamaEmbeddingModel || 'nomic-embed-text'
        }
      )

      controller.signal.throwIfAborted()
      const ragSources = Array.from(new Set(ragChunks.map((c) => c.docName)))

      const hasImages = Boolean(req.imagesBase64 && req.imagesBase64.length > 0)
      const systemPrompt = buildSystemPrompt(req.mode, settings.persona, ragChunks, {
        hasImages,
        refineAction: req.refineAction,
        overrideSystemPrompt: req.overrideSystemPrompt,
        includeDiagrams: settings.overlay.includeDiagrams
      })

      const messages: ChatTurn[] = []

      if (req.mockHistory && req.mockHistory.length > 0) {
        for (const h of req.mockHistory) {
          messages.push({ role: h.role, content: h.content })
        }
      } else if (req.refineAction && req.previousAnswer) {
        messages.push({
          role: 'user',
          content: `Original Question:\n${req.question}`
        })
        messages.push({
          role: 'assistant',
          content: req.previousAnswer
        })
        messages.push({
          role: 'user',
          content: `Refine the previous answer according to: ${req.refineAction}.`
        })
      } else {
        const userParts: string[] = []
        if (req.question.trim()) {
          userParts.push(`Latest Question / Prompt:\n${req.question.trim()}`)
        }
        if (req.transcriptContext.trim()) {
          userParts.push(`Recent Conversation Context:\n${req.transcriptContext.trim()}`)
        }
        if (userParts.length === 0 && hasImages) {
          userParts.push(
            `Analyze the attached screenshot(s) carefully and provide the complete solution in ${settings.persona.preferredLanguage}.`
          )
        }
        messages.push({
          role: 'user',
          content: userParts.join('\n\n'),
          images: hasImages
            ? req.imagesBase64!.map((raw) => parseDataUrl(raw))
            : undefined
        })
      }
      resolvedLlm = await streamWithFailover({
        store,
        hasImages,
        onAttempt: (info) => {
          if (controller.signal.aborted) return
          if (draft && !draft.committedId &&
              (info.provider !== 'groq' || info.model !== GROQ_DEFAULT_MODEL || info.attemptIndex !== 1)) {
            throw new Error('Wait for the confirmed question before trying a fallback.')
          }
          publish({
            requestId: req.requestId,
            type: 'status',
            provider: info.provider,
            model: info.model,
            statusText: info.isFallback
              ? `Switching to ${info.provider}/${info.model}${info.reason ? ` (${info.reason})` : ''}...`
              : `Waiting on ${info.provider}/${info.model}...`
          })
        },
        streamParams: {
          systemPrompt,
          messages,
          temperature: settings.llm.temperature,
          maxTokens: settings.llm.maxTokens,
          geminiThinkingLevel: settings.llm.geminiThinkingLevel,
          signal: controller.signal,
          onDelta: (chunkText: string) => {
            if (controller.signal.aborted) return
            accumulated += chunkText
            const firstText = ttftMs === undefined
            if (firstText) {
              // Keep indentation for Markdown, but wait for actual text before
              // reporting first-token latency or replacing the waiting view.
              if (!/\S/.test(chunkText)) return
              ttftMs = Date.now() - startedAt
              publish({
                requestId: req.requestId,
                type: 'ttft',
                ttftMs,
                ragSources,
                provider: resolvedLlm.provider,
                model: resolvedLlm.model,
                fallbackNotice: resolvedLlm.fallbackNotice
              })
            }
            publish({
              requestId: req.requestId,
              type: 'delta',
              text: firstText ? accumulated : chunkText
            })
            const now = Date.now()
            if ((!draft || draft.committedId) && lanServer.hasClients() && now - lastCompanionSyncAt >= 120) {
              lastCompanionSyncAt = now
              lanServer.broadcastSnapshot({
                mode: req.mode,
                question: req.question,
                answerMarkdown: accumulated,
                isStreaming: true,
                transcript: [],
                ttftMs
              }, true)
            }
          }
        },
        onResolved: (info) => {
          resolvedLlm = info
        }
      })

      if (!controller.signal.aborted) {
        if (ttftMs === undefined) throw new Error('The provider returned no answer text.')
        const totalMs = Date.now() - startedAt
        publish({
          requestId: req.requestId,
          type: 'done',
          ttftMs,
          totalMs,
          ragSources,
          provider: resolvedLlm.provider,
          model: resolvedLlm.model,
          fallbackNotice: resolvedLlm.fallbackNotice
        })
        if (draft && !draft.committedId) return
        lanServer.broadcastSnapshot({
          mode: req.mode,
          question: req.question,
          answerMarkdown: accumulated,
          isStreaming: false,
          transcript: [],
          ttftMs
        }, true)
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        publish({
          requestId: req.requestId,
          type: 'error',
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }
  }

  // A complete Whisper question can arrive shortly before the chosen pause.
  // Start only the selected Groq model. Nothing is published until the normal
  // question check submits exactly the same turn, context and configuration.
  ipcMain.handle('llm:prepare-spoken', (_ev, req: LLMStreamRequest) => {
    const settings = store.getSettings()
    const { llm, stt, audio } = settings
    if (llm.offline || llm.provider !== 'groq' || llm.models.groq !== GROQ_DEFAULT_MODEL ||
        stt.provider !== 'groq-whisper' || !audio.autoTriggerAnswer || audio.earlyTranscription === false ||
        activeControllers.size || !req.speechEndedAt || !req.question.endsWith('?') ||
        req.question.trim().split(/\s+/).length < 4 || req.mode === 'mock' ||
        req.imagesBase64?.length || req.refineAction || req.mockHistory || req.overrideSystemPrompt) return
    const remaining = audio.silenceDurationMs - (Date.now() - req.speechEndedAt)
    if (remaining <= 0 || remaining > 210) return
    discardPreview()
    const chunks = store.getRagChunks()
    const draft: SpokenPreview = {
      req, controller: new AbortController(), events: [],
      valid: () => store.getSettings() === settings && store.getRagChunks() === chunks,
      timeout: setTimeout(discardPreview, 850)
    }
    preview = draft
    draft.finished = generate(req, draft.controller, draft)
  })

  ipcMain.handle('llm:stream-start', async (_ev, req: LLMStreamRequest) => {
    for (const ctrl of activeControllers.values()) ctrl.abort()
    activeControllers.clear()
    const pending = preview
    const reuse = pending && pending.req.speechEndedAt === req.speechEndedAt &&
      pending.req.question === req.question && pending.req.mode === req.mode &&
      pending.req.transcriptContext === req.transcriptContext && !req.imagesBase64?.length &&
      !req.refineAction && !req.mockHistory && !req.overrideSystemPrompt && pending.valid() &&
      !pending.events.some(event => event.type === 'error')
    const controller = reuse ? pending.controller : new AbortController()
    activeControllers.set(req.requestId, controller)
    try {
      if (reuse) {
        clearTimeout(pending.timeout)
        preview = undefined
        pending.committedId = req.requestId
        for (const event of pending.events) emitEvent({ ...event, requestId: req.requestId })
        const done = pending.events.find(event => event.type === 'done')
        if (done) {
          lanServer.broadcastSnapshot({
            mode: req.mode, question: req.question, isStreaming: false, transcript: [],
            answerMarkdown: pending.events.map(event => event.text ?? '').join(''), ttftMs: done.ttftMs
          }, true)
        }
        pending.events.length = 0
        await pending.finished
      } else {
        discardPreview()
        await generate(req, controller)
      }
      return { ok: true }
    } finally {
      if (activeControllers.get(req.requestId) === controller) activeControllers.delete(req.requestId)
    }
  })

  ipcMain.handle(
    'llm:check-is-question',
    async (_ev, utterance: string): Promise<boolean> => {
      const text = utterance.trim()
      if (!text) return false

      const words = text.split(/\s+/)
      const qRegex =
        /\?$|\b(what|why|how|when|where|which|who|tell me|walk me through|walk us through|talk me through|talk about|explain|describe|implement|design|architect|architecture|build|write|create|solve|optimize|debug|refactor|scale|calculate|find|given|suppose|imagine|compare|difference|differentiate|tradeoff|trade-off|give me|example of|have you|can you|could you|would you|do you|what happens)\b/i

      // Immediate 0ms heuristic resolution for clear questions or short utterances
      if (text.endsWith('?') && words.length >= 2) {
        return true
      }
      if (qRegex.test(text) && words.length >= 4) {
        return true
      }
      if (words.length < 4) {
        return false
      }

      const settings = store.getSettings()
      if (!settings.audio.autoQuestionLlmCheck) {
        return false
      }

      const providerId = settings.llm.provider
      const activeCustom =
        providerId === 'custom'
          ? settings.llm.customApis.find((a) => a.id === settings.llm.activeCustomApiId) ??
            settings.llm.customApis[0]
          : undefined
      const apiKey =
        providerId === 'ollama'
          ? undefined
          : providerId === 'custom'
            ? activeCustom
              ? store.getCustomApiKey(activeCustom.id)
              : undefined
            : store.getApiKey(providerId)
      const needsKey =
        providerId === 'ollama'
          ? false
          : providerId === 'custom'
            ? (activeCustom?.needsKey ?? true)
            : true
      if (!settings.llm.autoFallback && needsKey && !apiKey) {
        return false
      }

      const fastClassifierModel =
        providerId === 'gemini' ? 'gemini-3.5-flash-lite' : undefined

      let verdict = ''
      try {
        await streamWithFailover({
          store,
          maxAttempts: 1,
          includeCrossProvider: false,
          includeOllamaFallback: false,
          preferredModelOverride: fastClassifierModel,
          ttftTimeoutMs: 1400,
          streamParams: {
            systemPrompt:
              'Reply ONLY with YES or NO. Does this interviewer utterance ask a question or prompt the candidate to answer/solve something?',
            messages: [{ role: 'user', content: text }],
            temperature: 0,
            maxTokens: 8,
            geminiThinkingLevel: 'minimal',
            signal: AbortSignal.any([sessionWork.signal, AbortSignal.timeout(1800)]),
            onDelta: (d) => {
              verdict += d
            }
          }
        })
        return verdict.trim().toUpperCase().startsWith('YES')
      } catch {
        return qRegex.test(text) && words.length >= 4
      }
    }
  )

  ipcMain.handle(
    'llm:generate-debrief',
    async (_ev, session: InterviewSession): Promise<string> => {
      const settings = store.getSettings()
      const transcriptText = session.transcript
        .map(
          (t) =>
            `[${t.speaker === 'interviewer' ? 'Interviewer' : 'You'}] ${t.text}`
        )
        .join('\n')

      const qaSummary = session.qaItems
        .map(
          (q, idx) =>
            `### Q${idx + 1} (${q.mode}): ${q.question}\n${q.answerMarkdown}`
        )
        .join('\n\n')

      const signal = sessionWork.signal
      let out = ''
      await streamWithFailover({
        store,
        streamParams: {
          signal,
          systemPrompt: buildDebriefPrompt(
            transcriptText,
            qaSummary,
            settings.persona
          ),
          messages: [
            {
              role: 'user',
              content: 'Generate the complete post-call debrief report now.'
            }
          ],
          temperature: 0.3,
          maxTokens: 1800,
          geminiThinkingLevel: settings.llm.geminiThinkingLevel,
          onDelta: (chunk) => {
            out += chunk
          }
        }
      })

      signal.throwIfAborted()
      return out.trim()
    }
  )
  return cancelAll
}
