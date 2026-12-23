const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./helpers.cjs')

const { DEFAULT_SETTINGS, LLM_PROVIDERS, normalizeGroqModel } = loadTs('src/shared/constants')
const { buildLlmCandidates, resetLlmKeyRotationCursors, streamWithFailover } =
  loadTs('src/main/services/llm/failover', { './gemini': {} })
const { transcribeWithFailover } =
  loadTs('src/main/services/stt/failover', { './geminiTranscribe': {} })
const textModel = 'openai/gpt-oss-20b'
const largeModel = 'openai/gpt-oss-120b'
const visionModel = 'qwen/qwen3.8-27b'

function fixture(keys = ['dummy']) {
  const settings = structuredClone(DEFAULT_SETTINGS)
  return {
    getSettings: () => settings,
    getApiKeys: id => id === 'groq' ? keys : [],
    getApiKey: id => id === 'groq' ? keys[0] : ''
  }
}

test('fresh installs use Groq Whisper Turbo and GPT-OSS 20B with readable stationary answers', () => {
  const { audio, stt, llm, overlay } = DEFAULT_SETTINGS
  assert.equal(stt.provider, 'groq-whisper')
  assert.equal(stt.groqModel, 'whisper-large-v3-turbo')
  assert.equal(llm.provider, 'groq')
  assert.equal(llm.models.groq, textModel)
  assert.deepEqual(LLM_PROVIDERS.find(p => p.id === 'groq').models, [textModel, largeModel, visionModel])
  assert.equal(audio.silenceDurationMs, 450)
  assert.equal(audio.maxChunkDurationMs, 6500)
  assert.equal(overlay.fontSize, 16)
  assert.equal(overlay.autoScroll, false)
})

test('unavailable Groq models migrate while custom and currently supported models are retained', async () => {
  assert.equal(normalizeGroqModel(''), textModel)
  assert.equal(normalizeGroqModel('llama-3.3-70b-versatile'), textModel)
  assert.equal(normalizeGroqModel('meta-llama/llama-4-scout-17b-16e-instruct'), visionModel)
  assert.equal(normalizeGroqModel(largeModel), largeModel)
  assert.equal(normalizeGroqModel('other-model'), 'other-model')
  resetLlmKeyRotationCursors()
  const store = fixture(['a', 'b'])
  store.getSettings().llm.models.groq = 'llama-3.3-70b-versatile'
  const { ordered } = await buildLlmCandidates(store, false)
  assert.deepEqual(ordered.map(c => [c.model, c.apiKey]), [
    [textModel, 'a'], [textModel, 'b'], [largeModel, 'a'], [largeModel, 'b'],
    [visionModel, 'a'], [visionModel, 'b']
  ])
})

test('images only reach Qwen on Groq, including fallback from another provider', async () => {
  const store = fixture()
  const { llm } = store.getSettings()
  for (const provider of ['groq', 'gemini']) {
    llm.provider = provider
    const { ordered } = await buildLlmCandidates(store, true)
    assert.deepEqual(ordered.map(c => c.model), [visionModel])
  }
  llm.provider = 'groq'
  llm.autoFallback = false
  await assert.rejects(buildLlmCandidates(store, true), /select Qwen/i)
  llm.models.groq = visionModel
  const { primary } = await buildLlmCandidates(store, true)
  assert.equal(primary.model, visionModel)
})

test('Groq transcribes and streams only answer text, using low reasoning and a bounded classifier budget', async t => {
  const store = fixture()
  const calls = []
  t.mock.method(global, 'fetch', async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer dummy')
    if (url === 'https://api.groq.com/openai/v1/audio/transcriptions') {
      assert.equal(init.body.get('model'), 'whisper-large-v3-turbo')
      return Response.json({ text: 'Tell me about yourself.' })
    }
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions')
    calls.push(JSON.parse(init.body))
    return new Response(
      'data: {"choices":[{"delta":{"reasoning":"hidden"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"!"}}]}\n\ndata: [DONE]\n\n'
    )
  })
  const result = await transcribeWithFailover({
    store, requestedProvider: store.getSettings().stt.provider, speaker: 'user',
    bytes: new Uint8Array([1]), mimeType: 'audio/wav'
  })
  assert.equal(result.text, 'Tell me about yourself.')
  for (const [model, maxTokens] of [[textModel, 1400], [largeModel, 8], [visionModel, 2500]]) {
    const chunks = []
    const images = model === visionModel ? [{ mimeType: 'image/png', base64Data: 'AA==' }] : undefined
    store.getSettings().llm.models.groq = model
    await streamWithFailover({
      store, hasImages: Boolean(images), maxAttempts: 1, includeOllamaFallback: false,
      streamParams: {
        systemPrompt: 'fixture', temperature: 0.3, maxTokens,
        messages: [{ role: 'user', content: result.text, images }],
        onDelta: chunk => chunks.push(chunk)
      }
    })
    assert.deepEqual(chunks, ['Hello', '!'])
    const body = calls.at(-1)
    assert.equal(body.model, model)
    assert.equal(body.stream, true)
    assert.equal(body.temperature, 0.3)
    assert.equal(body.max_completion_tokens, Math.max(maxTokens, 128))
    assert.equal(body.max_tokens, undefined)
    assert.equal(body.reasoning_format, undefined)
    if (images) {
      assert.equal(body.messages[1].content[1].image_url.url, 'data:image/png;base64,AA==')
      assert.equal(body.reasoning_effort, undefined)
      assert.equal(body.include_reasoning, undefined)
    } else {
      assert.equal(body.reasoning_effort, 'low')
      assert.equal(body.include_reasoning, false)
    }
  }
})
