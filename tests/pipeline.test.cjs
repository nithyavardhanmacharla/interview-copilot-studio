const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./helpers.cjs')
const { DEFAULT_SETTINGS } = loadTs('src/shared/constants')

function fixture() {
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.llm.provider = 'groq'
  settings.llm.autoFallback = false
  const channels = {}
  const calls = []
  const events = []
  const store = {
    getSettings: () => settings,
    getApiKey: () => 'dummy', getApiKeys: () => ['dummy'],
    getRagChunks: () => [], getDocuments: () => [],
    setDocumentsAndChunks: docs => calls.push(docs)
  }
  const electron = { ipcMain: { handle: (id, fn) => { channels[id] = arg => fn(null, arg) } } }
  const window = { isDestroyed: () => false, webContents: { send: (_, data) => events.push(data) } }
  const companion = { hasClients: () => false, broadcastSnapshot() {} }
  return { settings, store, channels, calls, events, electron, window, companion }
}

test('cancel during retrieval prevents the prompt from reaching any model', async () => {
  const { store, channels, calls, events, electron, window, companion } = fixture()
  const retrieving = Promise.withResolvers()
  const { registerLlmHandlers } = loadTs('src/main/ipc/llmHandlers', {
    electron,
    '../services/rag/retriever': { retrieveTopChunks: () => retrieving.promise },
    '../services/llm/failover': { streamWithFailover: async options => calls.push(options) }
  })
  const cancel = registerLlmHandlers(store, () => window, companion)
  const pending = channels['llm:stream-start']({
    requestId: '1', transcriptContext: '', question: 'test', mode: 'technical'
  })
  cancel()
  retrieving.resolve([])
  await pending
  assert.deepEqual(calls, [])
  assert.deepEqual(events, [])
})

test('first text timing excludes leading whitespace while preserving Markdown and companion output', async t => {
  const { store, channels, events, electron, window, companion } = fixture()
  const snapshots = []
  companion.hasClients = () => true
  companion.broadcastSnapshot = snapshot => snapshots.push(snapshot)
  let now = 1000
  t.mock.method(Date, 'now', () => now)
  const { registerLlmHandlers } = loadTs('src/main/ipc/llmHandlers', {
    electron,
    '../services/llm/failover': { streamWithFailover: async ({ streamParams }) => {
      now += 10
      streamParams.onDelta('\n')
      streamParams.onDelta('    ')
      assert.deepEqual(events, [])
      assert.deepEqual(snapshots, [])
      now += 70
      streamParams.onDelta('return')
      now += 20
      streamParams.onDelta(' ')
      streamParams.onDelta('42')
      return { provider: 'groq', model: 'openai/gpt-oss-20b' }
    } }
  })
  registerLlmHandlers(store, () => window, companion)
  await channels['llm:stream-start']({
    requestId: 'ttft', transcriptContext: '', question: 'test', mode: 'technical'
  })
  assert.deepEqual(events.map(e => e.type), ['ttft', 'delta', 'delta', 'delta', 'done'])
  assert.equal(events[0].ttftMs, 80)
  assert.equal(events.at(-1).ttftMs, 80)
  assert.equal(events.at(-1).totalMs, 100)
  assert.equal(events.map(e => e.text).join(''), '\n    return 42')
  assert.equal(snapshots.at(-1).answerMarkdown, '\n    return 42')
  assert.equal(snapshots[0].ttftMs, 80)
})

test('a whitespace-only provider response cannot report a successful answer or latency', async () => {
  const { store, channels, events, electron, window, companion } = fixture()
  const { registerLlmHandlers } = loadTs('src/main/ipc/llmHandlers', {
    electron,
    '../services/llm/failover': { streamWithFailover: async ({ streamParams }) => {
      streamParams.onDelta('\n  \t')
      return { provider: 'groq', model: 'openai/gpt-oss-20b' }
    } }
  })
  registerLlmHandlers(store, () => window, companion)
  await channels['llm:stream-start']({
    requestId: 'blank', transcriptContext: '', question: 'test', mode: 'technical'
  })
  assert.deepEqual(events.map(e => e.type), ['error'])
  assert.match(events[0].error, /no answer text/)
})

test('a wipe cancels an old document import even if the parser returns later', async () => {
  const { channels, calls, store, electron, window } = fixture()
  const parsing = Promise.withResolvers()
  const { registerRagHandlers } = loadTs('src/main/ipc/ragHandlers', {
    electron, '../services/llm/failover': {},
    '../services/rag/parser': { parseDocumentFromBuffer: () => parsing.promise }
  })
  const cancel = registerRagHandlers(store, () => window)
  const importing = channels['rag:ingest-buffer']({ name: 'example.txt', kind: 'note', buffer: new ArrayBuffer(1) })
  cancel()
  parsing.resolve({ text: 'late', sizeBytes: 4, fileType: 'txt' })
  await assert.rejects(importing, { name: 'AbortError' })
  assert.deepEqual(calls, [])
  await channels['rag:ingest-text']({ name: 'fresh', kind: 'note', text: 'current' })
  assert.equal(calls[0][0].name, 'fresh')
})

