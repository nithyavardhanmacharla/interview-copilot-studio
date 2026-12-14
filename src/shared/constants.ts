import type {
  AppSettings,
  AudioCaptureMode,
  AudioSettings,
  HotkeyAction,
  LLMProviderId,
  STTProviderId
} from './types'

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
  modeBehavioral: { label: 'Mode: Behavioral (STAR)', category: 'Navigation & Modes' },
  modeTechnical: { label: 'Mode: Technical / Theory', category: 'Navigation & Modes' },
  modeCoding: { label: 'Mode: Coding / DSA', category: 'Navigation & Modes' },
  modeSystemDesign: { label: 'Mode: System Design', category: 'Navigation & Modes' }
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
    models: [
      'llama-3.3-70b-versatile',
      'meta-llama/llama-4-scout-17b-16e-instruct'
    ],
    supportsVision: true,
    needsKey: true
  },
  {
    id: 'openai',
    name: 'OpenAI',
    models: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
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
      'openai/gpt-4o-mini',
      'deepseek/deepseek-chat'
    ],
    supportsVision: true,
    needsKey: true
  },
  {
    id: 'ollama',
    name: 'Local Ollama (Offline)',
    models: ['llama3.2', 'qwen2.5vl', 'llava', 'llama3.2-vision'],
    supportsVision: true,
    needsKey: false
  }
]

export const STT_MODEL_OPTIONS: Record<
  Exclude<STTProviderId, 'web-speech'>,
  string[]
> = {
  'groq-whisper': ['whisper-large-v3-turbo', 'whisper-large-v3'],
  'openai-whisper': [
    'gpt-4o-mini-transcribe',
    'gpt-4o-transcribe',
    'gpt-4o-transcribe-diarize',
    'whisper-1'
  ],
  deepgram: ['nova-3', 'nova-2', 'nova-2-meeting', 'nova-2-phonecall'],
  'gemini-transcribe': [
    'gemini-transcribe-1',
    'gemini-3.5-transcribe',
    'gemini-4-hydrogen',
    'gemini-4-argon',
    'gemini-4-neon',
    'gemini-4-carbon',
    'gemini-3.8-flash',
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3-flash-preview',
    'gemini-flash-latest',
    'gemini-flash-lite-latest'
  ],
  'gemini-live-transcribe': [
    'gemini-transcribe-live-1',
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
    name: 'Groq Whisper (whisper-large-v3-turbo / v3)',
    description: 'Sub-second cloud transcription (Free Tier supported)',
    needsKey: true,
    keyHint: 'Uses Groq API Key (Free Tier available at console.groq.com)'
  },
  {
    id: 'gemini-transcribe',
    name: 'Google Gemini Transcribe (Transcribe 1 / 3.5 / 4 / 3.8)',
    description: 'Dedicated Gemini Transcribe 1 & 3.5 + Gemini 4 & 3.x audio STT',
    needsKey: true,
    keyHint: 'Uses Google Gemini API Key (Free Tier available)'
  },
  {
    id: 'gemini-live-transcribe',
    name: 'Google Gemini Live (Transcribe Live 1 / 3.5 / 4 / 3.8 WSS)',
    description: 'Real-time interim + final streaming STT & Live Translate via Gemini Live API',
    needsKey: true,
    keyHint: 'Uses Google Gemini API Key (Free Tier available)'
  },
  {
    id: 'openai-whisper',
    name: 'OpenAI Audio (gpt-4o-transcribe / whisper-1)',
    description: 'OpenAI speech-to-text models including GPT-4o Transcribe & Whisper',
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
    name: 'Local Offline Whisper (faster-whisper / whisper.cpp)',
    description: 'Local OpenAI-compatible HTTP endpoint (zero cloud calls)',
    needsKey: false,
    keyHint: '100% offline — no API key required'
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
    vadThresholdDb: -45,
    silenceDurationMs: 950,
    minSpeechDurationMs: 350,
    maxChunkDurationMs: 8000,
    autoTriggerAnswer: true,
    autoQuestionLlmCheck: false
  },
  stt: {
    provider: 'groq-whisper',
    language: 'en',
    groqModel: 'whisper-large-v3-turbo',
    openaiModel: 'whisper-1',
    deepgramModel: 'nova-3',
    geminiTranscribeModel: 'gemini-3.5-transcribe',
    geminiLiveModel: 'gemini-3.5-transcribe-live',
    localWhisperUrl: 'http://localhost:8000/v1/audio/transcriptions',
    localWhisperModel: 'Systran/faster-whisper-small',
    autoFallback: true,
    enableDiarization: true
  },
  llm: {
    provider: 'gemini',
    models: {
      gemini: 'gemini-3.5-flash-lite',
      groq: 'llama-3.3-70b-versatile',
      openai: 'gpt-4o-mini',
      anthropic: 'claude-3-7-sonnet-latest',
      openrouter: 'anthropic/claude-3.7-sonnet',
      ollama: 'llama3.2'
    },
    ollamaBaseUrl: 'http://localhost:11434',
    openrouterCustomModel: 'anthropic/claude-3.7-sonnet',
    geminiThinkingLevel: 'minimal',
    temperature: 0.3,
    maxTokens: 1100,
    autoFallback: true
  },
  persona: {
    preferredLanguage: 'Python',
    yearsExperience: '4 years',
    targetRole: 'Senior Software Engineer',
    toneInstructions:
      'Concise, natural, first-person spoken cadence. Avoid robotic corporate buzzwords.',
    avoidPhrases: 'synergy, leverage, delve, paradigm shift, tapestry',
    useOllamaEmbeddings: false,
    ollamaEmbeddingModel: 'nomic-embed-text'
  },
  overlay: {
    opacity: 0.9,
    fontSize: 14,
    autoScroll: true,
    compactMode: false,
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
