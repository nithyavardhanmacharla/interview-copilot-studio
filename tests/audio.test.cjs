const { test } = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: flush } = require('node:timers/promises')
const { loadTs } = require('./helpers.cjs')

function replaceGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(global, key)
  Object.defineProperty(global, key, { value, configurable: true })
  t.after(() => {
    if (original) Object.defineProperty(global, key, original)
    else delete global[key]
  })
}

test('concurrent batch requests publish in capture order across speakers, including failures', async (t) => {
  const jobs = []
  replaceGlobal(t, 'window', { copilotApi: {
    transcribeAudioChunk: () => new Promise((resolve, reject) => jobs.push({ resolve, reject }))
  } })
  const { SpeechQueue } = loadTs('src/renderer/src/hooks/speechQueue')
  const queue = new SpeechQueue()
  const delivered = []
  const send = (speaker) => queue.submit({ speaker, providerOverride: 'groq-whisper' },
    (result) => delivered.push(result.error || result.text))
  send('interviewer')
  send('user')
  send('interviewer')
  assert.equal(jobs.length, 3)
  jobs[2].resolve({ text: 'third' })
  jobs[1].reject(new Error('late'))
  await flush()
  assert.deepEqual(delivered, [])
  jobs[0].resolve({ text: 'first' })
  await flush()
  assert.deepEqual(delivered, ['first', 'Transcription error: late', 'third'])
  send('user')
  send('interviewer')
  jobs[4].resolve({ text: 'next' })
  await flush()
  queue.cancel('user')
  jobs[3].resolve({ text: 'cancelled' })
  send('interviewer')
  queue.cancel()
  jobs[5].resolve({ text: 'cancelled' })
  await flush()
  assert.deepEqual(delivered.slice(3), ['next'])
})

function hookHarness(t, provider) {
  const cleanups = []
  t.after(() => { for (const cleanup of cleanups.reverse()) cleanup?.() })
  const handlers = {}
  const api = {
    broadcastCompanionSnapshot() {},
    upsertSession: async () => true,
    abortLlmStream: async () => true,
    stopLiveSttStream: async () => true,
    setInteractionMode: async () => true
  }
  replaceGlobal(t, 'window', { copilotApi: new Proxy(api, {
    get(target, key) {
      if (key.startsWith('on')) return (cb) => {
        handlers[key] = cb
        return () => { delete handlers[key] }
      }
      return target[key]
    }
  }) })
  const { useAppStore: store, formatTranscriptContext } = loadTs('src/renderer/src/store/useAppStore')
  const settings = store.getState().settings
  store.setState({ settings: {
    ...settings,
    audio: { ...settings.audio, captureMicrophone: false, captureSystemAudio: true },
    stt: { ...settings.stt, provider }
  } })
  const mocks = {
    '../store/useAppStore': { formatTranscriptContext, useAppStore: Object.assign(
      (selector) => selector(store.getState()), store
    ) },
    react: {
      useCallback: fn => fn,
      useRef: current => ({ current }),
      useEffect: fn => cleanups.push(fn())
    }
  }
  return { api, handlers, store, mocks }
}

test('answer text is released even if a covered window never gets a frame callback', async t => {
  const { store, mocks, handlers } = hookHarness(t, 'groq-whisper')
  let cancelled
  replaceGlobal(t, 'requestAnimationFrame', () => 42)
  replaceGlobal(t, 'cancelAnimationFrame', id => { cancelled = id })
  store.setState({ isStreaming: true, activeRequestId: 'first' })
  loadTs('src/renderer/src/hooks/useIpcEvents', mocks).useIpcEvents(async () => {})
  const delta = (requestId, text) => handlers.onLlmStreamEvent({ type: 'delta', requestId, text })
  delta('first', 'First ')
  delta('first', 'words')
  await new Promise(resolve => setTimeout(resolve, 24))
  assert.equal(store.getState().currentAnswer, 'First words')
  assert.equal(cancelled, 42)
  delta('first', ' stale')
  store.setState({ activeRequestId: 'next', currentAnswer: '' })
  delta('next', 'New answer')
  handlers.onLlmStreamEvent({ requestId: 'next', type: 'done' })
  assert.equal(store.getState().currentAnswer, 'New answer')
  await new Promise(resolve => setTimeout(resolve, 24))
  assert.equal(store.getState().currentAnswer, 'New answer')
})

