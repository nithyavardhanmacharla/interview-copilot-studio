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

  scrollTrigger: { direction: 'up' | 'down'; seq: number }
  statusNotice: { type: 'info' | 'error'; text: string } | null
  pendingAutoQuestion: string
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
  wipeAllLocalData: (includeKeys?: boolean) => Promise<void>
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
  isStreaming: false,
  activeRequestId: null,
  streamingStatusText: null,
  telemetry: {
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
    const nextTranscript = [...state.transcript, entry]
    const nextTelemetry =
      typeof entry.sttLatencyMs === 'number'
        ? { ...state.telemetry, sttLatencyMs: entry.sttLatencyMs }
        : state.telemetry

    const nextPendingQuestion =
      entry.speaker === 'interviewer'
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

    if (!state.settings.overlay.incognitoMode) {
      void window.copilotApi.saveSession(updatedSession).then((sessions) => {
        set({ sessions })
      })
    }

    window.copilotApi.broadcastCompanionSnapshot({
      mode: state.mode,
      question: state.currentQuestion,
      answerMarkdown: state.currentAnswer,
      isStreaming: state.isStreaming,
      transcript: nextTranscript,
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
    window.copilotApi.broadcastCompanionSnapshot({
      mode: state.mode,
      question: state.currentQuestion,
      answerMarkdown: state.currentAnswer,
      isStreaming: state.isStreaming,
      transcript: nextTranscript,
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
    const prev = get().settings
    const llmChanged = JSON.stringify(prev.llm) !== JSON.stringify(next.llm)
    const sttChanged = JSON.stringify(prev.stt) !== JSON.stringify(next.stt)
    const saved = await window.copilotApi.saveSettings(next)
    const customKeyStatuses = await window.copilotApi.getCustomApiKeyStatuses()
    set((state) => ({
      settings: saved,
      customKeyStatuses,
      ...(sttChanged ? { runtimeSttProvider: null } : {}),
      telemetry: {
        ...state.telemetry,
        ...(llmChanged ? { activeLlmProvider: null, activeLlmModel: null } : {}),
        ...(sttChanged ? { activeSttProvider: null, activeSttModel: null } : {})
      }
    }))
  },

  setAudioCaptureMode: async (mode) => {
    const current = get().settings
    const next: AppSettings = {
      ...current,
      audio: applyAudioCaptureMode(current.audio, mode)
    }
    set({ settings: next })
    const saved = await window.copilotApi.saveSettings(next)
    set({ settings: saved })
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
          ...state.screenshotQueue.slice(-(limit - 1)),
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
    if (state.activeRequestId) {
      await window.copilotApi.abortLlmStream(state.activeRequestId)
    }

    const recentInterviewer = state.transcript
      .filter((t) => t.speaker === 'interviewer')
      .slice(-3)
      .map((t) => t.text)
      .join(' ')

    const question =
      options?.questionOverride?.trim() ||
      state.pendingAutoQuestion.trim() ||
      recentInterviewer ||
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

    const recentSlice = state.transcript.slice(-16)
    const olderSlice = state.transcript.slice(0, -16)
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

    const transcriptContext =
      olderOutline +
      recentSlice
        .map((t) => {
          const who = t.speakerLabel || (t.speaker === 'interviewer' ? 'Interviewer' : 'You')
          return `[${who}]: ${t.text}`
        })
        .join('\n')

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
      streamingStatusText: 'Retrieving personal context & connecting to LLM...',
      statusNotice: null,
      pendingAutoQuestion: '',
      telemetry: {
        ...state.telemetry,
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
      mode: effectiveMode,
      question,
      transcriptContext,
      imagesBase64,
      refineAction: options?.refineAction,
      previousAnswer: options?.previousAnswer,
      overrideSystemPrompt: options?.overrideSystemPrompt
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
        screenshotsCount: state.screenshotQueue.length,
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

      if (!state.settings.overlay.incognitoMode) {
        void window.copilotApi.saveSession(updatedSession).then((sessions) => {
          set({ sessions })
        })
      }
    }
  },

  clearActiveBuffer: async () => {
    const state = get()
    if (state.activeRequestId) {
      await window.copilotApi.abortLlmStream(state.activeRequestId)
    }
    set({
      currentQuestion: '',
      currentAnswer: '',
      pendingAutoQuestion: '',
      isStreaming: false,
      activeRequestId: null,
      streamingStatusText: null,
      screenshotQueue: [],
      statusNotice: null
    })
  },

  clearTranscript: () =>
    set({
      transcript: [],
      interviewerInterim: '',
      userInterim: '',
      pendingAutoQuestion: ''
    }),

  startNewSession: () => {
    const state = get()
    const fresh = createEmptySession(state.mode)
    set({
      currentSessionId: fresh.id,
      transcript: [],
      currentQuestion: '',
      currentAnswer: '',
      pendingAutoQuestion: '',
      screenshotQueue: [],
      statusNotice: null
    })
  },

  loadSession: (sessionId) => {
    const state = get()
    const found = state.sessions.find((s) => s.id === sessionId)
    if (!found) return
    const latestQa = found.qaItems[found.qaItems.length - 1]
    set({
      currentSessionId: found.id,
      mode: found.mode,
      transcript: found.transcript,
      currentQuestion: latestQa?.question ?? '',
      currentAnswer: latestQa?.answerMarkdown ?? '',
      activeTab: 'live'
    })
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
    const sessions = await window.copilotApi.saveSession(updated)
    set({ sessions })
  },

  deleteSession: async (sessionId) => {
    const sessions = await window.copilotApi.deleteSession(sessionId)
    set({ sessions })
  },

  wipeAllLocalData: async (includeKeys = false) => {
    const res = await window.copilotApi.wipeAllLocalData(includeKeys)
    const customKeyStatuses = await window.copilotApi.getCustomApiKeyStatuses()
    const fresh = createEmptySession(get().mode)
    set({
      documents: res.docs,
      sessions: res.sessions,
      keyStatuses: res.keyStatuses,
      customKeyStatuses,
      currentSessionId: fresh.id,
      transcript: [],
      currentQuestion: '',
      currentAnswer: '',
      pendingAutoQuestion: '',
      screenshotQueue: [],
      statusNotice: {
        type: 'info',
        text: includeKeys
          ? 'Cleared all local sessions, resume files, and API keys.'
          : 'Cleared all local sessions and resume files (API keys kept).'
      }
    })
  }
}))
