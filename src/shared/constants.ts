import type {
  AppSettings,
  AudioCaptureMode,
  AudioSettings,
  CustomApiProtocol,
  HotkeyAction,
  LanguageSimplicity,
  LLMProviderId,
  STTProviderId
} from './types'

export const LANGUAGE_SIMPLICITY_OPTIONS: {
  id: LanguageSimplicity
  label: string
  shortLabel: string
  description: string
}[] = [
  {
    id: 'simple-spoken',
    label: 'Simple Spoken',
    shortLabel: 'Simple',
    description: 'Short 8–14 word everyday spoken sentences in 3-part teleprompter format'
  },
  {
    id: 'balanced',
    label: 'Balanced',
    shortLabel: 'Balanced',
    description: 'Professional engineering tone with crisp bullet points'
  },
  {
    id: 'deep-technical',
    label: 'Deep Technical',
    shortLabel: 'Deep Tech',
    description: 'Full senior internals, architecture depth & tradeoffs'
  }
]

export const AUDIO_CAPTURE_MODES: {
  id: AudioCaptureMode
  label: string
  shortLabel: string
  description: string
}[] = [
  {
    id: 'system',
    label: 'System Only',
    shortLabel: 'Sys',
    description: 'Capture only system audio [Interviewer]'
  },
  {
    id: 'mic',
    label: 'Mic Only',
    shortLabel: 'Mic',
    description: 'Capture only your microphone [You]'
  },
  {
    id: 'both',
    label: 'Both',
    shortLabel: 'Both',
    description: 'Capture both system audio [Interviewer] and microphone [You]'
  }
]

export function getAudioCaptureMode(
  audio: Pick<AudioSettings, 'captureSystemAudio' | 'captureMicrophone'>
): AudioCaptureMode {
  if (audio.captureSystemAudio && audio.captureMicrophone) return 'both'
  if (audio.captureSystemAudio) return 'system'
  if (audio.captureMicrophone) return 'mic'
  return 'both'
}

export function applyAudioCaptureMode(
  audio: AudioSettings,
  mode: AudioCaptureMode
): AudioSettings {
  return {
    ...audio,
    captureSystemAudio: mode === 'system' || mode === 'both',
    captureMicrophone: mode === 'mic' || mode === 'both'
  }
}

export const DEFAULT_HOTKEYS: Record<HotkeyAction, string> = {
  toggleOverlay: 'CommandOrControl+Shift+H',
  toggleListening: 'CommandOrControl+Shift+L',
  forceAnswer: 'CommandOrControl+Shift+Space',
  regionSnip: 'CommandOrControl+Shift+S',
  fullScreenAnalyze: 'CommandOrControl+Shift+F',
  solveQueue: 'CommandOrControl+Shift+Enter',
  toggleGhost: 'CommandOrControl+Shift+G',
  toggleInteraction: 'CommandOrControl+Shift+I',
  opacityUp: 'CommandOrControl+Shift+Up',
  opacityDown: 'CommandOrControl+Shift+Down',
  clearBuffer: 'CommandOrControl+Shift+X',
  scrollDown: 'CommandOrControl+Shift+J',
  scrollUp: 'CommandOrControl+Shift+K',
  modeBehavioral: 'CommandOrControl+Shift+1',
  modeTechnical: 'CommandOrControl+Shift+2',
  modeCoding: 'CommandOrControl+Shift+3',
  modeSystemDesign: 'CommandOrControl+Shift+4',
  refineShorter: 'CommandOrControl+Shift+E',
  makeSimpler: 'CommandOrControl+Shift+M',
  toggleCueMode: 'CommandOrControl+Shift+B',
  moveLeft: 'CommandOrControl+Shift+Left',
  moveRight: 'CommandOrControl+Shift+Right',
  toggleHeadless: 'CommandOrControl+Shift+0'
}