test('abort after the first token releases an unresponsive LLM and ignores delayed data', { timeout: 2000 }, async () => {
  const { store } = fixture()
  const { streamWithFailover } = loadTs('src/main/services/llm/failover', { './router': {} })
  const controller = new AbortController()
  const sent = Promise.withResolvers()
  const output = []
  const running = streamWithFailover({
    store,
    streamProviderFn: (_provider, params) => {
      params.onDelta('first')
      sent.resolve(params)
      return new Promise(() => {})
    },
    streamParams: { onDelta: text => output.push(text), signal: controller.signal }
  })
  const params = await sent.promise
  controller.abort()
  await assert.rejects(running, { name: 'AbortError' })
  params.onDelta('late')
  assert.deepEqual(output, ['first'])
  assert.equal(params.signal.aborted, true)
})

test('a failed key rotates to another key on the same model without mixing streams', async () => {
  const { store } = fixture()
  store.getApiKeys = () => ['first', 'second']
  const { streamWithFailover } = loadTs('src/main/services/llm/failover', { './router': {} })
  const attempts = []
  await streamWithFailover({
    store,
    streamProviderFn: async (provider, params) => {
      attempts.push([provider, params.apiKey, params.model])
      if (attempts.length === 1) throw Error('429 quota exceeded')
      params.onDelta('success')
    },
    streamParams: { onDelta() {} }
  })
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0][2], attempts[1][2])
  assert.notEqual(attempts[0][1], attempts[1][1])
})

test('OpenAI-compatible providers stream text across arbitrary transport boundaries', async t => {
  const { streamOpenAICompatible } = loadTs('src/main/services/llm/openaiCompatible')
  const bytes = Buffer.from('data: {"choices":[{"delta":{"content":"Hello 🌱"}}]}\n\ndata: [DONE]\n\n')
  const response = new Response(new ReadableStream({
    start(controller) {
      for (const b of bytes) controller.enqueue(Uint8Array.of(b))
      controller.close()
    }
  }))
  t.mock.method(global, 'fetch', async () => response)
  const text = []
  await streamOpenAICompatible({ allowEmptyKey: true, endpoint: 'https://example.invalid' }, {
    messages: [{ role: 'user', content: 'Hello' }], onDelta: chunk => text.push(chunk)
  })
  assert.deepEqual(text, ['Hello 🌱'])
})

test('a companion reset clears private text even with no connected device', () => {
  const { LanCompanionServer } = loadTs('src/main/services/companion/lanServer')
  const server = new LanCompanionServer()
  const empty = { mode: 'technical', question: '', answerMarkdown: '', transcript: [], isStreaming: false }
  server.broadcastSnapshot({ ...empty, transcript: [{ text: 'private' }] })
  server.broadcastSnapshot({ ...empty, answerMarkdown: 'answer' }, true)
  assert.equal(server.latestSnapshot.transcript.length, 1)
  server.broadcastSnapshot(empty)
  assert.deepEqual(server.latestSnapshot, empty)
})

test('offline audio to answer pipeline uses local speech, retrieved context and streamed tokens', async t => {
  const { channels, store, settings, electron, events, companion, window } = fixture()
  const { enterOffline } = loadTs('src/shared/offline')
  const { chunkDocument } = loadTs('src/main/services/rag/chunker')
  const { transcribeWithFailover } = loadTs('src/main/services/stt/failover')
  const { registerLlmHandlers } = loadTs('src/main/ipc/llmHandlers', { electron })
  const offline = enterOffline(settings)
  store.getSettings = () => offline
  const docs = chunkDocument('1', 'portfolio', 'resume', 'Redis cut checkout latency on our project.')
  store.getRagChunks = () => docs
  const destinations = []
  t.mock.method(global, 'fetch', async (url, init) => {
    destinations.push(url)
    assert.equal(init.redirect, 'error')
    if (url.endsWith('/audio/transcriptions')) {
      assert.equal(init.body.get('file').size, 4)
      return Response.json({ text: 'How did you improve latency?' })
    }
    if (url.endsWith('/api/chat')) {
      const body = JSON.parse(init.body)
      assert.match(body.messages[0].content, /Redis cut checkout latency/)
      assert.match(body.messages[1].content, /How did you improve latency/)
      return new Response('{"message":{"content":"Used "}}\n{"message":{"content":"Redis."},"done":true}\n')
    }
    throw Error('Unexpected request')
  })
  registerLlmHandlers(store, () => window, companion)
  const speech = await transcribeWithFailover({
    store, requestedProvider: 'local-whisper', bytes: new Uint8Array(4),
    mimeType: 'audio/wav', speaker: 'interviewer'
  })
  assert.equal(await channels['llm:check-is-question'](speech.text), true)
  await channels['llm:stream-start']({
    requestId: 'test', mode: 'technical', question: speech.text, transcriptContext: ''
  })
  assert.equal(events.at(-1).type, 'done', events.at(-1).error)
  assert.deepEqual(events.at(-1).ragSources, ['portfolio'])
  assert.equal(events.filter(e => e.type === 'delta').map(e => e.text).join(''), 'Used Redis.')
  assert.deepEqual(destinations, [offline.stt.localWhisperUrl, offline.llm.ollamaBaseUrl + '/api/chat'])
})

