const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { Worker } = require('node:worker_threads')
const { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const { loadTs } = require('./helpers.cjs')

function setup(t, { failWorker = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-test-'))
  const path = join(dir, 'studio-store.json')
  const handlers = {}
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (input) => Buffer.from(input).reverse(),
    decryptString: (input) => Buffer.from(input).reverse().toString('utf8')
  }
  const workers = []
  const updates = []
  const api = loadTs('src/main/ipc/storageHandlers', {
    electron: {
      app: { getPath: () => dir },
      safeStorage,
      ipcMain: { handle: (name, fn) => { handlers[name] = fn } }
    },
    './vaultWorker?nodeWorker': (options) => {
      if (failWorker) throw new Error('mock worker startup failure')
      const helpers = JSON.stringify(require.resolve('./helpers.cjs'))
      const worker = new Worker(`require(${helpers}).loadTs("src/main/ipc/vaultWorker")`, {
        ...options, eval: true
      })
      const post = worker.postMessage.bind(worker)
      worker.postMessage = (update) => {
        updates.push(update)
        post(update)
      }
      workers.push(worker)
      return worker
    }
  })
  t.after(async () => {
    await Promise.all(workers.map((worker) => worker.terminate()))
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    ...api, path, safeStorage, workers, updates, handlers,
    read: () => readFileSync(path, 'utf8'),
    open: () => new api.LocalDataStore()
  }
}

test('flush on quit persists the entire pending batch without exposing keys or custom headers', (t) => {
  const { open, read, path } = setup(t)
  const store = open()
  const settings = store.getSettings()
  const customApis = [{ id: 'p', headersJson: '{"Token":"secret-header"}' }]
  store.updateSettings({ ...settings, llm: { ...settings.llm, customApis } })
  store.setApiKey('groq', 'test-secret')
  store.setCustomApiKey('p', 'custom-secret')
  store.setDocumentsAndChunks([{ id: 'private-doc' }], [{ text: 'sensitive chunk' }])
  store.saveSession({ id: 'private-session' })
  assert.equal(existsSync(path), false)
  store.flushSync()
  assert.doesNotMatch(read(), /test-secret|custom-secret|secret-header|private-doc|sensitive chunk|private-session|plain:/)
  const reopened = open()
  assert.equal(reopened.getApiKey('groq'), 'test-secret')
  assert.equal(reopened.getCustomApiKey('p'), 'custom-secret')
  assert.equal(reopened.getSettings().llm.customApis[0].headersJson, customApis[0].headersJson)
  assert.equal(reopened.getSessions()[0].id, 'private-session')
  assert.equal(reopened.getDocuments()[0].id, 'private-doc')
  reopened.wipeAllLocalData(false)
  assert.equal(open().getApiKey('groq'), 'test-secret')
  assert.deepEqual(open().getDocuments(), [])
  assert.deepEqual(open().getSessions(), [])
  const previousKey = JSON.parse(read()).sealedVaultKey
  reopened.wipeAllLocalData(true)
  assert.notEqual(JSON.parse(read()).sealedVaultKey, previousKey)
  assert.equal(open().getSettings().llm.customApis[0].headersJson, '')
  assert.equal(open().getApiKey('groq'), '')
})

test('an unavailable API key cannot be silently discarded when another key is added', (t) => {
  const { open, read, safeStorage } = setup(t)
  const store = open()
  store.setApiKey('groq', 'first,second')
  store.flushSync()
  const before = read()
  const reopened = open()
  const decrypt = safeStorage.decryptString
  t.mock.method(console, 'error', () => {})
  safeStorage.decryptString = (value) => {
    const clear = decrypt(value)
    if (clear === 'second') throw new Error('mock OS keychain failure')
    return clear
  }
  assert.deepEqual(reopened.getApiKeys('groq'), ['first'])
  assert.throws(() => reopened.addApiKey('groq', 'third'), /partially locked/)
  reopened.flushSync()
  assert.equal(read(), before)
  safeStorage.decryptString = decrypt
  assert.deepEqual(reopened.getApiKeys('groq'), ['first', 'second'])
})

test('locked OS keychain preserves the original ciphertext across bounds and session saves', (t) => {
  const { safeStorage, open, read, path } = setup(t)
  safeStorage.isEncryptionAvailable = () => false
  const volatile = open()
  volatile.setApiKey('groq', 'test-secret')
  volatile.saveSession({ id: 'private' })
  volatile.flushSync()
  assert.equal(volatile.getApiKey('groq'), 'test-secret')
  assert.equal(existsSync(path), false)
  safeStorage.isEncryptionAvailable = () => true
  const store = open()
  store.setDocumentsAndChunks([{ id: 'resume' }], [])
  store.flushSync()
  const original = read()
  safeStorage.isEncryptionAvailable = () => false
  const locked = open()
  assert.equal(locked.isEncryptionAvailable(), false)
  locked.setWindowBounds({ width: 640, height: 480 })
  locked.saveSession({ id: 'transient' })
  locked.setApiKey('groq', 'transient-key')
  locked.flushSync()
  assert.equal(read(), original)
  safeStorage.isEncryptionAvailable = () => true
  assert.deepEqual(open().getDocuments(), [{ id: 'resume' }])
})

test('damaged ciphertext and invalid JSON are never silently replaced by an empty vault', (t) => {
  const { path, open, read } = setup(t)
  const store = open()
  store.saveSession({ id: 'example' })
  store.flushSync()
  const damaged = JSON.parse(read())
  damaged.encryptedVault.tag = Buffer.alloc(16).toString('base64')
  const log = t.mock.method(console, 'error', () => {})
  for (const original of [JSON.stringify(damaged), '{truncated']) {
    writeFileSync(path, original)
    const locked = open()
    assert.equal(locked.isEncryptionAvailable(), false)
    locked.updateSettings(locked.getSettings())
    locked.flushSync()
    assert.equal(read(), original)
  }
  assert.equal(log.mock.callCount(), 2)
})

test('legacy plaintext documents, sessions, and key pools migrate into encrypted storage', (t) => {
  const { open, read, path } = setup(t)
  const key = 'plain:' + Buffer.from('synthetic').toString('base64')
  writeFileSync(path, JSON.stringify({
    documents: [{ id: 'legacy-doc' }], sessions: [{ id: 'legacy-session' }],
    encryptedKeys: { groq: key }, encryptedKeyPools: { groq: [key] }
  }))
  open()
  assert.doesNotMatch(read(), /legacy-doc|legacy-session|plain:/)
  const store = open()
  assert.equal(store.getApiKey('groq'), 'synthetic')
  assert.equal(store.getDocuments()[0].id, 'legacy-doc')
  assert.equal(store.getSessions()[0].id, 'legacy-session')
})

test('only legacy saved Ollama profiles are upgraded to Offline mode', (t) => {
  const { open, path } = setup(t)
  writeFileSync(path, JSON.stringify({
    settings: { llm: { provider: 'ollama' }, stt: { provider: 'groq-whisper' } }
  }))
  const store = open()
  const settings = store.getSettings()
  assert.equal(settings.llm.offline, true)
  assert.equal(settings.stt.provider, 'local-whisper')
  const { leaveOffline } = loadTs('src/shared/offline')
  store.updateSettings(leaveOffline(settings))
  store.flushSync()
  const hybrid = open().getSettings()
  assert.equal(hybrid.llm.provider, 'ollama')
  assert.equal(hybrid.llm.offline, false)
  assert.equal(hybrid.stt.provider, 'groq-whisper')
})

test('session IPC acknowledges small updates and blocks Incognito writes', (t) => {
  const { registerStorageHandlers, handlers, open } = setup(t)
  const store = open()
  let cancellations = 0
  registerStorageHandlers(store, () => {}, () => { cancellations++ })
  const save = handlers['storage:upsert-session']
  assert.equal(save(null, { id: 'public' }), true)
  const settings = store.getSettings()
  store.updateSettings({ ...settings, overlay: { ...settings.overlay, incognitoMode: true } })
  assert.equal(save(null, { id: 'private' }), false)
  assert.deepEqual(store.getSessions(), [{ id: 'public' }])
  handlers['storage:wipe-all'](null, false)
  assert.equal(cancellations, 1)
  assert.deepEqual(open().getSessions(), [])
})

test('worker startup failure retries the complete batch synchronously', async (t) => {
  const { open, path } = setup(t, { failWorker: true })
  const log = t.mock.method(console, 'error', () => {})
  const store = open()
  store.saveSession({ id: 'pending' })
  for (let n = 0; n < 100 && !existsSync(path); n++) await delay(20)
  assert.equal(log.mock.callCount(), 1)
  assert.deepEqual(open().getSessions(), [{ id: 'pending' }])
})

test('worker coalesces bursts, posts only changed sessions, and cannot undo a wipe', { timeout: 15000 }, async (t) => {
  const { open, path, workers, updates } = setup(t)
  const store = open()
  store.setDocumentsAndChunks([{ id: 'resume' }], [{ text: 'résumé' }])
  store.saveSession({ id: 'past' })
  for (let i = 0; i < 100; i++) store.saveSession({ id: 'now', i })
  for (let n = 0; n < 500 && !existsSync(path); n++) await delay(20)
  assert.equal(updates.length, 1)
  assert.equal(open().getSessions()[0].i, 99)
  const worker = workers[0]
  const next = once(worker, 'message')
  worker.ref()
  store.saveSession({ id: 'now', i: 100 })
  await next
  assert.equal(updates[1].documents, undefined)
  assert.equal(updates[1].ragChunks, undefined)
  assert.deepEqual(updates[1].changedSessions, [{ id: 'now', i: 100 }])
  assert.deepEqual(open().getSessions(), [{ id: 'now', i: 100 }, { id: 'past' }])
  assert.equal(open().getRagChunks()[0].text, 'résumé')
  worker.prependOnceListener('message', () => store.wipeAllLocalData(true))
  const exited = once(worker, 'exit')
  store.saveSession({ id: 'late' })
  await exited
  assert.deepEqual(open().getSessions(), [])
  assert.deepEqual(open().getDocuments(), [])
})