test('auto answers wait for a running response, ignore stale classifiers and respect manual stop', async (t) => {
  const { api, handlers, store, mocks } = hookHarness(t, 'deepgram')
  const checks = []
  const answers = []
  api.checkIsQuestion = (question) => new Promise(resolve => checks.push({ question, resolve }))
  store.setState({ isListening: true, triggerAnswer: ({ questionOverride }) => answers.push(questionOverride) })
  loadTs('src/renderer/src/hooks/useIpcEvents', mocks).useIpcEvents(async () => {})
  store.setState({ pendingAutoQuestion: 'First?' })
  await flush()
  store.setState({ pendingAutoQuestion: 'First? Any examples?' })
  await flush()
  checks[0].resolve(true)
  checks[1].resolve(true)
  await flush()
  assert.deepEqual(answers, ['First? Any examples?'])
  store.setState({ isStreaming: true, activeRequestId: 'i', pendingAutoQuestion: '' })
  store.setState({ pendingAutoQuestion: 'Next?' })
  handlers.onLlmStreamEvent({ requestId: 'wrong', type: 'done' })
  await flush()
  assert.equal(checks.length, 2)
  handlers.onLlmStreamEvent({ requestId: 'i', type: 'done' })
  await flush()
  assert.equal(checks[2].question, 'Next?')
  store.setState({ isListening: false })
  store.setState({ isListening: true })
  checks[2].resolve(true)
  await flush()
  assert.equal(answers.length, 1)
  store.setState({ isStreaming: true, activeRequestId: 'j', pendingAutoQuestion: '' })
  store.setState({ pendingAutoQuestion: 'Discard?' })
  store.setState({ isStreaming: false, activeRequestId: null })
  handlers.onLlmStreamEvent({ requestId: 'j', type: 'done' })
  await flush()
  assert.equal(checks.length, 3)
  store.setState({ sessionTransitioning: true })
  handlers.onSnippedImage({ dataUrl: 'delayed' })
  handlers.onFullScreenCaptured({ dataUrl: 'delayed' })
  assert.equal(store.getState().screenshotQueue.length, 0)
  assert.equal(answers.length, 1)
})

function fakeAudio(t, onWorklet) {
  const node = { connect() {}, disconnect() {} }
  const track = { stop() {} }
  class Stream {
    getAudioTracks() { return [track] }
    getVideoTracks() { return [] }
    getTracks() { return [track] }
  }
  replaceGlobal(t, 'MediaStream', Stream)
  replaceGlobal(t, 'navigator', { mediaDevices: {
    getDisplayMedia: async () => new Stream(),
    getUserMedia: async () => new Stream()
  } })
  let port
  replaceGlobal(t, 'AudioContext', class {
    currentTime = 0
    sampleRate = 48000
    audioWorklet = { addModule: async (url) => {
      if (onWorklet) onWorklet(await require('node:buffer').resolveObjectURL(url).text())
    } }
    createMediaStreamSource() { return node }
    createGain() { return { ...node, gain: { value: 0 } } }
    async close() {}
  })
  replaceGlobal(t, 'AudioWorkletNode', class {
    constructor() { this.port = port = {} }
    connect() {}
    disconnect() {}
  })
  const frame = (rmsDb, pcm = new Float32Array(2048)) => port.onmessage({ data: { rmsDb, pcm, startedAt: 0 } })
  frame.track = track
  return frame
}

function setMicOnly(store) {
  const { settings } = store.getState()
  store.setState({ settings: {
    ...settings,
    audio: {
      ...settings.audio, captureSystemAudio: false, captureMicrophone: true, autoTriggerAnswer: true,
      minSpeechDurationMs: 150, silenceDurationMs: 450
    }
  } })
}