export const HOTKEY_LABELS: Record<HotkeyAction, { label: string; category: string }> = {
  toggleOverlay: { label: 'Hide / Show Overlay', category: 'Overlay & Stealth' },
  toggleInteraction: { label: 'Passive Stealth ↔ Interactive Mode', category: 'Overlay & Stealth' },
  toggleGhost: { label: 'Toggle Click-Through (Ghost) Mode', category: 'Overlay & Stealth' },
  toggleHeadless: { label: 'Toggle Headless Phone-Only Mode', category: 'Overlay & Stealth' },
  opacityUp: { label: 'Increase Overlay Opacity', category: 'Overlay & Stealth' },
  opacityDown: { label: 'Decrease Overlay Opacity', category: 'Overlay & Stealth' },
  moveLeft: { label: 'Nudge Overlay Left (No Focus)', category: 'Overlay & Stealth' },
  moveRight: { label: 'Nudge Overlay Right (No Focus)', category: 'Overlay & Stealth' },
  toggleListening: { label: 'Start / Pause Live Listening', category: 'Capture & AI' },
  forceAnswer: { label: 'Force-Generate Answer Now', category: 'Capture & AI' },
  regionSnip: { label: 'Interactive Region Snip (Vision)', category: 'Capture & AI' },
  fullScreenAnalyze: { label: 'Full-Screen Capture & Analyze', category: 'Capture & AI' },
  solveQueue: { label: 'Solve All Queued Screenshots', category: 'Capture & AI' },
  clearBuffer: { label: 'Clear Answer & Question Buffer', category: 'Capture & AI' },
  scrollDown: { label: 'Scroll Answer Down', category: 'Navigation & Modes' },
  scrollUp: { label: 'Scroll Answer Up', category: 'Navigation & Modes' },
  refineShorter: { label: 'Refine Answer: Shorter Bullets', category: 'Navigation & Modes' },
  makeSimpler: { label: 'Make Answer Simpler (Spoken)', category: 'Navigation & Modes' },
  toggleCueMode: { label: 'Toggle Cue-Card Dim Mode', category: 'Overlay & Stealth' },
  modeBehavioral: { label: 'Mode: Behavioral (STAR)', category: 'Navigation & Modes' },
  modeTechnical: { label: 'Mode: Technical / Theory', category: 'Navigation & Modes' },
  modeCoding: { label: 'Mode: Coding / DSA', category: 'Navigation & Modes' },
  modeSystemDesign: { label: 'Mode: System Design', category: 'Navigation & Modes' }
}

export const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-20b'
export const GROQ_VISION_MODEL = 'qwen/qwen3.8-27b'
export const GROQ_WHISPER_MODEL = 'whisper-large-v3-turbo'
export const GROQ_MODEL_LABELS: Record<string, string> = {
  [GROQ_DEFAULT_MODEL]: 'GPT-OSS 20B · Default',
  'openai/gpt-oss-120b': 'GPT-OSS 120B',
  [GROQ_VISION_MODEL]: 'Qwen 3.8 27B · Text and images'
}
export const GROQ_CHAT_MODELS = Object.keys(GROQ_MODEL_LABELS)

export function normalizeGroqModel(value?: string): string {
  const model = typeof value === 'string' ? value.trim() : ''
  if (!model || model === 'llama-3.3-70b-versatile') return GROQ_DEFAULT_MODEL
  if (model === 'meta-llama/llama-4-scout-17b-16e-instruct') return GROQ_VISION_MODEL
  return model
}

export const LLM_PROVIDERS: {
  id: LLMProviderId
  name: string
  models: string[]
  supportsVision: boolean
  needsKey: boolean
}[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    models: [
      'gemini-4-hydrogen',
      'gemini-4-argon',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.1-pro-preview',
      'gemini-3-flash-preview',
      'gemini-flash-latest',
      'gemini-pro-latest',
      'gemini-2.5-flash',
      'gemini-2.5-pro'
    ],
    supportsVision: true,
    needsKey: true
  },
  {
    id: 'groq',
    name: 'Groq Cloud',
    models: GROQ_CHAT_MODELS,
    supportsVision: true,
    needsKey: true
  },
  {
    id: 'openai',
    name: 'OpenAI',
    models: [
      'gpt-6-luna',
      'gpt-6.1-terra',
      'gpt-6.2-sol',
      'gpt-6.3-astra',
      'gpt-5.6-luna',
      'gpt-5.6-sol'
    ],
    supportsVision: true,
    needsKey: true
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    models: ['claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    supportsVision: true,
    needsKey: true
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    models: [
      'anthropic/claude-3.7-sonnet',
      'google/gemini-2.5-flash',
      'openai/gpt-6-luna',
      'deepseek/deepseek-chat'
    ],
    supportsVision: true,
    needsKey: true
  },
  {
    id: 'ollama',
    name: 'Ollama',
    models: ['llama3.2', 'qwen2.5vl', 'llava', 'llama3.2-vision'],
    supportsVision: true,
    needsKey: false
  },
  {
    id: 'custom',
    name: 'Custom API (Add Any Endpoint)',
    models: [],
    supportsVision: true,
    needsKey: false
  }
]

export interface CustomApiPreset {
  name: string
  protocol: CustomApiProtocol
  baseUrl: string
  model: string
  supportsVision: boolean
  needsKey: boolean
  note: string
}

