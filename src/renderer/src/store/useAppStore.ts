import { create } from 'zustand'
import { applyAudioCaptureMode, DEFAULT_SETTINGS } from '../../../shared/constants'
import type {
  ActiveTab,
  ApiKeysPayload,
  ApiKeyStatus,
  AppSettings,
  AudioCaptureMode,
  CompanionStatus,
  ContextDocument,
  CustomApiKeyStatus,
  HotkeyAction,
  HotkeyStatus,
  InterviewMode,
  InterviewSession,
  LLMProviderId,
  LLMStreamEvent,
  QAItem,
  RefineAction,
  ScreenshotItem,
  SpeakerRole,
  StealthStatus,
  STTProviderId,
  TranscriptEntry
} from '../../../shared/types'

interface AudioLevelsState {
  interviewerDb: number
  userDb: number
  interviewerSpeaking: boolean
  userSpeaking: boolean
}

interface TelemetryState {
  speechToAnswerMs: number | null
  sttLatencyMs: number | null
  ttftMs: number | null
  totalMs: number | null
  ragSources: string[]
  activeLlmProvider: LLMProviderId | null
  activeLlmModel: string | null
  activeSttProvider: STTProviderId | null
  activeSttModel: string | null
}

interface AppState {
  initialized: boolean
  settings: AppSettings
  keyStatuses: ApiKeyStatus[]
  customKeyStatuses: CustomApiKeyStatus[]
  hotkeyStatuses: Record<HotkeyAction, HotkeyStatus>
  stealthStatus: StealthStatus | null
  companionStatus: CompanionStatus | null

  activeTab: ActiveTab
  mode: InterviewMode
  focusMode: boolean
  isListening: boolean
  audioLevels: AudioLevelsState

  transcript: TranscriptEntry[]
  interviewerInterim: string
  userInterim: string

  currentQuestion: string
  currentAnswer: string
  isStreaming: boolean
  activeRequestId: string | null
  streamingStatusText: string | null
  telemetry: TelemetryState

  screenshotQueue: ScreenshotItem[]
  documents: ContextDocument[]
  sessions: InterviewSession[]
  currentSessionId: string
  sessionEpoch: number
  sessionTransitioning: boolean
  activeImageCount: number
  speechEndedAt: number | null

  scrollTrigger: { direction: 'up' | 'down'; seq: number }
  statusNotice: { type: 'info' | 'error'; text: string } | null
  pendingAutoQuestion: string
  answerHeld: boolean
  toggleAnswerHold: () => void
  runtimeSttProvider: STTProviderId | null

  initApp: () => Promise<void>
  setActiveTab: (tab: ActiveTab) => void
  setMode: (mode: InterviewMode) => void
  setFocusMode: (enabled: boolean) => void
  toggleFocusMode: () => void
  setListening: (listening: boolean) => void
  setAudioLevels: (levels: Partial<AudioLevelsState>) => void
  setInterim: (speaker: SpeakerRole, text: string) => void
  addTranscriptEntry: (entry: TranscriptEntry) => void
  toggleTranscriptSpeaker: (id: string) => void
  setCurrentQuestion: (q: string) => void
  setStatusNotice: (notice: { type: 'info' | 'error'; text: string } | null) => void
  setRuntimeSttProvider: (provider: STTProviderId | null) => void
  setActiveSttTarget: (provider: STTProviderId | null, model?: string | null) => void
  triggerScroll: (direction: 'up' | 'down') => void

  saveSettings: (next: AppSettings) => Promise<void>
  setAudioCaptureMode: (mode: AudioCaptureMode) => Promise<void>
  saveApiKey: (provider: keyof ApiKeysPayload, value: string) => Promise<void>
  addApiKey: (provider: keyof ApiKeysPayload, value: string) => Promise<void>
  removeApiKey: (provider: keyof ApiKeysPayload, index: number) => Promise<void>
  saveCustomApiKey: (id: string, value: string) => Promise<void>
  addCustomApiKey: (id: string, value: string) => Promise<void>
  removeCustomApiKey: (id: string, index: number) => Promise<void>
  refreshStealthStatus: () => Promise<void>
  setStealthStatus: (status: StealthStatus) => void
  setCompanionStatus: (status: CompanionStatus | null) => void
  setHotkeyStatuses: (statuses: Record<HotkeyAction, HotkeyStatus>) => void