test('a missing input falls back to the default mic but a denied permission is never retried', async (t) => {
  const { openMicrophone } = loadTs('src/renderer/src/hooks/microphone')
  const requests = []
  let stopped = false
  const empty = { getAudioTracks: () => [], getTracks: () => [{ stop: () => { stopped = true } }] }
  const working = { getAudioTracks: () => [{ readyState: 'live', enabled: true }] }
  const devices = { getUserMedia: async ({ audio }) => {
    requests.push(audio)
    return audio.deviceId ? empty : working
  } }
  replaceGlobal(t, 'navigator', { mediaDevices: devices })
  const fallback = await openMicrophone('missing', true)
  assert.ok(stopped)
  assert.equal(fallback.stream, working)
  assert.equal(fallback.usedDefault, true)
  assert.deepEqual(requests[0].deviceId, { exact: 'missing' })
  assert.equal(requests[1].deviceId, undefined)
  assert.equal(requests[1].echoCancellation, true)
  assert.equal(requests[1].autoGainControl, true)
  assert.equal(requests[1].noiseSuppression, true)
  assert.equal((await openMicrophone('default', false)).usedDefault, false)
  assert.equal(requests[2].echoCancellation, false)
  devices.getUserMedia = async () => empty
  await assert.rejects(openMicrophone('default', true), /No active microphone track/)
  let denied = 0
  devices.getUserMedia = async () => {
    denied++
    throw new DOMException('blocked', 'NotAllowedError')
  }
  await assert.rejects(openMicrophone('missing', true), /permission denied/)
  assert.equal(denied, 1)
})

test('microphone gain limits peaks, leaves near-silence alone and removes invalid samples', () => {
  const { normalizeMicrophoneSamples } = loadTs('src/renderer/src/hooks/microphone')
  const noise = Float32Array.of(0.0002, -0.0001, NaN, Infinity)
  assert.deepEqual(normalizeMicrophoneSamples(noise), Float32Array.of(0.0002, -0.0001, 0, 0))
  const pulse = new Float32Array(2048).fill(0.008)
  pulse[13] = -0.45
  normalizeMicrophoneSamples(pulse)
  assert.ok(Math.abs(pulse[13] + 0.9) < 1e-6)
  assert.ok(Math.abs(pulse[10] - 0.016) < 1e-6)
  const loud = Float32Array.of(-0.99, 0.8)
  assert.deepEqual(normalizeMicrophoneSamples(loud.slice()), loud)
})

test('mic-only capture rejects clicks, boosts quiet speech in WAV and answers from the last voiced frame', async (t) => {
  const { api, store, mocks } = hookHarness(t, 'groq-whisper')
  setMicOnly(store)
  const frame = fakeAudio(t)
  const uploads = []
  const answers = []
  api.transcribeAudioChunk = async req => {
    uploads.push(req)
    return { text: 'Why does it work?', provider: 'groq-whisper', latencyMs: 17 }
  }
  api.checkIsQuestion = async () => true
  store.setState({ triggerAnswer: opts => answers.push(opts) })
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const audio = loadTs('src/renderer/src/hooks/useDualAudio', mocks).useDualAudio()
  loadTs('src/renderer/src/hooks/useIpcEvents', mocks).useIpcEvents(audio.toggleListening)
  await audio.startListening()
  frame(-20)
  now += 500
  frame(-100)
  assert.equal(uploads.length, 0)
  frame(NaN)
  frame(-20, new Float32Array())
  const quiet = Float32Array.from({ length: 2048 }, (_, i) => 0.008 * Math.sin(i * Math.PI / 32))
  for (let i = 0; i < 5; i++) {
    now += 43
    frame(-45, quiet)
  }
  const speechEndedAt = now
  now += 500
  frame(-100)
  await flush()
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].durationMs, 213)
  const wav = uploads[0].audioBuffer
  assert.equal(Buffer.from(wav, 0, 4).toString(), 'RIFF')
  assert.equal(new DataView(wav).getUint32(24, true), 16000)
  const peak = Math.max(...new Int16Array(wav, 44))
  assert.ok(peak > 2500 && peak <= 3150)
  assert.equal(store.getState().transcript[0].speaker, 'user')
  assert.deepEqual(answers, [{ questionOverride: 'Why does it work?', speechEndedAt }])
  await audio.stopListening()
})

