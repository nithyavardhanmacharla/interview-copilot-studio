export type InterviewMode = 'behavioral' | 'technical' | 'coding' | 'system-design' | 'mock'

export type RefineAction =
  | 'shorter'
  | 'deeper'
  | 'example'
  | 'simple'
  | 'add-code'
  | 'add-diagram'

export type ActiveTab = 'live' | 'transcript' | 'context' | 'mock' | 'history' | 'settings'

export type LLMProviderId =
  | 'gemini'
  | 'groq'
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'ollama'
  | 'custom'

export type CustomApiProtocol = 'openai-chat' | 'anthropic-messages'

export interface CustomApiProfile {
  id: string
  name: string
  protocol: CustomApiProtocol
  baseUrl: string
  model: string
  supportsVision: boolean
  needsKey: boolean
  headersJson?: string
}

export interface ApiKeySlotPreview {
  index: number
  maskedPreview: string
}

export interface ApiKeyStatus {
  provider: keyof ApiKeysPayload
  configured: boolean
  maskedPreview: string
  encryptionAvailable: boolean
  keyCount: number
  keys: ApiKeySlotPreview[]
}

export interface CustomApiKeyStatus {
  id: string
  configured: boolean
  maskedPreview: string
  encryptionAvailable: boolean
  keyCount: number
  keys: ApiKeySlotPreview[]
}

export interface CustomApiTestResult {
  ok: boolean
  latencyMs?: number
  resolvedUrl?: string
  sampleReply?: string
  availableModels?: string[]
  error?: string
}

export type STTProviderId =
  | 'groq-whisper'
  | 'openai-whisper'
  | 'deepgram'
  | 'gemini-transcribe'
  | 'gemini-live-transcribe'
  | 'local-whisper'
  | 'web-speech'

export type ProgrammingLanguage = 'Python' | 'C++' | 'Java' | 'TypeScript' | 'C'

export type LanguageSimplicity = 'simple-spoken' | 'balanced' | 'deep-technical'

export type SpeakerRole = 'interviewer' | 'user'

export type AudioCaptureMode = 'system' | 'mic' | 'both'

export type HotkeyAction =
  | 'toggleOverlay'
  | 'toggleListening'
  | 'forceAnswer'
  | 'regionSnip'
  | 'fullScreenAnalyze'
  | 'solveQueue'
  | 'toggleGhost'
  | 'toggleInteraction'
  | 'opacityUp'
  | 'opacityDown'
  | 'clearBuffer'
  | 'scrollDown'
  | 'scrollUp'
  | 'modeBehavioral'
  | 'modeTechnical'
  | 'modeCoding'
  | 'modeSystemDesign'
  | 'refineShorter'
  | 'makeSimpler'
  | 'toggleCueMode'
  | 'moveLeft'
  | 'moveRight'
  | 'toggleHeadless'

export interface HotkeyStatus {
  accelerator: string
  registered: boolean
  error?: string
}

export interface ApiKeysPayload {
  gemini?: string
  groq?: string
  openai?: string
  anthropic?: string
  openrouter?: string
  deepgram?: string
  customStt?: string
}

export interface AudioSettings {
  micDeviceId: string
  captureSystemAudio: boolean
  captureMicrophone: boolean
  vadThresholdDb: number // e.g., -45 dB
  silenceDurationMs: number // e.g., 1600 ms
  minSpeechDurationMs: number // filter clicks/coughs shorter than this
  maxChunkDurationMs: number // e.g., 8000 ms
  autoTriggerAnswer: boolean
  earlyTranscription?: boolean
  autoQuestionLlmCheck: boolean
}

export interface STTSettings {
  provider: STTProviderId
  language: string
  groqModel: string
  openaiModel: string
  deepgramModel: string
  geminiTranscribeModel: string
  geminiLiveModel: string
  localWhisperUrl: string
  localWhisperModel: string
  autoFallback: boolean
  enableDiarization: boolean
}

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'

export interface LLMSettings {
  provider: LLMProviderId
  offline: boolean
  previousProviders?: { llm: LLMProviderId; stt: STTProviderId }
  models: Record<LLMProviderId, string>
  ollamaBaseUrl: string
  openrouterCustomModel: string
  customApis: CustomApiProfile[]
  activeCustomApiId: string
  geminiThinkingLevel: GeminiThinkingLevel
  temperature: number
  maxTokens: number
  autoFallback: boolean
}

export interface PersonaSettings {
  preferredLanguage: ProgrammingLanguage
  yearsExperience: string
  targetRole: string
  languageSimplicity: LanguageSimplicity
  toneInstructions: string
  avoidPhrases: string
  useOllamaEmbeddings: boolean
  ollamaEmbeddingModel: string
}

export interface OverlaySettings {
  opacity: number // 0.3 to 1.0
  fontSize: number // 12 to 20
  autoScroll: boolean
  compactMode: boolean
  cueMode: boolean
  contentProtection: boolean
  stealthTrayHidden: boolean
  autoPassiveOnListen: boolean
  companionPort: number
  incognitoMode: boolean
  captureResolution: 'fast' | 'crisp'
  maxScreenshotQueue: number
  targetDisplayId: string
  includeDiagrams: boolean
}

export interface AppSettings {
  audio: AudioSettings
  stt: STTSettings
  llm: LLMSettings
  persona: PersonaSettings
  overlay: OverlaySettings
  hotkeys: Record<HotkeyAction, string>
}