export const CUSTOM_API_PRESETS: CustomApiPreset[] = [
  {
    name: 'DeepSeek',
    protocol: 'openai-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    supportsVision: false,
    needsKey: true,
    note: 'DeepSeek V3 / Reasoner'
  },
  {
    name: 'xAI Grok',
    protocol: 'openai-chat',
    baseUrl: 'https://api.x.ai/v1',
    model: 'grok-3-mini',
    supportsVision: true,
    needsKey: true,
    note: 'xAI API (OpenAI-compatible)'
  },
  {
    name: 'Mistral AI',
    protocol: 'openai-chat',
    baseUrl: 'https://api.mistral.ai/v1',
    model: 'mistral-small-latest',
    supportsVision: true,
    needsKey: true,
    note: 'Mistral Cloud API'
  },
  {
    name: 'Together AI',
    protocol: 'openai-chat',
    baseUrl: 'https://api.together.xyz/v1',
    model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
    supportsVision: false,
    needsKey: true,
    note: 'Fast open-weights inference'
  },
  {
    name: 'Fireworks AI',
    protocol: 'openai-chat',
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    model: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    supportsVision: false,
    needsKey: true,
    note: 'Sub-second open models'
  },
  {
    name: 'Cerebras',
    protocol: 'openai-chat',
    baseUrl: 'https://api.cerebras.ai/v1',
    model: 'llama-3.3-70b',
    supportsVision: false,
    needsKey: true,
    note: 'Ultra-fast Cerebras Cloud'
  },
  {
    name: 'Perplexity',
    protocol: 'openai-chat',
    baseUrl: 'https://api.perplexity.ai',
    model: 'sonar',
    supportsVision: false,
    needsKey: true,
    note: 'Live web-grounded answers'
  },
  {
    name: 'LM Studio / vLLM',
    protocol: 'openai-chat',
    baseUrl: 'http://localhost:1234/v1',
    model: 'local-model',
    supportsVision: true,
    needsKey: false,
    note: 'Local OpenAI-compatible server'
  },
  {
    name: 'Anthropic Proxy',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-3-7-sonnet-latest',
    supportsVision: true,
    needsKey: true,
    note: 'Custom /v1/messages endpoint'
  },
  {
    name: 'Blank Custom API',
    protocol: 'openai-chat',
    baseUrl: '',
    model: '',
    supportsVision: true,
    needsKey: true,
    note: 'Any OpenAI or Anthropic URL'
  }
]

export const STT_MODEL_OPTIONS: Record<
  Exclude<STTProviderId, 'web-speech'>,
  string[]
> = {
  'groq-whisper': [GROQ_WHISPER_MODEL, 'whisper-large-v3'],
  'openai-whisper': ['gpt-transcribe'],
  deepgram: ['nova-3', 'nova-2', 'nova-2-meeting', 'nova-2-phonecall'],
  'gemini-transcribe': [
    'gemini-3.5-transcribe',
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
    'gemini-4-argon',
    'gemini-4-neon',
    'gemini-4-carbon',
    'gemini-3.8-flash',
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.1-flash-lite',
    'gemini-3-flash-preview',
    'gemini-flash-latest',
    'gemini-flash-lite-latest'
  ],
  'gemini-live-transcribe': [
    'gemini-3.5-transcribe-live',
    'gemini-4-live',
    'gemini-4-live-translate',
    'gemini-3.8-live',
    'gemini-3.8-live-extended-thinking',
    'gemini-3.1-flash-live-preview',
    'gemini-3.5-live-translate-preview'
  ],
  'local-whisper': [
    'Systran/faster-whisper-small',
    'Systran/faster-whisper-base',
    'Systran/faster-whisper-medium',
    'Systran/faster-whisper-large-v3',
    'large-v3-turbo'
  ]
}

export const STT_PROVIDERS: {
  id: STTProviderId
  name: string
  description: string
  needsKey: boolean
  keyHint?: string
}[] = [
  {
    id: 'groq-whisper',
    name: 'Groq Whisper',
    description: 'Transcribes microphone and system audio after a short pause.',
    needsKey: true,
    keyHint: 'Uses the same Groq API key as GPT-OSS answers.'
  },
  {
    id: 'gemini-transcribe',
    name: 'Google Gemini Transcribe (3.5 Transcribe / Flash-Lite)',
    description: 'Dedicated Gemini 3.5 Transcribe + Gemini 4 & 3.x audio STT',
    needsKey: true,
    keyHint: 'Uses Google Gemini API Key (Free Tier available)'
  },
  {
    id: 'gemini-live-transcribe',
    name: 'Google Gemini Live (Real-Time Streaming WSS)',
    description: 'Real-time interim + final streaming STT via Gemini Live API (auto-sleeps on silence)',
    needsKey: true,
    keyHint: 'Uses Google Gemini API Key (Free Tier available)'
  },
  {
    id: 'openai-whisper',
    name: 'OpenAI Audio (gpt-transcribe)',
    description: 'High-accuracy OpenAI speech-to-text transcription model',
    needsKey: true,
    keyHint: 'Uses OpenAI API Key'
  },
  {
    id: 'deepgram',
    name: 'Deepgram Streaming WebSocket (nova-3 / nova-2)',
    description: 'Real-time interim + final streaming transcripts over WSS',
    needsKey: true,
    keyHint: 'Uses Deepgram API Key'
  },
  {
    id: 'local-whisper',
    name: 'Custom / Local Whisper API (Any URL)',
    description: 'Any local or cloud OpenAI-compatible /v1/audio/transcriptions endpoint',
    needsKey: false,
    keyHint: 'Works with faster-whisper, whisper.cpp, or any custom Whisper URL (+ optional API key)'
  },
  {
    id: 'web-speech',
    name: 'Browser Web Speech Fallback (Mic Only)',
    description: 'Zero-key Chrome SpeechRecognition fallback for mic testing',
    needsKey: false,
    keyHint: 'Mic only — does not capture system audio'
  }
]