test('mic questions respect held answers, mock interviews, and the system channel in Both mode', async (t) => {
  const { api, store, mocks } = hookHarness(t, 'groq-whisper')
  setMicOnly(store)
  const checks = []
  const answers = []
  api.checkIsQuestion = () => new Promise(resolve => checks.push(resolve))
  store.setState({ isListening: true, triggerAnswer: opts => answers.push(opts) })
  loadTs('src/renderer/src/hooks/useIpcEvents', mocks).useIpcEvents(async () => {})
  const say = text => store.getState().addTranscriptEntry({ speaker: 'user', text, speechEndedAt: 123 })
  say('What is a tree?')
  await flush()
  store.setState({ answerHeld: true })
  checks[0](true)
  await flush()
  assert.equal(store.getState().pendingAutoQuestion, 'What is a tree?')
  store.setState({ answerHeld: false })
  say('Any examples?')
  await flush()
  store.setState({ activeTab: 'mock' })
  checks[1](true)
  say('What about an oak?')
  await flush()
  const { settings } = store.getState()
  store.setState({ activeTab: 'live', pendingAutoQuestion: '', settings: {
    ...settings, audio: { ...settings.audio, captureSystemAudio: true }
  } })
  say('And a pine?')
  await flush()
  assert.equal(store.getState().pendingAutoQuestion, '')
  assert.equal(checks.length, 2)
  assert.equal(answers.length, 0)
})

