import { contextBridge, ipcRenderer } from 'electron'
import type {
  ActiveTab,
  ApiKeysPayload,
  ApiKeyStatus,
  AppSettings,
  CodeRunRequest,
  CodeRunResult,
  CompanionRemoteCommand,
  CompanionSnapshot,
  CompanionStatus,
  ContextDocument,
  CustomApiKeyStatus,
  CustomApiProfile,
  CustomApiTestResult,
  DeepgramStreamEvent,
  DisplayInfo,
  DocumentKind,
  HotkeyAction,
  HotkeyStatus,
  HotkeyTriggeredPayload,
  InterviewSession,
  LiveTranscriptEvent,
  LLMStreamEvent,
  LLMStreamRequest,
  OfflineReadinessResult,
  RagRetrievedChunk,
  ScreenCaptureResult,
  SelfCaptureProofResult,
  SnipperInitPayload,
  SpeakerRole,
  StealthStatus,
  STTTranscribeRequest,
  STTTranscribeResult,
  UpdateCheckResult
} from '../shared/types'

const api = {
  // Storage & Secrets
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('storage:get-settings'),
  saveSettings: (settings: AppSettings): Promise<AppSettings> =>
    ipcRenderer.invoke('storage:save-settings', settings),
  getKeyStatuses: (): Promise<ApiKeyStatus[]> =>
    ipcRenderer.invoke('storage:get-key-statuses'),
  setApiKey: (provider: keyof ApiKeysPayload, value: string): Promise<ApiKeyStatus[]> =>
    ipcRenderer.invoke('storage:set-api-key', { provider, value }),
  addApiKey: (provider: keyof ApiKeysPayload, value: string): Promise<ApiKeyStatus[]> =>
    ipcRenderer.invoke('storage:add-api-key', { provider, value }),
  removeApiKey: (provider: keyof ApiKeysPayload, index: number): Promise<ApiKeyStatus[]> =>
    ipcRenderer.invoke('storage:remove-api-key', { provider, index }),
  getCustomApiKeyStatuses: (): Promise<CustomApiKeyStatus[]> =>
    ipcRenderer.invoke('storage:get-custom-key-statuses'),
  setCustomApiKey: (id: string, value: string): Promise<CustomApiKeyStatus[]> =>
    ipcRenderer.invoke('storage:set-custom-key', { id, value }),
  addCustomApiKey: (id: string, value: string): Promise<CustomApiKeyStatus[]> =>
    ipcRenderer.invoke('storage:add-custom-key', { id, value }),
  removeCustomApiKey: (id: string, index: number): Promise<CustomApiKeyStatus[]> =>
    ipcRenderer.invoke('storage:remove-custom-key', { id, index }),
  getSessions: (): Promise<InterviewSession[]> => ipcRenderer.invoke('storage:get-sessions'),
  saveSession: (session: InterviewSession): Promise<InterviewSession[]> =>
    ipcRenderer.invoke('storage:save-session', session),
  upsertSession: (session: InterviewSession): Promise<boolean> =>
    ipcRenderer.invoke('storage:upsert-session', session),
  deleteSession: (sessionId: string): Promise<InterviewSession[]> =>
    ipcRenderer.invoke('storage:delete-session', sessionId),
  wipeAllLocalData: (
    includeKeys = false
  ): Promise<{
    settings: AppSettings
    customKeyStatuses: CustomApiKeyStatus[]
    docs: ContextDocument[]
    sessions: InterviewSession[]
    keyStatuses: ApiKeyStatus[]
  }> => ipcRenderer.invoke('storage:wipe-all', includeKeys),
  exportSessionMarkdown: (
    defaultFilename: string,
    content: string
  ): Promise<{ saved: boolean; filePath?: string }> =>
    ipcRenderer.invoke('session:export-markdown', { defaultFilename, content }),

  // Screen Capture & Snipper
  listDisplays: (): Promise<DisplayInfo[]> => ipcRenderer.invoke('screen:list-displays'),
  captureFullScreen: (resolutionOverride?: 'fast' | 'crisp'): Promise<ScreenCaptureResult> =>
    ipcRenderer.invoke('screen:capture-full', resolutionOverride),
  openSnipper: (): Promise<boolean> => ipcRenderer.invoke('screen:open-snipper'),
  submitSnipCrop: (dataUrl: string): Promise<boolean> =>
    ipcRenderer.invoke('snipper:submit-crop', dataUrl),
  cancelSnip: (): Promise<boolean> => ipcRenderer.invoke('snipper:cancel'),

  // Speech-to-Text
  warmGroqConnection: (listening = true): void =>
    ipcRenderer.send('groq:warm-connection', listening),
  transcribeAudioChunk: (req: STTTranscribeRequest): Promise<STTTranscribeResult> =>
    ipcRenderer.invoke('stt:transcribe', req),
  cancelSpeechPreview: (id: string): void => ipcRenderer.send('stt:cancel-preview', id),
  startLiveSttStream: (speaker: SpeakerRole, streamId?: string): Promise<boolean> =>
    ipcRenderer.invoke('stt:live:start', speaker, streamId),
  sendLiveSttPcm: (speaker: SpeakerRole, pcmBuffer: ArrayBuffer): void =>
    ipcRenderer.send('stt:live:chunk', { speaker, pcmBuffer }),
  endLiveSttTurn: (speaker: SpeakerRole): void =>
    ipcRenderer.send('stt:live:end-turn', speaker),
  stopLiveSttStream: (speaker?: SpeakerRole): Promise<boolean> =>
    ipcRenderer.invoke('stt:live:stop', speaker),
  startDeepgramStream: (speaker: SpeakerRole): Promise<boolean> =>
    ipcRenderer.invoke('stt:deepgram:start', speaker),
  sendDeepgramPcm: (speaker: SpeakerRole, pcmBuffer: ArrayBuffer): void =>
    ipcRenderer.send('stt:deepgram:chunk', { speaker, pcmBuffer }),
  stopDeepgramStream: (speaker?: SpeakerRole): Promise<boolean> =>
    ipcRenderer.invoke('stt:deepgram:stop', speaker),

  // RAG Context Hub
  listDocs: (): Promise<ContextDocument[]> => ipcRenderer.invoke('rag:list-docs'),
  openAndIngestFiles: (
    kind: DocumentKind
  ): Promise<{ docs: ContextDocument[]; added: ContextDocument[] }> =>
    ipcRenderer.invoke('rag:open-and-ingest-files', kind),
  ingestBuffer: (
    name: string,
    kind: DocumentKind,
    buffer: ArrayBuffer
  ): Promise<{ docs: ContextDocument[]; added: ContextDocument[] }> =>
    ipcRenderer.invoke('rag:ingest-buffer', { name, kind, buffer }),
  ingestText: (
    name: string,
    kind: DocumentKind,
    text: string
  ): Promise<{ docs: ContextDocument[]; added: ContextDocument[] }> =>
    ipcRenderer.invoke('rag:ingest-text', { name, kind, text }),
  deleteDoc: (docId: string): Promise<ContextDocument[]> =>
    ipcRenderer.invoke('rag:delete-doc', docId),
  retrieveRag: (query: string, topK?: number): Promise<RagRetrievedChunk[]> =>
    ipcRenderer.invoke('rag:retrieve', { query, topK }),

  // LLM Router & Streaming
  getOllamaTags: (baseUrl?: string): Promise<string[]> =>
    ipcRenderer.invoke('llm:ollama-tags', baseUrl),
  testCustomApi: (
    profile: CustomApiProfile,
    apiKeyOverride?: string
  ): Promise<CustomApiTestResult> =>
    ipcRenderer.invoke('llm:test-custom-api', { profile, apiKeyOverride }),
  startLlmStream: (req: LLMStreamRequest): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('llm:stream-start', req),
  prepareSpokenAnswer: (req: LLMStreamRequest): Promise<void> =>
    ipcRenderer.invoke('llm:prepare-spoken', req),
  abortLlmStream: (requestId?: string): Promise<boolean> =>
    ipcRenderer.invoke('llm:stream-abort', requestId),
  checkIsQuestion: (utterance: string): Promise<boolean> =>
    ipcRenderer.invoke('llm:check-is-question', utterance),
  generateDebrief: (session: InterviewSession): Promise<string> =>
    ipcRenderer.invoke('llm:generate-debrief', session),

  // Stealth & Window Controls
  getStealthStatus: (): Promise<StealthStatus> => ipcRenderer.invoke('stealth:get-status'),
  setInteractionMode: (mode: 'passive' | 'interactive'): Promise<StealthStatus> =>
    ipcRenderer.invoke('stealth:set-interaction-mode', mode),
  setContentProtection: (enabled: boolean): Promise<StealthStatus> =>
    ipcRenderer.invoke('stealth:set-content-protection', enabled),
  setGhostMode: (enabled: boolean): Promise<StealthStatus> =>
    ipcRenderer.invoke('stealth:set-ghost', enabled),
  setTrayHidden: (hidden: boolean): Promise<StealthStatus> =>
    ipcRenderer.invoke('stealth:set-tray-hidden', hidden),
  setHeadlessMode: (hidden: boolean): Promise<StealthStatus> =>
    ipcRenderer.invoke('stealth:set-headless', hidden),
  resetFocusCounter: (): Promise<StealthStatus> =>
    ipcRenderer.invoke('stealth:reset-focus-counter'),
  runCaptureProof: (): Promise<SelfCaptureProofResult> =>
    ipcRenderer.invoke('stealth:run-capture-proof'),
  setWindowOpacity: (opacity: number): Promise<number> =>
    ipcRenderer.invoke('window:set-opacity', opacity),
  setCompactMode: (compact: boolean): Promise<boolean> =>
    ipcRenderer.invoke('window:set-compact', compact),
  getWindowBounds: (): Promise<{ x: number; y: number; width: number; height: number } | null> =>
    ipcRenderer.invoke('window:get-bounds'),
  setWindowSize: (
    width: number,
    height: number
  ): Promise<{ width: number; height: number } | null> =>
    ipcRenderer.invoke('window:set-size', { width, height }),
  minimizeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:minimize'),
  hideWindow: (): Promise<boolean> => ipcRenderer.invoke('window:hide'),

  // Local Code Runner & App Checks
  runCodeSnippet: (req: CodeRunRequest): Promise<CodeRunResult> =>
    ipcRenderer.invoke('code:run-snippet', req),
  checkForUpdates: (): Promise<UpdateCheckResult> => ipcRenderer.invoke('app:check-updates'),
  checkOfflineReadiness: (): Promise<OfflineReadinessResult> =>
    ipcRenderer.invoke('app:check-offline-readiness'),

  // Hotkeys
  getHotkeyStatuses: (): Promise<Record<HotkeyAction, HotkeyStatus>> =>
    ipcRenderer.invoke('hotkeys:get-statuses'),
  updateHotkeys: (
    hotkeys: Record<HotkeyAction, string>
  ): Promise<Record<HotkeyAction, HotkeyStatus>> =>
    ipcRenderer.invoke('hotkeys:update', hotkeys),

  // LAN Companion Server
  startCompanion: (port?: number): Promise<CompanionStatus> =>
    ipcRenderer.invoke('companion:start', port),
  stopCompanion: (): Promise<CompanionStatus> => ipcRenderer.invoke('companion:stop'),
  getCompanionStatus: (): Promise<CompanionStatus> =>
    ipcRenderer.invoke('companion:status'),
  rotateCompanionPin: (): Promise<CompanionStatus> =>
    ipcRenderer.invoke('companion:rotate-pin'),
  broadcastCompanionSnapshot: (snapshot: CompanionSnapshot): void =>
    ipcRenderer.send('companion:broadcast-snapshot', snapshot),

  // Event Subscriptions
  onLlmStreamEvent: (cb: (event: LLMStreamEvent) => void): (() => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: LLMStreamEvent): void => cb(data)
    ipcRenderer.on('llm:stream-event', handler)
    return () => ipcRenderer.removeListener('llm:stream-event', handler)
  },
  onLiveSttEvent: (cb: (event: LiveTranscriptEvent) => void): (() => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: LiveTranscriptEvent): void =>
      cb(data)
    ipcRenderer.on('stt:live-event', handler)
    return () => ipcRenderer.removeListener('stt:live-event', handler)
  },
  onDeepgramEvent: (cb: (event: DeepgramStreamEvent) => void): (() => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: DeepgramStreamEvent): void =>
      cb(data)
    ipcRenderer.on('stt:deepgram-event', handler)
    return () => ipcRenderer.removeListener('stt:deepgram-event', handler)
  },
  onHotkeyTriggered: (cb: (payload: HotkeyTriggeredPayload) => void): (() => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: HotkeyTriggeredPayload): void =>
      cb(data)
    ipcRenderer.on('hotkey:triggered', handler)
    return () => ipcRenderer.removeListener('hotkey:triggered', handler)
  },
  onStealthStatusChanged: (cb: (status: StealthStatus) => void): (() => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: StealthStatus): void => cb(data)
    ipcRenderer.on('stealth:status-changed', handler)
    return () => ipcRenderer.removeListener('stealth:status-changed', handler)
  },
  onOpacityChanged: (cb: (opacity: number) => void): (() => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: number): void => cb(data)
    ipcRenderer.on('window:opacity-changed', handler)
    return () => ipcRenderer.removeListener('window:opacity-changed', handler)
  },
  onSnippedImage: (
    cb: (payload: { dataUrl: string; createdAt: number }) => void
  ): (() => void) => {
    const handler = (
      _ev: Electron.IpcRendererEvent,
      data: { dataUrl: string; createdAt: number }
    ): void => cb(data)
    ipcRenderer.on('screen:snipped-image', handler)
    return () => ipcRenderer.removeListener('screen:snipped-image', handler)
  },
  onFullScreenCaptured: (cb: (payload: ScreenCaptureResult) => void): (() => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: ScreenCaptureResult): void =>
      cb(data)
    ipcRenderer.on('screen:full-captured', handler)
    return () => ipcRenderer.removeListener('screen:full-captured', handler)
  },
  onNavigateTab: (cb: (tab: ActiveTab) => void): (() => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, tab: ActiveTab): void => cb(tab)
    ipcRenderer.on('ui:navigate-tab', handler)
    return () => ipcRenderer.removeListener('ui:navigate-tab', handler)
  },
  onSnipperInit: (cb: (payload: SnipperInitPayload) => void): (() => void) => {
    const handler = (_ev: Electron.IpcRendererEvent, data: SnipperInitPayload): void =>
      cb(data)
    ipcRenderer.on('snipper:init', handler)
    return () => ipcRenderer.removeListener('snipper:init', handler)
  },
  onCompanionCommand: (cb: (cmd: CompanionRemoteCommand) => void): (() => void) => {
    const handler = (
      _ev: Electron.IpcRendererEvent,
      data: CompanionRemoteCommand
    ): void => cb(data)
    ipcRenderer.on('companion:command', handler)
    return () => ipcRenderer.removeListener('companion:command', handler)
  }
}

export type CopilotApi = typeof api

contextBridge.exposeInMainWorld('copilotApi', api)