function stagedFixture(t) {
  const f = fixture()
  const chunks = []
  f.store.getRagChunks = () => chunks
  const snapshots = [], requests = []
  f.companion.hasClients = () => true
  f.companion.broadcastSnapshot = snapshot => snapshots.push(snapshot)
  const { registerLlmHandlers } = loadTs('src/main/ipc/llmHandlers', {
    electron: f.electron,
    '../services/llm/failover': { streamWithFailover: options => {
      const result = Promise.withResolvers()
      const info = { provider: 'groq', model: f.settings.llm.models.groq, attemptIndex: 1 }
      options.onAttempt(info)
      requests.push({ ...options.streamParams, done: () => result.resolve(info), fail: result.reject })
      return result.promise
    } }
  })
  const cancel = registerLlmHandlers(f.store, () => f.window, f.companion)
  t.after(cancel)
  const req = {
    requestId: 'early', mode: 'technical', question: 'How does caching work?',
    transcriptContext: '[Interviewer]: How does caching work?', speechEndedAt: Date.now() - 335
  }
  const prepare = async () => {
    req.speechEndedAt = Date.now() - 335
    await f.channels['llm:prepare-spoken'](req)
    await new Promise(resolve => setImmediate(resolve))
  }
  const commit = (change = {}) => f.channels['llm:stream-start']({ ...req, requestId: 'actual', imagesBase64: [], ...change })
  return { ...f, req, requests, snapshots, prepare, commit, cancel }
}

test('preparation is private until confirmation and streams the same answer to desktop and companion', async t => {
  const { requests, events, snapshots, prepare, commit } = stagedFixture(t)
  await prepare()
  requests[0].onDelta('The opening.')
  assert.deepEqual(events, [])
  assert.deepEqual(snapshots, [])
  const result = commit()
  assert.equal(requests.length, 1)
  assert.deepEqual(events.map(e => e.type), ['status', 'ttft', 'delta'])
  requests[0].onDelta(' And the rest.')
  requests[0].done()
  await result
  assert.ok(events.every(e => e.requestId === 'actual'))
  assert.equal(events.at(-1).type, 'done')
  assert.equal(snapshots.at(-1).answerMarkdown, 'The opening. And the rest.')
})

test('a complete early answer stays invisible until the same turn is confirmed', async t => {
  const { requests, events, snapshots, prepare, commit } = stagedFixture(t)
  await prepare()
  requests[0].onDelta('Full answer')
  requests[0].done()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(events, [])
  assert.deepEqual(snapshots, [])
  await commit()
  assert.equal(requests.length, 1)
  assert.equal(events.at(-1).type, 'done')
  assert.deepEqual(snapshots.map(s => s.answerMarkdown), ['Full answer'])
})

test('resuming speech and session changes discard previews without publishing', async t => {
  const { requests, events, snapshots, prepare, channels, cancel } = stagedFixture(t)
  await prepare()
  await channels['llm:stream-abort']('early')
  assert.ok(requests[0].signal.aborted)
  requests[0].onDelta('stale')
  requests[0].done()
  await prepare()
  cancel()
  assert.ok(requests[1].signal.aborted)
  requests[1].onDelta('also stale')
  requests[1].done()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(events, [])
  assert.deepEqual(snapshots, [])
})

for (const change of ['transcript', 'documents', 'question', 'image', 'failure']) {
  test('confirmed answer reruns after a preview mismatch or ' + change, async t => {
    const { requests, events, prepare, commit, store } = stagedFixture(t)
    await prepare()
    requests[0].onDelta('wrong')
    const update = {}
    if (change === 'transcript') update.transcriptContext = 'Additional speaker'
    if (change === 'documents') store.getRagChunks = () => []
    if (change === 'question') update.question = 'A different question?'
    if (change === 'image') update.imagesBase64 = ['data:image/png;base64,AA==']
    if (change === 'failure') requests[0].fail(new Error('temporary failure'))
    await new Promise(resolve => setImmediate(resolve))
    const reply = commit(update)
    await new Promise(resolve => setImmediate(resolve))
    assert.ok(requests[0].signal.aborted)
    requests[0].done()
    assert.equal(requests.length, 2)
    requests[1].onDelta('right')
    requests[1].done()
    await reply
    assert.deepEqual(events.filter(e => e.type === 'delta').map(e => e.text), ['right'])
  })
}

test('preparation never starts for other providers, offline, ambiguous or disabled questions', async t => {
  const { settings, req, requests, prepare } = stagedFixture(t)
  settings.llm.offline = true
  await prepare()
  settings.llm.offline = false
  settings.llm.provider = 'gemini'
  await prepare()
  settings.llm.provider = 'groq'
  settings.audio.earlyTranscription = false
  await prepare()
  settings.audio.earlyTranscription = true
  req.question = 'This needs another clause'
  await prepare()
  assert.equal(requests.length, 0)
})
