const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./helpers.cjs')

function fixture() {
  const { useAppStore: store } = loadTs('src/renderer/src/store/useAppStore')
  const state = store.getState
  const saves = []
  const snapshots = []
  const requests = []
  let settings = state().settings
  const api = {
    saveSettings: async next => (settings = next),
    getSettings: async () => settings,
    getCustomApiKeyStatuses: async () => [],
    abortLlmStream: async () => true,
    startLlmStream: async req => requests.push(req),
    upsertSession: async session => { saves.push(structuredClone(session)); return true },
    broadcastCompanionSnapshot: snapshot => snapshots.push(snapshot),
    wipeAllLocalData: async () => ({ docs: [], sessions: [], keyStatuses: [], customKeyStatuses: [], settings }),
    deleteSession: async () => []
  }
  global.window = { copilotApi: api }
  const speak = text => state().addTranscriptEntry({ speaker: 'user', text })
  const toggle = incognitoMode => state().saveSettings({
    ...settings, overlay: { ...settings.overlay, incognitoMode }
  })
  const complete = (requestId, text) => {
    state().handleLlmStreamEvent({ requestId, type: 'delta', text })
    state().handleLlmStreamEvent({ requestId, type: 'done' })
  }
  return { store, state, api, speak, toggle, saves, snapshots, requests, complete }
}

test('switching sources clears queued speech and manual Ask follows the selected speaker', async () => {
  const { state, speak, requests } = fixture()
  state().addTranscriptEntry({ speaker: 'interviewer', text: 'First question?' })
  speak('My own reply.')
  assert.equal(state().pendingAutoQuestion, 'First question?')
  await state().setAudioCaptureMode('mic')
  assert.equal(state().pendingAutoQuestion, '')
  speak('How does a server work?')
  await state().triggerAnswer()
  assert.equal(requests.at(-1).question, 'How does a server work?')
  await state().triggerAnswer()
  assert.match(requests.at(-1).question, /How does a server work/)
  assert.doesNotMatch(requests.at(-1).question, /First question/)
})

test('refinement keeps the next question on hold until asked, then resets on clear and new session', async () => {
  const { state, requests, complete } = fixture()
  await state().triggerAnswer({ questionOverride: 'What is a stack?' })
  complete(state().activeRequestId, 'An ordered collection.')
  state().toggleAnswerHold()
  state().addTranscriptEntry({ speaker: 'interviewer', text: 'And a queue?' })
  await state().triggerAnswer({ questionOverride: state().currentQuestion, previousAnswer: state().currentAnswer, refineAction: 'shorter' })
  assert.equal(state().answerHeld, true)
  assert.equal(state().pendingAutoQuestion, 'And a queue?')
  complete(state().activeRequestId, 'LIFO.')
  await state().triggerAnswer()
  assert.equal(requests.at(-1).question, 'And a queue?')
  assert.equal(state().answerHeld, false)
  state().toggleAnswerHold()
  await state().clearActiveBuffer()
  assert.equal(state().answerHeld, false)
  state().toggleAnswerHold()
  state().startNewSession()
  assert.equal(state().answerHeld, false)
})

test('spoken section formatting separates bullets without altering unfinished code fences', () => {
  const { separateSpokenSections } = loadTs('src/renderer/src/components/readerMarkdown')
  const fence = '~~~markdown\n- Hello\n**Simple example:** literal\n'
  const body = '- Point\n**Simple example:** text'
  assert.equal(separateSpokenSections(body), '- Point\n\n**Simple example:** text')
  assert.equal(separateSpokenSections(fence), fence)
  assert.equal(separateSpokenSections(fence + '~~~\n' + body), fence + '~~~\n- Point\n\n**Simple example:** text')
})

test('an incognito call never joins the next saved transcript or prompt', async () => {
  const { state, speak, toggle, saves, requests, complete } = fixture()
  speak('before')
  const first = state().currentSessionId
  await toggle(true)
  speak('private')
  await state().triggerAnswer({ questionOverride: 'private question' })
  complete(state().activeRequestId, 'private response')
  state().addScreenshot('data:private')
  await toggle(false)
  speak('after')
  await state().triggerAnswer({ questionOverride: 'public question' })
  assert.notEqual(first, state().currentSessionId)
  assert.equal(saves.length, 2)
  assert.deepEqual(saves[1].transcript.map(t => t.text), ['after'])
  assert.doesNotMatch(JSON.stringify([saves, requests.at(-1), state().sessions]), /private/)
})

test('wipe invalidates pending answer before IPC finishes and ignores late events', async () => {
  const { api, state, speak, saves, complete, snapshots } = fixture()
  await state().triggerAnswer({ questionOverride: 'question' })
  const id = state().activeRequestId
  let release
  api.wipeAllLocalData = () => new Promise(resolve => { release = resolve })
  const wiping = state().wipeAllLocalData()
  assert.equal(state().sessionTransitioning, true)
  assert.equal(state().activeRequestId, null)
  speak('late transcript')
  complete(id, 'late reply')
  release({ docs: [], sessions: [], keyStatuses: [], customKeyStatuses: [], settings: state().settings })
  await wiping
  complete(id, 'late reply')
  assert.deepEqual(saves, [])
  assert.deepEqual(state().sessions, [])
  assert.equal(state().currentAnswer, '')
  assert.deepEqual(snapshots.at(-1).transcript, [])
  assert.equal(state().sessionTransitioning, false)
})

test('two saves in flight do not lose Q&A or undo a later deletion', async () => {
  const { api, state, speak, complete } = fixture()
  const releases = []
  api.upsertSession = () => new Promise(resolve => releases.push(resolve))
  await state().triggerAnswer({ questionOverride: 'solve', imagesOverride: ['one', 'two'] })
  complete(state().activeRequestId, 'answer')
  speak('follow-up')
  const current = state().sessions[0]
  assert.equal(current.qaItems[0].answerMarkdown, 'answer')
  assert.equal(current.qaItems[0].screenshotsCount, 2)
  assert.equal(current.transcript.length, 1)
  await state().deleteSession(current.id)
  releases.reverse().forEach(resolve => resolve(true))
  await Promise.resolve()
  assert.deepEqual(state().sessions, [])
})

test('new and reloaded sessions ignore old streams, rejected starts clear busy state', async () => {
  const { api, state, speak, complete } = fixture()
  speak('saved')
  const saved = state().currentSessionId
  await state().triggerAnswer({ questionOverride: 'test' })
  const old = state().activeRequestId
  state().startNewSession()
  complete(old, 'cancelled')
  await state().triggerAnswer({ questionOverride: 'second' })
  const second = state().activeRequestId
  state().loadSession(saved)
  complete(second, 'cancelled')
  assert.equal(state().sessions.length, 1)
  assert.equal(state().currentAnswer, '')
  api.startLlmStream = async () => { throw new Error('connection failed') }
  await state().triggerAnswer({ questionOverride: 'test' })
  assert.equal(state().isStreaming, false)
  assert.match(state().statusNotice.text, /connection failed/)
})
