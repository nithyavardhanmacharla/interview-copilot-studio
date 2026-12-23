const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./helpers.cjs')
const { DEFAULT_SETTINGS } = loadTs('src/shared/constants')

function ipcFixture() {
  const settings = structuredClone(DEFAULT_SETTINGS)
  const handlers = {}
  const calls = []
  const register = (name, fn) => { handlers[name] = arg => fn(null, arg) }
  class Stream { stopChannel() {} }
  const { registerSttHandlers } = loadTs('src/main/ipc/sttHandlers', {
    electron: { ipcMain: { handle: register, on: register } },
    '../services/diagnostics': { logMainDiagnostic() {} },
    '../services/stt/deepgram': { DeepgramStreamManager: Stream },
    '../services/stt/geminiLiveTranscribe': { GeminiLiveTranscribeManager: Stream },
    '../services/stt/failover': {
      // Ignore the signal to exercise IPC cancellation even with a stalled SDK.
      transcribeWithFailover: opts => new Promise((resolve, reject) => {
        calls.push({ ...opts, reject, finish: text => resolve({ text, provider: 'groq-whisper' }) })
      })
    }
  })
  const { stopAll } = registerSttHandlers({ getSettings: () => settings }, () => null)
  const send = (previewId, speaker = 'interviewer', providerOverride = 'groq-whisper') =>
    handlers['stt:transcribe']({
      previewId, speaker, providerOverride, audioBuffer: new ArrayBuffer(4), mimeType: 'audio/wav'
    })
  return { calls, settings, send, cancel: handlers['stt:cancel-preview'], pause: handlers['stt:live:stop'], stopAll }
}

async function discarded(pending) {
  const result = await pending
  assert.equal(result.text, '')
  assert.equal(result.error, undefined)
}

test('cancel-preview aborts only its own upload and releases the preview identifier', async () => {
  const { calls, send, cancel } = ipcFixture()
  const early = send('p')
  const confirmed = send()
  const other = send('q', 'user')
  assert.deepEqual(calls.map(c => c.preview), [true, false, true])
  await discarded(send('p'))
  assert.equal(calls.length, 3)
  cancel('p')
  assert.deepEqual(calls.map(c => c.signal.aborted), [true, false, false])
  await discarded(early)
  const replacement = send('p')
  calls[0].finish('Late result')
  calls[1].finish('Confirmed')
  calls[2].finish('Other channel')
  calls[3].finish('New clip')
  assert.equal((await confirmed).text, 'Confirmed')
  assert.equal((await other).text, 'Other channel')
  assert.equal((await replacement).text, 'New clip')
})

test('pausing a channel, pausing all capture and entering offline mode cancel pending previews', async () => {
  const { calls, settings, send, pause, stopAll } = ipcFixture()
  const system = send('system')
  const mic = send('mic', 'user')
  pause('user')
  assert.deepEqual(calls.map(c => c.signal.aborted), [false, true])
  await discarded(mic)
  pause()
  assert.equal(calls[0].signal.aborted, true)
  await discarded(system)
  const resumed = send('system')
  assert.equal(calls[2].signal.aborted, false)
  settings.llm.offline = true
  stopAll()
  assert.equal(calls[2].signal.aborted, true)
  await discarded(resumed)
  await discarded(send('offline'))
  assert.equal(calls.length, 3)
})

test('disabled previews and other providers never upload early audio, confirmed batches still work', async () => {
  const { calls, settings, send } = ipcFixture()
  settings.audio.autoTriggerAnswer = false
  await discarded(send('manual'))
  settings.audio.autoTriggerAnswer = true
  await discarded(send('override', 'interviewer', 'openai-whisper'))
  settings.stt.provider = 'gemini-transcribe'
  await discarded(send('other-provider'))
  settings.stt.provider = 'groq-whisper'
  settings.audio.earlyTranscription = false
  await discarded(send('disabled'))
  assert.equal(calls.length, 0)
  const confirmed = send()
  assert.equal(calls[0].preview, false)
  calls[0].finish('Full clip')
  assert.equal((await confirmed).text, 'Full clip')
})

test('the main preview limit recovers after a silent failure without blocking a full clip', async () => {
  const { calls, send, pause } = ipcFixture()
  const pending = Array.from({ length: 4 }, (_, i) => send('preview-' + i))
  await discarded(send('overflow'))
  assert.equal(calls.length, 4)
  const full = send()
  calls[4].finish('Full clip')
  assert.equal((await full).text, 'Full clip')
  calls[0].reject(new Error('preview failed'))
  await discarded(pending.shift())
  pending.push(send('retry'))
  assert.equal(calls.length, 6)
  pause()
  await Promise.all(pending.map(discarded))
})

test('a stalled preview expires independently and leaves confirmed audio in flight', async t => {
  const { calls, send } = ipcFixture()
  const deadlines = []
  t.mock.method(AbortSignal, 'timeout', ms => {
    const timer = new AbortController()
    deadlines.push({ ms, expire: () => timer.abort() })
    return timer.signal
  })
  const early = send('preview')
  const confirmed = send()
  assert.ok(deadlines[0].ms > 0 && deadlines[0].ms < deadlines[1].ms)
  deadlines[0].expire()
  await discarded(early)
  assert.deepEqual(calls.map(c => c.signal.aborted), [true, false])
  calls[1].finish('Full clip')
  assert.equal((await confirmed).text, 'Full clip')
})

test('a failed preview cannot try another key, model, provider or local fallback probe', async t => {
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.stt.autoFallback = true
  const keys = { groq: ['first', 'second'], openai: ['other'], gemini: ['alternate'] }
  const store = {
    getSettings: () => settings,
    getApiKey: id => keys[id]?.[0] ?? '',
    getApiKeys: id => keys[id] ?? []
  }
  const calls = []
  const provider = name => ({ transcribe: async ({ model, apiKey }) => {
    calls.push([name, model, apiKey])
    throw new Error('429 quota exceeded')
  } })
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected probe') })
  const cache = loadTs('src/main/services/failoverCache')
  const markFailure = t.mock.method(cache.sttCooldowns, 'markFailure')
  const { transcribeWithFailover } = loadTs('src/main/services/stt/failover', {
    '../failoverCache': cache,
    './groqWhisper': { groqWhisperProvider: provider('groq') },
    './openaiWhisper': { openaiWhisperProvider: provider('openai') },
    './geminiTranscribe': { geminiTranscribeProvider: provider('gemini') },
    './localWhisper': { localWhisperProvider: provider('local') }
  })
  const preview = () => transcribeWithFailover({
    store, preview: true, requestedProvider: 'groq-whisper', speaker: 'user',
    bytes: new Uint8Array(2), mimeType: 'audio/wav'
  })
  await assert.rejects(preview(), /429/)
  assert.deepEqual(calls, [['groq', settings.stt.groqModel, 'first']])
  keys.groq = []
  await assert.rejects(preview())
  keys.groq = ['first']
  settings.llm.offline = true
  await assert.rejects(preview())
  assert.equal(calls.length, 1)
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(markFailure.mock.callCount(), 0)
})