  setDocuments: (docs: ContextDocument[]) => void
  addScreenshot: (dataUrl: string, label?: string) => void
  removeScreenshot: (id: string) => void
  clearScreenshots: () => void

  triggerAnswer: (options?: {
    speechEndedAt?: number
    questionOverride?: string
    imagesOverride?: string[]
    refineAction?: RefineAction
    previousAnswer?: string
    overrideSystemPrompt?: string
    keepQueue?: boolean
  }) => Promise<void>
  handleLlmStreamEvent: (ev: LLMStreamEvent) => void
  appendAnswerDelta: (requestId: string, text: string) => void
  clearActiveBuffer: () => Promise<void>
  clearTranscript: () => void

  startNewSession: () => void
  loadSession: (sessionId: string) => void
  updateSessionDebrief: (sessionId: string, debriefMarkdown: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
  wipeAllLocalData: (includeKeys?: boolean) => Promise<boolean>
}

export function formatTranscriptContext(
  transcript: Pick<TranscriptEntry, 'text' | 'speaker' | 'speakerLabel'>[]
): string {
  const recentSlice = transcript.slice(-16)
  const olderSlice = transcript.slice(-216, -16)
  const olderOutline =
    olderSlice.length > 0
      ? `[Earlier Conversation Outline]:\n${olderSlice
          .map((t) => {
            const who = t.speakerLabel || (t.speaker === 'interviewer' ? 'Interviewer' : 'You')
            return `- ${who}: ${t.text.slice(0, 140)}`
          })
          .join('\n')
          .slice(-1400)}\n\n[Recent Turns]:\n`
      : ''

  return (
    olderOutline +
    recentSlice
      .map((t) => {
        const who = t.speakerLabel || (t.speaker === 'interviewer' ? 'Interviewer' : 'You')
        return `[${who}]: ${t.text}`
      })
      .join('\n')
  )
}

function createEmptySession(mode: InterviewMode): InterviewSession {
  const now = Date.now()
  return {
    id: `sess_${now}_${Math.random().toString(36).slice(2, 7)}`,
    title: `Session ${new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    startedAt: now,
    updatedAt: now,
    mode,
    transcript: [],
    qaItems: [],
    screenshots: []
  }
}

function resetKeyTelemetryState(
  state: AppState,
  patch: Partial<Pick<AppState, 'keyStatuses' | 'customKeyStatuses' | 'runtimeSttProvider'>>,
  includeStt: boolean
): Partial<AppState> {
  return {
    ...patch,
    telemetry: {
      ...state.telemetry,
      activeLlmProvider: null,
      activeLlmModel: null,
      ...(includeStt ? { activeSttProvider: null, activeSttModel: null } : {})
    }
  }
}

// Detach from the old request synchronously. A delta, STT result or completion
// may already be queued in the renderer when the abort reaches the main process.
function resetSession(transitioning = false, session?: InterviewSession): void {
  const state = useAppStore.getState()
  const latest = session?.qaItems.at(-1)
  const mode = session?.mode ?? state.mode
  useAppStore.setState({
    sessionEpoch: state.sessionEpoch + 1,
    sessionTransitioning: transitioning,
    currentSessionId: session?.id ?? createEmptySession(mode).id,
    mode,
    transcript: session?.transcript ?? [],
    interviewerInterim: '',
    userInterim: '',
    currentQuestion: latest?.question ?? '',
    currentAnswer: latest?.answerMarkdown ?? '',
    answerHeld: false,
    pendingAutoQuestion: '',
    isStreaming: false,
    activeRequestId: null,
    activeImageCount: 0,
    streamingStatusText: null,
    screenshotQueue: [],
    statusNotice: null,
    speechEndedAt: null,
    telemetry: { ...state.telemetry, ragSources: [], ttftMs: null, totalMs: null, sttLatencyMs: null, speechToAnswerMs: null }
  })
  void window.copilotApi.abortLlmStream().catch(() => {})
  window.copilotApi.broadcastCompanionSnapshot({
    mode, question: '', answerMarkdown: '', isStreaming: false, transcript: []
  })
}

// Update locally before the next utterance. Returning the full history over IPC
// on every utterance both wastes time and can restore stale snapshots.
async function persistSession(session: InterviewSession): Promise<void> {
  const state = useAppStore.getState()
  if (state.settings.overlay.incognitoMode || state.sessionTransitioning) return
  const sessions = state.sessions.slice()
  const index = sessions.findIndex((s) => s.id === session.id)
  if (index < 0) sessions.unshift(session)
  else sessions[index] = session
  useAppStore.setState({ sessions: sessions.slice(0, 100) })
  try {
    if (!await window.copilotApi.upsertSession(session)) throw new Error('History saving is paused.')
  } catch (err) {
    if (state.sessionEpoch === useAppStore.getState().sessionEpoch) {
      state.setStatusNotice({ type: 'error', text: 'Session save failed. ' + String(err) })
    }
  }
}

let settingsRevision = 0

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  settings: DEFAULT_SETTINGS,
  keyStatuses: [],
  customKeyStatuses: [],
  hotkeyStatuses: {} as Record<HotkeyAction, HotkeyStatus>,
  stealthStatus: null,
  companionStatus: null,

  activeTab: 'live',
  mode: 'technical',
  focusMode: false,
  isListening: false,
  audioLevels: {
    interviewerDb: -60,
    userDb: -60,
    interviewerSpeaking: false,
    userSpeaking: false
  },

  transcript: [],
  interviewerInterim: '',
  userInterim: '',

  currentQuestion: '',
  currentAnswer: '',
  answerHeld: false,
  toggleAnswerHold: () => set(s => ({ answerHeld: !s.answerHeld })),
  isStreaming: false,
  activeRequestId: null,
  streamingStatusText: null,
  speechEndedAt: null,
  telemetry: {
    speechToAnswerMs: null,
    sttLatencyMs: null,
    ttftMs: null,
    totalMs: null,
    ragSources: [],
    activeLlmProvider: null,
    activeLlmModel: null,
    activeSttProvider: null,
    activeSttModel: null
  },

  screenshotQueue: [],
  documents: [],
  sessions: [],
  sessionEpoch: 0,
  sessionTransitioning: false,
  activeImageCount: 0,
  currentSessionId: createEmptySession('technical').id,

  scrollTrigger: { direction: 'down', seq: 0 },
  statusNotice: null,
  pendingAutoQuestion: '',
  runtimeSttProvider: null,

  initApp: async () => {
    const [
      settings,
      keyStatuses,
      customKeyStatuses,
      docs,
      sessions,
      stealthStatus,
      hotkeyStatuses,
      companionStatus
    ] = await Promise.all([
      window.copilotApi.getSettings(),
      window.copilotApi.getKeyStatuses(),
      window.copilotApi.getCustomApiKeyStatuses(),
      window.copilotApi.listDocs(),
      window.copilotApi.getSessions(),
      window.copilotApi.getStealthStatus(),
      window.copilotApi.getHotkeyStatuses(),
      window.copilotApi.getCompanionStatus()
    ])

    const initialSession = createEmptySession('technical')
    set({
      initialized: true,
      ...(keyStatuses[0]?.encryptionAvailable === false ? {
        statusNotice: { type: 'error' as const, text: 'Vault unavailable. Changes stay in memory until you quit. Restore OS key access and restart.' }
      } : {}),
      settings,
      keyStatuses,
      customKeyStatuses,
      documents: docs,
      sessions,
      currentSessionId: initialSession.id,
      stealthStatus,
      hotkeyStatuses,
      companionStatus
    })
  },

  setActiveTab: (tab) =>
    set((s) => ({
      activeTab: tab,
      ...((tab === 'mock') !== (s.activeTab === 'mock') ? { pendingAutoQuestion: '' } : {}),
      focusMode: tab === 'live' ? s.focusMode : false
    })),
  setMode: (mode) => set({ mode }),
  setFocusMode: (focusMode) => set({ focusMode }),
  toggleFocusMode: () => set((s) => ({ focusMode: !s.focusMode })),
  setListening: (isListening) =>
    set((s) => ({
      isListening,
      runtimeSttProvider: isListening ? s.runtimeSttProvider : null
    })),

  setAudioLevels: (levels) =>
    set((state) => ({
      audioLevels: { ...state.audioLevels, ...levels }
    })),

  setInterim: (speaker, text) =>
    set(() =>
      speaker === 'interviewer'
        ? { interviewerInterim: text }
        : { userInterim: text }
    ),

  addTranscriptEntry: (entry) => {
    const state = get()
    if (state.sessionTransitioning) return
    const nextTranscript = [...state.transcript, entry]
    const nextTelemetry =
      typeof entry.sttLatencyMs === 'number'
        ? { ...state.telemetry, sttLatencyMs: entry.sttLatencyMs }
        : state.telemetry

    const { captureSystemAudio, captureMicrophone } = state.settings.audio
    const questionSource = captureSystemAudio ? 'interviewer' : captureMicrophone ? 'user' : null
    const nextPendingQuestion =
      entry.speaker === questionSource && state.activeTab !== 'mock'
        ? [state.pendingAutoQuestion, entry.text].filter(Boolean).join(' ').slice(-1200)
        : state.pendingAutoQuestion

    set({
      transcript: nextTranscript,
      telemetry: nextTelemetry,
      pendingAutoQuestion: nextPendingQuestion,
      interviewerInterim:
        entry.speaker === 'interviewer' ? '' : state.interviewerInterim,
      userInterim: entry.speaker === 'user' ? '' : state.userInterim
    })

    // Persist active session if it has content
    const existing = state.sessions.find((s) => s.id === state.currentSessionId)
    const updatedSession: InterviewSession = existing
      ? {
          ...existing,
          updatedAt: Date.now(),
          mode: state.mode,
          transcript: nextTranscript
        }
      : {
          ...createEmptySession(state.mode),
          id: state.currentSessionId,
          transcript: nextTranscript
        }

    void persistSession(updatedSession)

    window.copilotApi.broadcastCompanionSnapshot({
      mode: state.mode,
      question: state.currentQuestion,
      answerMarkdown: state.currentAnswer,
      isStreaming: state.isStreaming,
      transcript: nextTranscript.slice(-12),
      ttftMs: state.telemetry.ttftMs ?? undefined,
      sttLatencyMs: nextTelemetry.sttLatencyMs ?? undefined
    })
  },

  toggleTranscriptSpeaker: (id) => {
    const state = get()
    const nextTranscript = state.transcript.map((entry) => {
      if (entry.id !== id) return entry
      const nextSpeaker: SpeakerRole =
        entry.speaker === 'interviewer' ? 'user' : 'interviewer'
      return {
        ...entry,
        speaker: nextSpeaker,
        speakerLabel: undefined
      }
    })
    set({ transcript: nextTranscript })
    const session = state.sessions.find((s) => s.id === state.currentSessionId)
    if (session) void persistSession({ ...session, transcript: nextTranscript, updatedAt: Date.now() })
    window.copilotApi.broadcastCompanionSnapshot({
      mode: state.mode,
      question: state.currentQuestion,
      answerMarkdown: state.currentAnswer,
      isStreaming: state.isStreaming,
      transcript: nextTranscript.slice(-12),
      ttftMs: state.telemetry.ttftMs ?? undefined,
      sttLatencyMs: state.telemetry.sttLatencyMs ?? undefined
    })
  },

  setCurrentQuestion: (q) => set({ currentQuestion: q }),
  setStatusNotice: (statusNotice) => set({ statusNotice }),
  setRuntimeSttProvider: (runtimeSttProvider) => set({ runtimeSttProvider }),
  setActiveSttTarget: (provider, model) =>
    set((state) => ({
      telemetry: {
        ...state.telemetry,
        activeSttProvider: provider,
        activeSttModel: model ?? null
      }
    })),

  triggerScroll: (direction) =>
    set((state) => ({
      scrollTrigger: { direction, seq: state.scrollTrigger.seq + 1 }
    })),

  saveSettings: async (next) => {
    if (get().sessionTransitioning) return
    const revision = ++settingsRevision
    const prev = get().settings
    const boundary = prev.overlay.incognitoMode !== next.overlay.incognitoMode ||
      Boolean(prev.llm.offline) !== Boolean(next.llm.offline)
    if (boundary) resetSession(true)
    const llmChanged = JSON.stringify(prev.llm) !== JSON.stringify(next.llm)
    const sttChanged = JSON.stringify(prev.stt) !== JSON.stringify(next.stt)
    try {
      const saved = await window.copilotApi.saveSettings(next)
      if (revision !== settingsRevision) return
      set((state) => ({
        settings: saved,
        ...(state.settings.audio.captureSystemAudio !== saved.audio.captureSystemAudio ||
            state.settings.audio.captureMicrophone !== saved.audio.captureMicrophone
          ? { pendingAutoQuestion: '', interviewerInterim: '', userInterim: '' } : {}),
        ...(sttChanged ? { runtimeSttProvider: null } : {}),
        telemetry: {
          ...state.telemetry,
          ...(llmChanged ? { activeLlmProvider: null, activeLlmModel: null } : {}),
          ...(sttChanged ? { activeSttProvider: null, activeSttModel: null } : {})
        }
      }))
      if (llmChanged) {
        const customKeyStatuses = await window.copilotApi.getCustomApiKeyStatuses()
        if (revision === settingsRevision) set({ customKeyStatuses })
      }
    } catch (err) {
      if (revision === settingsRevision) get().setStatusNotice({ type: 'error', text: String(err) })
    } finally {
      if (boundary) set({ sessionTransitioning: false })
    }
  },

  setAudioCaptureMode: async (mode) => {
    const current = get().settings
    await get().saveSettings({ ...current, audio: applyAudioCaptureMode(current.audio, mode) })
  },

  saveApiKey: async (provider, value) => {
    const keyStatuses = await window.copilotApi.setApiKey(provider, value)
    set((state) => resetKeyTelemetryState(state, { keyStatuses, runtimeSttProvider: null }, true))
  },

  addApiKey: async (provider, value) => {
    const keyStatuses = await window.copilotApi.addApiKey(provider, value)
    set((state) => resetKeyTelemetryState(state, { keyStatuses, runtimeSttProvider: null }, true))
  },

  removeApiKey: async (provider, index) => {
    const keyStatuses = await window.copilotApi.removeApiKey(provider, index)
    set((state) => resetKeyTelemetryState(state, { keyStatuses, runtimeSttProvider: null }, true))
  },

  saveCustomApiKey: async (id, value) => {
    const customKeyStatuses = await window.copilotApi.setCustomApiKey(id, value)
    set((state) => resetKeyTelemetryState(state, { customKeyStatuses }, false))
  },

  addCustomApiKey: async (id, value) => {
    const customKeyStatuses = await window.copilotApi.addCustomApiKey(id, value)
    set((state) => resetKeyTelemetryState(state, { customKeyStatuses }, false))
  },

  removeCustomApiKey: async (id, index) => {
    const customKeyStatuses = await window.copilotApi.removeCustomApiKey(id, index)
    set((state) => resetKeyTelemetryState(state, { customKeyStatuses }, false))
  },

  refreshStealthStatus: async () => {
    const stealthStatus = await window.copilotApi.getStealthStatus()
    set({ stealthStatus })
  },

  setStealthStatus: (stealthStatus) => set({ stealthStatus }),
  setCompanionStatus: (companionStatus) => set({ companionStatus }),
  setHotkeyStatuses: (hotkeyStatuses) => set({ hotkeyStatuses }),
  setDocuments: (documents) => set({ documents }),

  addScreenshot: (dataUrl, label = 'Screenshot') =>
    set((state) => {
      const limit = Math.max(1, Math.min(12, state.settings.overlay.maxScreenshotQueue || 8))
      return {
        screenshotQueue: [
          ...state.screenshotQueue.slice(Math.max(0, state.screenshotQueue.length - limit + 1)),
          {
            id: `shot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            dataUrl,
            label,
            createdAt: Date.now()
          }
        ]
      }
    }),

  removeScreenshot: (id) =>
    set((state) => ({
      screenshotQueue: state.screenshotQueue.filter((s) => s.id !== id)
    })),

  clearScreenshots: () => set({ screenshotQueue: [] }),

  triggerAnswer: async (options) => {
    const state = get()
    if (state.sessionTransitioning) return

    const micQuestion = !state.settings.audio.captureSystemAudio && state.settings.audio.captureMicrophone &&
      state.activeTab !== 'mock'
    const recentQuestion = state.transcript
      .filter((t) => t.speaker === (micQuestion ? 'user' : 'interviewer'))
      .slice(micQuestion ? -1 : -3)
      .map((t) => t.text)
      .join(' ')

    const question =
      options?.questionOverride?.trim() ||
      state.pendingAutoQuestion.trim() ||
      recentQuestion ||
      state.currentQuestion.trim() ||
      (state.screenshotQueue.length > 0 || (options?.imagesOverride?.length ?? 0) > 0
        ? 'Solve the problem / question shown in the attached screenshot(s).'
        : '')

    if (!question && (options?.imagesOverride?.length ?? 0) === 0 && state.screenshotQueue.length === 0) {
      set({
        statusNotice: {
          type: 'info',
          text: 'No question or screenshot detected yet. Type a question, speak, or capture screen.'
        }
      })
      return
    }

    const imagesBase64 =
      options?.imagesOverride ?? state.screenshotQueue.map((s) => s.dataUrl)

    const transcriptContext = formatTranscriptContext(state.transcript)

    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const effectiveMode =
      imagesBase64.length > 0 && state.mode !== 'system-design' && !options?.refineAction
        ? 'coding'
        : state.mode

    set({
      activeTab: options?.overrideSystemPrompt ? state.activeTab : 'live',
      mode: effectiveMode,
      currentQuestion: question,
      currentAnswer: '',
      isStreaming: true,
      activeRequestId: requestId,
      activeImageCount: imagesBase64.length,
      speechEndedAt: options?.speechEndedAt ?? null,
      streamingStatusText: 'Preparing your answer…',
      statusNotice: null,
      answerHeld: options?.refineAction ? state.answerHeld : false,
      pendingAutoQuestion: options?.refineAction ? state.pendingAutoQuestion : '',
      telemetry: {
        ...state.telemetry,
        speechToAnswerMs: null,
        ttftMs: null,
        totalMs: null,
        ragSources: [],
        activeLlmProvider: null,
        activeLlmModel: null
      },
      screenshotQueue: options?.keepQueue ? state.screenshotQueue : []
    })

    await window.copilotApi.startLlmStream({
      requestId,
      ...(options?.speechEndedAt !== undefined ? { speechEndedAt: options.speechEndedAt } : {}),
      mode: effectiveMode,
      question,
      transcriptContext,
      imagesBase64,
      refineAction: options?.refineAction,
      previousAnswer: options?.previousAnswer,
      overrideSystemPrompt: options?.overrideSystemPrompt
    }).catch((err) => {
      get().handleLlmStreamEvent({ requestId, type: 'error', error: String(err) })
    })
  },

  appendAnswerDelta: (requestId, text) => {
    if (!text) return
    set((s) => {
      if (s.activeRequestId !== requestId) return s
      return { currentAnswer: s.currentAnswer + text }
    })
  },

  handleLlmStreamEvent: (ev) => {
    const state = get()
    if (ev.requestId !== state.activeRequestId) return

    if (ev.type === 'status') {
      set({
        streamingStatusText: ev.statusText || null,
        telemetry: {
          ...state.telemetry,
          activeLlmProvider: ev.provider ?? state.telemetry.activeLlmProvider,
          activeLlmModel: ev.model ?? state.telemetry.activeLlmModel
        }
      })
      return
    }

    if (ev.type === 'ttft') {
      set({
        streamingStatusText: null,
        ...(ev.fallbackNotice
          ? { statusNotice: { type: 'info', text: ev.fallbackNotice } }
          : {}),
        telemetry: {
          ...state.telemetry,
          ttftMs: ev.ttftMs ?? null,
          speechToAnswerMs: state.speechEndedAt === null ? null : Math.max(0, Date.now() - state.speechEndedAt),
          ragSources: ev.ragSources ?? [],
          activeLlmProvider: ev.provider ?? state.telemetry.activeLlmProvider,
          activeLlmModel: ev.model ?? state.telemetry.activeLlmModel
        }
      })
      return
    }

    if (ev.type === 'delta' && ev.text) {
      set((s) => ({
        streamingStatusText: null,
        currentAnswer: s.currentAnswer + ev.text
      }))
      return
    }

    if (ev.type === 'error') {
      set({
        isStreaming: false,
        activeRequestId: null,
        streamingStatusText: null,
        statusNotice: {
          type: 'error',
          text: ev.error || 'LLM streaming error.'
        }
      })
      return
    }

    if (ev.type === 'done') {
      const finishedAnswer = state.currentAnswer
      const qaItem: QAItem = {
        id: `qa_${Date.now()}`,
        question: state.currentQuestion,
        mode: state.mode,
        answerMarkdown: finishedAnswer,
        createdAt: Date.now(),
        ttftMs: ev.ttftMs ?? state.telemetry.ttftMs ?? undefined,
        totalMs: ev.totalMs,
        sttLatencyMs: state.telemetry.sttLatencyMs ?? undefined,
        screenshotsCount: state.activeImageCount,
        ragSources: ev.ragSources ?? state.telemetry.ragSources
      }

      const existing = state.sessions.find((s) => s.id === state.currentSessionId)
      const updatedSession: InterviewSession = existing
        ? {
            ...existing,
            title:
              existing.qaItems.length === 0 && state.currentQuestion
                ? state.currentQuestion.slice(0, 60)
                : existing.title,
            updatedAt: Date.now(),
            mode: state.mode,
            transcript: state.transcript,
            qaItems: [...existing.qaItems, qaItem]
          }
        : {
            ...createEmptySession(state.mode),
            id: state.currentSessionId,
            title: state.currentQuestion.slice(0, 60) || 'Interview Session',
            transcript: state.transcript,
            qaItems: [qaItem]
          }

      set({
        isStreaming: false,
        activeRequestId: null,
        streamingStatusText: null,
        ...(ev.fallbackNotice && !state.statusNotice
          ? { statusNotice: { type: 'info', text: ev.fallbackNotice } }
          : {}),
        telemetry: {
          ...state.telemetry,
          ttftMs: ev.ttftMs ?? state.telemetry.ttftMs,
          totalMs: ev.totalMs ?? null,
          ragSources: ev.ragSources ?? state.telemetry.ragSources,
          activeLlmProvider: ev.provider ?? state.telemetry.activeLlmProvider,
          activeLlmModel: ev.model ?? state.telemetry.activeLlmModel
        }
      })

      void persistSession(updatedSession)
    }
  },

  clearActiveBuffer: async () => {
    const state = get()
    if (state.activeRequestId) void window.copilotApi.abortLlmStream(state.activeRequestId)
    window.copilotApi.broadcastCompanionSnapshot({
      mode: state.mode, question: '', answerMarkdown: '', isStreaming: false, transcript: state.transcript.slice(-12)
    })
    set({
      currentQuestion: '',
      currentAnswer: '',
      answerHeld: false,
      pendingAutoQuestion: '',
      isStreaming: false,
      activeRequestId: null,
      streamingStatusText: null,
      screenshotQueue: [],
      statusNotice: null
    })
  },

  clearTranscript: () => {
    const state = get()
    window.copilotApi.broadcastCompanionSnapshot({
      mode: state.mode, question: state.currentQuestion, answerMarkdown: state.currentAnswer,
      isStreaming: state.isStreaming, transcript: []
    })
    set({
      sessionEpoch: state.sessionEpoch + 1,
      transcript: [],
      interviewerInterim: '',
      userInterim: '',
      pendingAutoQuestion: ''
    })
  },

  startNewSession: () => {
    if (!get().sessionTransitioning) resetSession()
  },

  loadSession: (sessionId) => {
    const state = get()
    const found = state.sessions.find((s) => s.id === sessionId)
    if (!found || state.sessionTransitioning) return
    resetSession(false, found)
    set({ activeTab: 'live' })
  },

  updateSessionDebrief: async (sessionId, debriefMarkdown) => {
    const state = get()
    const target = state.sessions.find((s) => s.id === sessionId)
    if (!target) return
    const updated: InterviewSession = {
      ...target,
      debriefMarkdown,
      updatedAt: Date.now()
    }
    await persistSession(updated)
  },

  deleteSession: async (sessionId) => {
    if (get().sessionTransitioning) return
    if (sessionId === get().currentSessionId) resetSession()
    set((s) => ({ sessions: s.sessions.filter((item) => item.id !== sessionId) }))
    await window.copilotApi.deleteSession(sessionId)
  },

  wipeAllLocalData: async (includeKeys = false) => {
    if (get().sessionTransitioning) return false
    ++settingsRevision
    resetSession(true)
    try {
      const res = await window.copilotApi.wipeAllLocalData(includeKeys)
      set({
        documents: res.docs,
        sessions: res.sessions,
        keyStatuses: res.keyStatuses,
        settings: res.settings,
        customKeyStatuses: res.customKeyStatuses,
        statusNotice: {
          type: 'info',
          text: includeKeys
            ? 'Cleared all local sessions, resume files, and API keys.'
            : 'Cleared all local sessions and resume files (API keys kept).'
        }
      })
      return true
    } catch (err) {
      get().setStatusNotice({ type: 'error', text: 'Could not complete wipe. ' + String(err) })
      return false
    } finally {
      set({ sessionTransitioning: false })
    }
  }
}))