test('mic silence warnings recover on signal and a disconnect resets the meter', async (t) => {
  const { store, mocks } = hookHarness(t, 'groq-whisper')
  setMicOnly(store)
  const frame = fakeAudio(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const audio = loadTs('src/renderer/src/hooks/useDualAudio', mocks).useDualAudio()
  await audio.startListening()
  frame(-100)
  t.mock.timers.tick(7001)
  assert.match(store.getState().statusNotice.text, /No microphone signal/)
  frame(-30)
  assert.equal(store.getState().statusNotice, null)
  assert.equal(store.getState().audioLevels.userSpeaking, true)
  frame.track.onended()
  assert.equal(store.getState().audioLevels.userSpeaking, false)
  assert.match(store.getState().statusNotice.text, /Microphone disconnected/)
  await audio.stopListening()
  assert.equal(frame.track.onmute, null)
  assert.equal(frame.track.onended, null)
})

test('worklet preserves independent 2048-sample frames and handles a silent stereo channel', async (t) => {
  const { mocks } = hookHarness(t, 'groq-whisper')
  let worklet
  fakeAudio(t, (source) => { worklet = source })
  const audio = loadTs('src/renderer/src/hooks/useDualAudio', mocks).useDualAudio()
  await audio.startListening()
  let Processor
  new Function('AudioWorkletProcessor', 'registerProcessor', 'currentTime', 'sampleRate', worklet)(
    class {}, (_, ctor) => { Processor = ctor }, 1, 48000
  )
  const processor = new Processor()
  const frames = []
  processor.port = { postMessage: (frame) => frames.push(frame) }
  const left = new Float32Array(128).fill(0.5)
  const right = new Float32Array(128)
  for (let i = 0; i < 16; i++) processor.process([[left, right]])
  right.fill(0.25)
  for (let i = 0; i < 16; i++) processor.process([[left, right]])
  assert.equal(frames.length, 2)
  assert.equal(frames[0].pcm.length, 2048)
  assert.ok(frames[0].pcm.every(value => value === 0.5))
  assert.equal(frames[0].rmsDb, 20 * Math.log10(0.5))
  assert.ok(frames[1].pcm.every(value => value === 0.375))
  assert.equal(frames[1].rmsDb, 20 * Math.log10(0.375))
})

test('automatic answers use the last voiced batch frame before silence, excluding forced splits', async (t) => {
  const { api, store, mocks } = hookHarness(t, 'groq-whisper')
  const frame = fakeAudio(t)
  const answers = []
  const uploads = []
  api.checkIsQuestion = async () => true
  api.transcribeAudioChunk = () => new Promise(resolve => uploads.push(resolve))
  store.setState({ triggerAnswer: (options) => { answers.push(options) } })
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const audio = loadTs('src/renderer/src/hooks/useDualAudio', mocks).useDualAudio()
  loadTs('src/renderer/src/hooks/useIpcEvents', mocks).useIpcEvents(audio.toggleListening)
  await audio.startListening()
  frame(-15)
  now += 200
  frame(-15)
  const endedAt = now
  now += 800
  frame(-80)
  now += 400
  frame(-15)
  uploads[0]({ text: 'Why?', provider: 'groq-whisper', latencyMs: 400 })
  await flush()
  assert.equal(store.getState().transcript[0].speechEndedAt, endedAt)
  assert.deepEqual(answers[0], { questionOverride: 'Why?', speechEndedAt: endedAt })
  now += store.getState().settings.audio.maxChunkDurationMs + 100
  frame(-15)
  uploads[1]({ text: 'When?', provider: 'groq-whisper', latencyMs: 100 })
  await flush()
  assert.deepEqual(answers[1], { questionOverride: 'Why? When?' })
})

test('session boundaries cancel pending batch results and clear pre-roll and speech frames', async (t) => {
  const { api, store, mocks } = hookHarness(t, 'groq-whisper')
  const frame = fakeAudio(t)
  const pending = []
  api.transcribeAudioChunk = () => new Promise(resolve => pending.push(resolve))
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const audio = loadTs('src/renderer/src/hooks/useDualAudio', mocks).useDualAudio()
  await audio.startListening()
  frame(-15)
  now += 800
  frame(-80)
  assert.equal(pending.length, 1)
  frame(-15)
  store.getState().startNewSession()
  now += 800
  frame(-80)
  assert.equal(pending.length, 1)
  pending[0]({ text: 'old', provider: 'groq-whisper' })
  await flush()
  assert.equal(store.getState().transcript.length, 0)
  frame(-15)
  now += 800
  frame(-80)
  assert.equal(pending.length, 2)
  await audio.stopListening()
  pending[1]({ text: 'late', provider: 'groq-whisper' })
  await flush()
  assert.equal(store.getState().transcript.length, 0)
})

test('live channel restarts after a session transition and rejects delayed messages', async (t) => {
  const { api, handlers, store, mocks } = hookHarness(t, 'deepgram')
  fakeAudio(t)
  const streams = []
  api.startLiveSttStream = async (_, id) => streams.push(id)
  const audio = loadTs('src/renderer/src/hooks/useDualAudio', mocks).useDualAudio()
  await audio.startListening()
  const publish = (n, text) => handlers.onLiveSttEvent({
    speaker: 'interviewer', isFinal: true, streamId: streams[n], text, provider: 'deepgram'
  })
  store.setState({ sessionTransitioning: true, sessionEpoch: 1 })
  publish(0, 'during')
  assert.equal(streams.length, 1)
  store.setState({ sessionTransitioning: false })
  assert.equal(streams.length, 2)
  assert.notEqual(streams[0], streams[1])
  publish(0, 'old')
  publish(1, 'new')
  await audio.stopListening()
  publish(1, 'late')
  assert.deepEqual(store.getState().transcript.map(item => item.text), ['new'])
})

test('main process aborts uploads, ignores obsolete live callbacks and blocks offline live starts', async () => {
  const handlers = {}
  const frames = []
  const channels = []
  let currentSignal
  class Deepgram {
    startChannel(options) { channels.push(options) }
    stopChannel() {}
  }
  const { registerSttHandlers } = loadTs('src/main/ipc/sttHandlers', {
    electron: { ipcMain: { handle: (name, handler) => { handlers[name] = handler }, on() {} } },
    '../services/diagnostics': { logMainDiagnostic() {} },
    '../services/stt/deepgram': { DeepgramStreamManager: Deepgram },
    '../services/stt/geminiLiveTranscribe': { GeminiLiveTranscribeManager: class { stopChannel() {} } },
    '../services/stt/failover': {
      buildLiveSttCandidates: () => [{ provider: 'deepgram', model: 'test', apiKey: 'fake' }],
      // Simulate an SDK that ignores cancellation and never resolves.
      transcribeWithFailover: ({ signal }) => new Promise(() => {
        currentSignal = signal
      })
    }
  })
  const settings = { llm: { offline: false }, stt: { provider: 'deepgram' } }
  const ctl = registerSttHandlers({ getSettings: () => settings }, () => ({
    isDestroyed: () => false, webContents: { send: (_, ev) => frames.push(ev) }
  }))
  const start = id => handlers['stt:live:start'](null, 'interviewer', id)
  await start('old')
  ctl.stopAll()
  await start('new')
  channels[0].onEvent({ text: 'old' })
  channels[1].onEvent({ text: 'new' })
  assert.deepEqual(frames.map(f => f.streamId), ['new'])
  const result = handlers['stt:transcribe'](null, {
    providerOverride: 'groq-whisper', speaker: 'user', audioBuffer: new ArrayBuffer(0)
  })
  ctl.stopAll()
  assert.equal(currentSignal.aborted, true)
  assert.equal((await result).text, '')
  settings.llm.offline = true
  assert.equal(await start('blocked'), false)
  assert.equal(channels.length, 2)
})

// Use real VAD and queue code. The clock advances by roughly one audio frame
// per call, which exercises the early pause path even on busy CI hosts.
function groqPauseHarness(t, mic = false) {
  const { api, store, mocks } = hookHarness(t, 'groq-whisper')
  if (mic) setMicOnly(store)
  const frame = fakeAudio(t)
  const answers = [], uploads = [], cancelled = [], warm = []
  api.warmGroqConnection = (active = true) => warm.push(active)
  api.cancelSpeechPreview = id => cancelled.push(id)
  api.checkIsQuestion = async () => true
  api.transcribeAudioChunk = req => new Promise(resolve => uploads.push({
    req, finish: text => resolve({ provider: 'groq-whisper', text, latencyMs: 200 })
  }))
  store.setState({ triggerAnswer: opts => answers.push(opts) })
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const audio = loadTs('src/renderer/src/hooks/useDualAudio', mocks).useDualAudio()
  loadTs('src/renderer/src/hooks/useIpcEvents', mocks).useIpcEvents(audio.toggleListening)
  const feed = (db, count) => {
    for (let n = 0; n < count; n++) { now += 43; frame(db) }
    return now
  }
  return { api, store, audio, uploads, answers, cancelled, warm, speak: count => feed(-23, count), quiet: count => feed(-90, count) }
}

test('Groq can prepare a clear question but cancels a mid-sentence answer before display', async t => {
  const { api, audio, uploads, answers, speak, quiet } = groqPauseHarness(t, true)
  const prepared = [], stopped = []
  api.prepareSpokenAnswer = async req => prepared.push(req)
  api.abortLlmStream = async id => stopped.push(id)
  await audio.startListening()
  const ended = speak(28)
  quiet(7)
  uploads[0].finish('How does a proxy work?')
  await flush()
  assert.equal(prepared.length, 1)
  assert.equal(prepared[0].speechEndedAt, ended)
  assert.equal(prepared[0].transcriptContext, '[You]: How does a proxy work?')
  assert.equal(answers.length, 0)
  speak(15)
  assert.deepEqual(stopped, [prepared[0].requestId])
  quiet(11)
  uploads[1].finish('How does a proxy work with TLS?')
  await flush()
  assert.equal(answers.length, 1)
  assert.equal(answers[0].questionOverride, 'How does a proxy work with TLS?')
  await audio.stopListening()
})

for (const mic of [false, true]) {
  test('Groq starts early and publishes once after full pause on ' + (mic ? 'microphone' : 'system audio'), async t => {
    const { store, audio, uploads, answers, speak, quiet, warm } = groqPauseHarness(t, mic)
    await audio.startListening()
    const ended = speak(32)
    quiet(3)
    assert.equal(uploads.length, 1)
    assert.ok(uploads[0].req.previewId)
    assert.equal(uploads[0].req.speaker, mic ? 'user' : 'interviewer')
    uploads[0].finish('How does this work?')
    quiet(7)
    await flush()
    assert.equal(store.getState().transcript.length, 0)
    assert.equal(answers.length, 0)
    quiet(1)
    await flush()
    assert.equal(store.getState().transcript.length, 1)
    assert.deepEqual(answers, [{ questionOverride: 'How does this work?', speechEndedAt: ended }])
    assert.equal(uploads.length, 1)
    await audio.stopListening()
    assert.ok(warm.includes(true))
    assert.equal(warm.at(-1), false)
  })
}

test('a mid-sentence pause discards the partial result and retains every voiced frame', async t => {
  const { audio, uploads, cancelled, store, speak, quiet, answers } = groqPauseHarness(t)
  await audio.startListening()
  speak(14)
  quiet(4)
  uploads[0].finish('Is it?')
  await flush()
  const ended = speak(27)
  assert.deepEqual(cancelled, [uploads[0].req.previewId])
  quiet(12)
  assert.equal(uploads.length, 2)
  assert.ok(uploads[1].req.audioBuffer.byteLength > uploads[0].req.audioBuffer.byteLength * 2)
  uploads[1].finish('Is it atomic or eventually consistent?')
  await flush()
  assert.deepEqual(answers, [{ questionOverride: 'Is it atomic or eventually consistent?', speechEndedAt: ended }])
  assert.equal(store.getState().transcript.length, 1)
  await audio.stopListening()
})

test('early failure retries full audio only after confirmation, and reset drops a late result', async t => {
  const { audio, uploads, cancelled, store, speak, quiet, answers } = groqPauseHarness(t, true)
  await audio.startListening()
  speak(14)
  quiet(4)
  uploads[0].finish('')
  await flush()
  assert.equal(uploads.length, 1)
  quiet(8)
  await flush()
  assert.equal(uploads.length, 2)
  assert.equal(uploads[1].req.previewId, undefined)
  assert.ok(uploads[1].req.audioBuffer.byteLength > uploads[0].req.audioBuffer.byteLength)
  uploads[1].finish('How does it work?')
  await flush()
  assert.equal(answers.length, 1)
  speak(14)
  quiet(4)
  store.getState().startNewSession()
  assert.equal(cancelled.at(-1), uploads[2].req.previewId)
  uploads[2].finish('Stale question?')
  quiet(15)
  await flush()
  assert.equal(answers.length, 1)
  assert.equal(store.getState().transcript.length, 0)
  await audio.stopListening()
})

test('disabling early transcription leaves original batching and suppresses warmup', async t => {
  const { audio, store, uploads, speak, quiet, warm } = groqPauseHarness(t)
  const settings = store.getState().settings
  store.setState({ settings: { ...settings, audio: { ...settings.audio, earlyTranscription: false } } })
  await audio.startListening()
  speak(32)
  quiet(9)
  assert.equal(uploads.length, 0)
  assert.deepEqual(warm, [])
  quiet(2)
  assert.equal(uploads.length, 1)
  assert.equal(uploads[0].req.previewId, undefined)
  await audio.stopListening()
})

test('mic tail gate ignores brief background spikes after loud speech but allows soft continuations', () => {
  const { MicPauseDetector } = loadTs('src/renderer/src/hooks/microphone')
  const detector = new MicPauseDetector()
  const voice = db => detector.isVoiced(db, -50, 2048, 48000)
  assert.equal(voice(-48), true)
  assert.equal(voice(-19), true)
  assert.equal(voice(-47), true)
  assert.equal(voice(-21), true)
  assert.equal(voice(-23), true)
  assert.equal(voice(-48), false)
  assert.equal(voice(-70), false)
  assert.equal(voice(-48), false)
  assert.equal(voice(-47), false)
  assert.equal(voice(-47), true)
  assert.equal(voice(-46), true)
  detector.reset()
  assert.equal(voice(-48), true)
})

test('a reserved preview does not block the other speaker or bypass the upload limit', async t => {
  const pending = [], delivered = []
  replaceGlobal(t, 'window', { copilotApi: {
    transcribeAudioChunk: req => new Promise(resolve => pending.push({ req, resolve }))
  } })
  const { SpeechQueue } = loadTs('src/renderer/src/hooks/speechQueue')
  const q = new SpeechQueue()
  const req = speaker => ({ speaker, providerOverride: 'groq-whisper' })
  const send = speaker => q.submit(req(speaker), result => delivered.push(result.text))
  assert.equal(q.prepare(req('interviewer')), true)
  for (let i = 0; i < 4; i++) send('user')
  assert.equal(pending.length, 4)
  pending[1].resolve({ text: 'one' })
  await flush()
  assert.equal(pending.length, 5)
  assert.deepEqual(delivered, ['one'])
  send('interviewer')
  pending[0].resolve({ text: 'question' })
  await flush()
  assert.deepEqual(delivered, ['one'])
  for (const [idx, text] of [[4, 'four'], [3, 'three'], [2, 'two']]) pending[idx].resolve({ text })
  await flush()
  assert.deepEqual(delivered, ['one', 'two', 'three', 'four', 'question'])
  assert.equal(pending.length, 5)
})