export interface TranscriptEntry {
  id: string
  speaker: SpeakerRole
  speakerLabel?: string
  text: string
  timestamp: number
  /** Last voiced frame before a detected pause, in Unix milliseconds. */
  speechEndedAt?: number
  isFinal: boolean
  sttLatencyMs?: number
  provider?: string
}

export interface ScreenshotItem {
  id: string
  dataUrl: string
  label: string
  createdAt: number
}

export interface QAItem {
  id: string
  question: string
  mode: InterviewMode
  answerMarkdown: string
  createdAt: number
  ttftMs?: number
  totalMs?: number
  sttLatencyMs?: number
  screenshotsCount: number
  ragSources: string[]
}

export interface InterviewSession {
  id: string
  title: string
  startedAt: number
  updatedAt: number
  mode: InterviewMode
  transcript: TranscriptEntry[]
  qaItems: QAItem[]
  screenshots: ScreenshotItem[]
  debriefMarkdown?: string
}

export type DocumentKind = 'resume' | 'jd' | 'project'

export interface ContextDocument {
  id: string
  name: string
  kind: DocumentKind
  fileType: string
  sizeBytes: number
  charCount: number
  chunkCount: number
  createdAt: number
  preview: string
  fullText: string
}

export interface RagRetrievedChunk {
  chunkId: string
  docId: string
  docName: string
  kind: DocumentKind
  text: string
  score: number
}

export interface StealthStatus {
  platform: string
  hwndHex: string
  displayAffinity: number
  displayAffinityLabel:
    | 'True Invisible (0x11)'
    | 'Monitor Only / Black Box (0x01)'
    | 'Visible (0x00)'
    | 'Unsupported'
  contentProtectionEnabled: boolean
  isToolWindow: boolean
  isAppWindowRemoved: boolean
  isNoActivate: boolean
  isExTransparent: boolean
  clickThroughEnabled: boolean
  interactionMode: 'passive' | 'interactive'
  isTopMost: boolean
  focusStealCount: number
  lastFocusEventAt: number | null
  trayHidden: boolean
  headlessHidden: boolean
  lastVerifiedAt: number
}

export interface CompanionStatus {
  running: boolean
  port: number
  pin: string
  urls: string[]
  qrDataUrl: string
  connectedClients: number
  error?: string
}

export interface LLMStreamRequest {
  requestId: string
  speechEndedAt?: number
  mode: InterviewMode
  question: string
  transcriptContext: string
  imagesBase64?: string[] // data URLs or raw base64
  refineAction?: RefineAction
  previousAnswer?: string
  mockHistory?: { role: 'user' | 'assistant'; content: string }[]
  overrideSystemPrompt?: string
}

export interface LLMStreamEvent {
  requestId: string
  type: 'status' | 'ttft' | 'delta' | 'done' | 'error'
  text?: string
  statusText?: string
  ttftMs?: number
  totalMs?: number
  ragSources?: string[]
  provider?: LLMProviderId
  model?: string
  fallbackNotice?: string
  error?: string
}

export interface STTTranscribeRequest {
  previewId?: string
  audioBuffer: ArrayBuffer
  mimeType: string
  speaker: SpeakerRole
  durationMs: number
  providerOverride?: STTProviderId
}

export interface STTTranscribeResult {
  text: string
  latencyMs: number
  provider: STTProviderId
  model?: string
  fallbackNotice?: string
  error?: string
}

export interface LiveTranscriptEvent {
  streamId?: string
  speaker: SpeakerRole
  speakerLabel?: string
  text: string
  isFinal: boolean
  latencyMs: number
  provider: STTProviderId
  model?: string
  fallbackNotice?: string
  fallbackToBatchProvider?: STTProviderId
  error?: string
}

export interface CompanionRemoteCommand {
  action:
    | 'ask'
    | 'stop'
    | 'clear'
    | 'refine'
    | 'mode'
    | 'toggle-listen'
    | 'snip'
    | 'full-screen'
  refineAction?: RefineAction
  mode?: InterviewMode
  question?: string
}

export interface DisplayInfo {
  id: string
  label: string
  width: number
  height: number
  isPrimary: boolean
  isCurrent: boolean
}

export interface CodeRunRequest {
  language: string
  code: string
  stdin?: string
}

export interface CodeRunResult {
  ok: boolean
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  durationMs: number
  runtimeUsed: string
}

export interface UpdateCheckResult {
  currentVersion: string
  latestVersion?: string
  updateAvailable: boolean
  releaseUrl?: string
  releaseNotes?: string
  error?: string
}

export interface OfflineReadinessResult {
  ollama: {
    reachable: boolean
    baseUrl: string
    models: string[]
    visionModels: string[]
    embeddingModels: string[]
    error?: string
  }
  localWhisper: {
    reachable: boolean
    url: string
    statusCode?: number
    error?: string
  }
}

export type DeepgramStreamEvent = LiveTranscriptEvent

export interface ScreenCaptureResult {
  dataUrl: string
  width: number
  height: number
  displayId: string
}

export interface SelfCaptureProofResult {
  thumbnailDataUrl: string
  displayCount: number
  capturedAt: number
  stealthBefore: StealthStatus
  stealthAfter: StealthStatus
}

export interface CompanionSnapshot {
  mode: InterviewMode
  question: string
  answerMarkdown: string
  isStreaming: boolean
  transcript: TranscriptEntry[]
  ttftMs?: number
  sttLatencyMs?: number
}

export interface HotkeyTriggeredPayload {
  action: HotkeyAction
  timestamp: number
}

export interface SnipperInitPayload {
  screenshotDataUrl: string
  width: number
  height: number
  scaleFactor: number
}
