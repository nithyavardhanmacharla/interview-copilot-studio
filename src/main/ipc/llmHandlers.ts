import { BrowserWindow, ipcMain } from 'electron'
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

export function registerLlmHandlers(
  store: LocalDataStore,
  getMainWindow: () => BrowserWindow | null,
  lanServer: LanCompanionServer
): void {
  const activeControllers = new Map<string, AbortController>()

  function emitEvent(event: LLMStreamEvent): void {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send('llm:stream-event', event)
    }
  }

  ipcMain.handle('llm:ollama-tags', async (_ev, baseUrl?: string) => {
    const settings = store.getSettings()
    return fetchOllamaTags(baseUrl || settings.llm.ollamaBaseUrl)
  })

  ipcMain.handle(
    'llm:test-custom-api',
    async (
      _ev,
      payload: { profile: CustomApiProfile; apiKeyOverride?: string }
    ) => {
      const storedKey = payload.profile.id ? store.getCustomApiKey(payload.profile.id) : ''
      const key = payload.apiKeyOverride?.trim() || storedKey
      return testCustomApiConnection(payload.profile, key)
    }
  )

  ipcMain.handle('llm:stream-abort', (_ev, requestId?: string) => {
    if (requestId) {
      const ctrl = activeControllers.get(requestId)
      if (ctrl) {
        ctrl.abort()
        activeControllers.delete(requestId)
      }
      return true
    }
    for (const ctrl of activeControllers.values()) {
      ctrl.abort()
    }
    activeControllers.clear()
    return true
  })

  ipcMain.handle('llm:stream-start', async (_ev, req: LLMStreamRequest) => {
    // Abort any prior active generation so responses never interleave
    for (const [id, ctrl] of activeControllers.entries()) {
      ctrl.abort()
      activeControllers.delete(id)
    }

    const controller = new AbortController()
    activeControllers.set(req.requestId, controller)

    const startedAt = Date.now()
    let ttftMs: number | undefined
    let accumulated = ''
    let lastCompanionSyncAt = 0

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
        baseUrl: settings.llm.ollamaBaseUrl,
        model: settings.persona.ollamaEmbeddingModel || 'nomic-embed-text'
      }
    )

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

    try {
      resolvedLlm = await streamWithFailover({
        store,
        hasImages,
        onAttempt: (info) => {
          if (controller.signal.aborted) return
          emitEvent({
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
            if (ttftMs === undefined) {
              ttftMs = Date.now() - startedAt
              emitEvent({
                requestId: req.requestId,
                type: 'ttft',
                ttftMs,
                ragSources,
                provider: resolvedLlm.provider,
                model: resolvedLlm.model,
                fallbackNotice: resolvedLlm.fallbackNotice
              })
            }
            accumulated += chunkText
            emitEvent({
              requestId: req.requestId,
              type: 'delta',
              text: chunkText
            })
            const now = Date.now()
            if (lanServer.hasClients() && now - lastCompanionSyncAt >= 120) {
              lastCompanionSyncAt = now
              lanServer.broadcastSnapshot({
                mode: req.mode,
                question: req.question,
                answerMarkdown: accumulated,
                isStreaming: true,
                transcript: [],
                ttftMs
              })
            }
          }
        },
        onResolved: (info) => {
          resolvedLlm = info
        }
      })

      if (!controller.signal.aborted) {
        const totalMs = Date.now() - startedAt
        emitEvent({
          requestId: req.requestId,
          type: 'done',
          ttftMs: ttftMs ?? totalMs,
          totalMs,
          ragSources,
          provider: resolvedLlm.provider,
          model: resolvedLlm.model,
          fallbackNotice: resolvedLlm.fallbackNotice
        })
        lanServer.broadcastSnapshot({
          mode: req.mode,
          question: req.question,
          answerMarkdown: accumulated,
          isStreaming: false,
          transcript: [],
          ttftMs: ttftMs ?? totalMs
        })
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        emitEvent({
          requestId: req.requestId,
          type: 'error',
          error: err instanceof Error ? err.message : String(err)
        })
      }
    } finally {
      activeControllers.delete(req.requestId)
    }

    return { ok: true }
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
            signal: AbortSignal.timeout(1800),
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

      let out = ''
      await streamWithFailover({
        store,
        streamParams: {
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

      return out.trim()
    }
  )
}
