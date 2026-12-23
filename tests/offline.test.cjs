const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./helpers.cjs')

const { DEFAULT_SETTINGS } = loadTs('src/shared/constants')
const { enterOffline, leaveOffline, isLoopbackUrl, enforceOfflineSettings } = loadTs('src/shared/offline')
const cache = loadTs('src/main/services/failoverCache')
const { streamWithFailover, buildLlmCandidates, resetFailoverOllamaCache } =
  loadTs('src/main/services/llm/failover', { './router': {}, '../failoverCache': cache })
const { buildLiveSttCandidates, findHealthyBatchFallbackProvider, transcribeWithFailover } =
  loadTs('src/main/services/stt/failover', { './geminiTranscribe': {}, '../failoverCache': cache })
const { fetchOllamaEmbedding, retrieveTopChunks } = loadTs('src/main/services/rag/retriever')
const { chunkDocument } = loadTs('src/main/services/rag/chunker')

test.beforeEach(() => {
  cache.clearAllFailoverCooldowns()
  resetFailoverOllamaCache()
})

function fixture(offline = true) {
  const settings = structuredClone(offline ? enterOffline(DEFAULT_SETTINGS) : DEFAULT_SETTINGS)
  settings.llm.customApis = [{
    id: 'custom1', name: 'Custom', model: 'custom-model', supportsVision: true,
    baseUrl: 'https://example.invalid', needsKey: false
  }]
  return {
    getSettings: () => settings,
    getApiKey: id => id === 'groq' ? 'dummy' : '',
    getApiKeys: id => id === 'groq' ? ['dummy'] : [],
    getCustomApiKeys: () => []
  }
}

const speech = { bytes: new Uint8Array([1]), mimeType: 'audio/wav', speaker: 'user' }

test('Offline selects both local providers, preserves preferences and restores the original providers', () => {
  const previous = structuredClone(DEFAULT_SETTINGS)
  previous.stt.provider = 'web-speech'
  previous.llm.provider = 'custom'
  previous.llm.autoFallback = false
  const next = enterOffline(previous)
  assert.equal(next.llm.provider, 'ollama')
  assert.equal(next.stt.provider, 'local-whisper')
  next.stt.provider = 'deepgram'
  assert.equal(enforceOfflineSettings(next).stt.provider, 'local-whisper')
  assert.deepEqual(leaveOffline(enterOffline(next)), previous)
})

test('Offline rejects remote endpoints and credentials before network requests', async t => {
  const fetch = t.mock.method(global, 'fetch', async () => { throw Error('Unexpected network request') })
  for (const url of ['http://localhost:8000', 'https://127.0.0.1', 'http://[::1]']) {
    assert.equal(isLoopbackUrl(url), true)
  }
  for (const url of ['http://localhost.example.org', 'https://localhost@remote.test', 'http://user@localhost',
    'http://127.0.0.1.example.org', 'http://192.168.0.1', 'file:///tmp', 'broken']) {
    assert.equal(isLoopbackUrl(url), false)
  }
  const store = fixture()
  const url = 'https://example.invalid'
  store.getSettings().llm.ollamaBaseUrl = url
  store.getSettings().stt.localWhisperUrl = url
  await assert.rejects(buildLlmCandidates(store, true), /loopback/)
  await assert.rejects(transcribeWithFailover({ store, requestedProvider: 'groq-whisper', ...speech }), /loopback/)
  assert.equal(await fetchOllamaEmbedding(url, 'model', 'text', true), null)
  assert.equal(fetch.mock.callCount(), 0)
})

test('Offline never falls back to cloud or custom models for chat or OCR, even with saved keys', async t => {
  const store = fixture()
  const fetch = t.mock.method(global, 'fetch', async (url, init) => {
    if (url.endsWith('/api/tags')) {
      return Response.json({ models: [{ name: 'vision' }, { name: 'model:123-cloud' }] })
    }
    return new Response('local endpoint down', { status: 503 })
  })
  const { ollamaProvider } = loadTs('src/main/services/llm/ollama')
  for (const hasImages of [true, false]) {
    const providers = []
    await assert.rejects(streamWithFailover({
      store, hasImages, includeCrossProvider: true,
      streamProviderFn: (_provider, params) => ollamaProvider.streamChat(params),
      onAttempt: info => providers.push(info.provider),
      streamParams: { messages: [], systemPrompt: 'fixture', onDelta() {} }
    }), /503/)
    assert.deepEqual(providers, ['ollama', 'ollama'])
  }
  for (const { arguments: [url, init] } of fetch.mock.calls) {
    assert.ok(isLoopbackUrl(url))
    assert.equal(init.redirect, 'error')
  }
  store.getSettings().llm.models.ollama = 'model:cloud'
  await assert.rejects(buildLlmCandidates(store, false), /local Ollama model/)
})