export const DEFAULT_SETTINGS: AppSettings = {
  audio: {
    micDeviceId: 'default',
    captureSystemAudio: true,
    captureMicrophone: true,
    vadThresholdDb: -50,
    silenceDurationMs: 450,
    minSpeechDurationMs: 200,
    maxChunkDurationMs: 6500,
    autoTriggerAnswer: true,
    earlyTranscription: true,
    autoQuestionLlmCheck: false
  },
  stt: {
    provider: 'groq-whisper',
    language: 'en',
    groqModel: GROQ_WHISPER_MODEL,
    openaiModel: 'gpt-transcribe',
    deepgramModel: 'nova-3',
    geminiTranscribeModel: 'gemini-3.5-transcribe',
    geminiLiveModel: 'gemini-3.5-transcribe-live',
    localWhisperUrl: 'http://localhost:8000/v1/audio/transcriptions',
    localWhisperModel: 'Systran/faster-whisper-small',
    autoFallback: true,
    enableDiarization: true
  },
  llm: {
    provider: 'groq',
    offline: false,
    models: {
      gemini: 'gemini-3.5-flash-lite',
      groq: GROQ_DEFAULT_MODEL,
      openai: 'gpt-6-luna',
      anthropic: 'claude-3-7-sonnet-latest',
      openrouter: 'anthropic/claude-3.7-sonnet',
      ollama: 'llama3.2',
      custom: ''
    },
    ollamaBaseUrl: 'http://localhost:11434',
    openrouterCustomModel: 'anthropic/claude-3.7-sonnet',
    customApis: [],
    activeCustomApiId: '',
    geminiThinkingLevel: 'minimal',
    temperature: 0.3,
    maxTokens: 1400,
    autoFallback: true
  },
  persona: {
    preferredLanguage: 'Python',
    yearsExperience: '4 years',
    targetRole: 'Senior Software Engineer',
    languageSimplicity: 'simple-spoken',
    toneInstructions:
      'Conversational spoken answers with short clear points and bold anchor triggers.',
    avoidPhrases: 'furthermore, utilize, mitigate, leverage, comprehensive, synergy, delve, paradigm shift, tapestry',
    useOllamaEmbeddings: false,
    ollamaEmbeddingModel: 'nomic-embed-text'
  },
  overlay: {
    opacity: 0.9,
    fontSize: 16,
    autoScroll: false,
    compactMode: false,
    cueMode: false,
    contentProtection: true,
    stealthTrayHidden: false,
    autoPassiveOnListen: false,
    companionPort: 45812,
    incognitoMode: false,
    captureResolution: 'fast',
    maxScreenshotQueue: 8,
    targetDisplayId: 'active',
    includeDiagrams: true
  },
  hotkeys: { ...DEFAULT_HOTKEYS }
}

export const SAMPLE_TEST_QUESTIONS = [
  {
    label: 'Behavioral (Conflict)',
    mode: 'behavioral' as const,
    question:
      'Tell me about a time you strongly disagreed with an architectural decision and how you resolved it.'
  },
  {
    label: 'System Design (Rate Limiter)',
    mode: 'system-design' as const,
    question:
      'Design a distributed API rate limiter handling 500k requests per second across multiple regions.'
  },
  {
    label: 'Coding / DSA (LRU Cache)',
    mode: 'coding' as const,
    question:
      'Implement an O(1) LRU Cache with get(key) and put(key, value), and explain how you would make it thread-safe.'
  },
  {
    label: 'Technical (React / Async)',
    mode: 'technical' as const,
    question:
      'How do you diagnose and eliminate memory leaks and stale closures in high-frequency streaming React UIs?'
  }
]
