const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./helpers.cjs')

function setup(t) {
  const { createGroqWarmer } = loadTs('src/main/services/groqConnection')
  const settings = {
    stt: { provider: 'groq-whisper' },
    llm: { offline: false },
    audio: { captureMicrophone: true, captureSystemAudio: true }
  }
  const store = {
    getSettings: () => settings,
    getApiKey: provider => provider === 'groq' ? 'test-secret' : ''
  }
  let now = 0
  t.mock.method(Date, 'now', () => now)
  const drain = t.mock.fn(async () => new ArrayBuffer(0))
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ status: 302, arrayBuffer: drain }))
  return { ...createGroqWarmer(store), settings, store, fetch, drain, advance: ms => { now += ms } }
}

test('Groq warmup requires an active Groq Whisper input, an online profile and a key', async t => {
  const { settings, store, fetch, warm } = setup(t)
  settings.llm.offline = true
  await warm()
  settings.llm.offline = false
  settings.stt.provider = 'local-whisper'
  await warm()
  settings.stt.provider = 'groq-whisper'
  settings.audio.earlyTranscription = false
  await warm()
  settings.audio.earlyTranscription = true
  settings.audio.captureSystemAudio = settings.audio.captureMicrophone = false
  await warm()
  settings.audio.captureMicrophone = true
  store.getApiKey = () => ''
  await warm()
  assert.equal(fetch.mock.callCount(), 0)
  store.getApiKey = () => 'test-secret'
  await warm()
  assert.equal(fetch.mock.callCount(), 1)
})

test('warmup sends no credentials or content and releases the response for reuse', async t => {
  const { warm, fetch, drain, advance } = setup(t)
  await warm()
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url, 'https://api.groq.com/')
  assert.equal(options.method, 'GET')
  assert.equal(options.credentials, 'omit')
  assert.equal(options.redirect, 'manual')
  assert.equal(options.body, undefined)
  assert.equal(options.headers, undefined)
  assert.equal(drain.mock.callCount(), 1)
  for (let i = 0; i < 8; i++) {
    advance(4000)
    await warm()
  }
  assert.equal(fetch.mock.callCount(), 1)
  advance(12000)
  await warm()
  assert.equal(fetch.mock.callCount(), 2)
})

test('overlapping hints share one request, which a pause or session reset can cancel', async t => {
  const { warm, cancel, advance, fetch } = setup(t)
  fetch.mock.mockImplementationOnce((_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  const pending = warm()
  advance(11000)
  await warm()
  assert.equal(fetch.mock.callCount(), 1)
  cancel()
  await pending
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true)
  advance(12000)
  await warm()
  assert.equal(fetch.mock.callCount(), 2)
})

test('failed or rate-limited warmups back off without interrupting listening', async t => {
  const { warm, fetch, drain, advance } = setup(t)
  fetch.mock.mockImplementationOnce(async () => { throw new Error('unreachable') })
  await warm()
  advance(12000)
  await warm()
  assert.equal(fetch.mock.callCount(), 1)
  advance(60000)
  fetch.mock.mockImplementationOnce(async () => ({ status: 429, arrayBuffer: drain }))
  await warm()
  advance(12000)
  await warm()
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(drain.mock.callCount(), 1)
})