test('Offline forces local transcription even with stale cloud overrides and fallback enabled', async t => {
  const store = fixture()
  const fetch = t.mock.method(global, 'fetch', async () => new Response('server unavailable', { status: 503 }))
  assert.deepEqual(buildLiveSttCandidates(store), [])
  assert.equal(await findHealthyBatchFallbackProvider(store), null)
  await assert.rejects(transcribeWithFailover({ store, requestedProvider: 'groq-whisper', ...speech }), /503/)
  assert.equal(fetch.mock.callCount(), 1)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.ok(isLoopbackUrl(url))
  assert.equal(init.redirect, 'error')
})

test('Online speech success skips the local probe and online model fallback still works', async t => {
  const store = fixture(false)
  const fetch = t.mock.method(global, 'fetch', async () => Response.json({ text: 'Hello' }))
  const result = await transcribeWithFailover({ store, requestedProvider: 'groq-whisper', ...speech })
  assert.equal(result.text, 'Hello')
  assert.equal(fetch.mock.callCount(), 1)
  assert.match(fetch.mock.calls[0].arguments[0], /^https:\/\/api\.groq\.com\//)
  store.getSettings().llm.provider = 'ollama'
  const attempts = []
  await streamWithFailover({
    store, fetchTagsFn: async () => [],
    streamProviderFn: async (id, params) => {
      attempts.push(id)
      if (id === 'ollama') throw Error('local server unavailable')
      params.onDelta('response')
    },
    streamParams: { onDelta() {} }
  })
  assert.deepEqual(attempts, ['ollama', 'groq'])
})

test('Changing mode during a failed attempt and cancelling audio both prevent further attempts', async t => {
  const store = fixture(false)
  let calls = 0
  await assert.rejects(streamWithFailover({
    store,
    streamProviderFn: async () => {
      calls++
      store.getSettings().llm.offline = true
      throw Error('provider down')
    },
    streamParams: { onDelta() {} }
  }), /mode changed/)
  assert.equal(calls, 1)
  const controller = new AbortController()
  const fetch = t.mock.method(global, 'fetch', async () => {
    controller.abort()
    throw Error('cancelled')
  })
  await assert.rejects(transcribeWithFailover({
    store: fixture(false), requestedProvider: 'groq-whisper', signal: controller.signal, ...speech
  }), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
})

test('Retrieval reuses the corpus index, skips unnecessary embeddings and respects document changes', async t => {
  const fetch = t.mock.method(global, 'fetch', async () => Response.json({ embeddings: [[1, 0]] }))
  const options = { enabled: true, baseUrl: 'http://localhost:11434', model: 'embed', offline: true }
  const redis = chunkDocument('redis', 'cache', 'note', 'cache redis redis latency developer constructor')
  const queue = chunkDocument('queue', 'event', 'note', 'kafka kafka queue queue')
  const chunks = [...redis, ...queue]
  const first = await retrieveTopChunks('cache latency', chunks, 2, options)
  assert.equal(first[0].docId, 'redis')
  assert.deepEqual(await retrieveTopChunks('cache latency', chunks, 2, options), first)
  assert.equal((await retrieveTopChunks('kafka queue', chunks))[0].docId, 'queue')
  assert.equal((await retrieveTopChunks('constructor', chunks))[0].docId, 'redis')
  assert.equal((await retrieveTopChunks('cache', queue))[0].docId, 'queue')
  assert.equal(fetch.mock.callCount(), 0)
  const vectorChunks = [{ ...queue[0], embedding: [1, 0] }, ...redis]
  const semantic = await retrieveTopChunks('other', vectorChunks, 2, options)
  assert.equal(semantic[0].score, 3)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(fetch.mock.calls[0].arguments[1].redirect, 'error')
})
