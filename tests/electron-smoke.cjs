// Run with Electron against out or an unpacked Windows build's app.asar.
// Exercise the real sandboxed preload, lazy tabs and worker resources, without
// accessing the desktop app's user profile, providers, microphone or hotkeys.
const { app, ipcMain, BrowserWindow, session } = require('electron')
const { join, resolve } = require('node:path')
const { readdirSync, mkdtempSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { Worker } = require('node:worker_threads')
const { once } = require('node:events')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { loadTs } = require('./helpers.cjs')
const root = resolve(process.argv[2] || '.')
const profile = mkdtempSync(join(tmpdir(), 'copilot-smoke-'))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
const deadline = setTimeout(() => { console.error('Smoke test timed out'); app.exit(1) }, 30000)

async function run() {
  const out = join(root, 'out')
  if (root.endsWith('.asar')) {
    let count = 0
    for (const section of ['main', 'preload', 'renderer']) {
      const built = resolve('out', section)
      for (const file of readdirSync(built, { recursive: true, withFileTypes: true })) {
        if (!file.isFile()) continue
        const source = join(file.parentPath, file.name)
        const target = join(out, section, source.slice(built.length + 1))
        assert.ok(readFileSync(source).equals(readFileSync(target)), 'Package mismatch in ' + target)
        count++
      }
    }
    console.log('Verified', count, 'packaged runtime files')
  }
  const { DEFAULT_SETTINGS } = loadTs('src/shared/constants')
  const { enterOffline } = loadTs('src/shared/offline')
  const settings = enterOffline(DEFAULT_SETTINGS)
  const replies = {
    'storage:get-settings': settings, 'storage:get-sessions': [],
    'storage:get-key-statuses': [], 'storage:get-custom-key-statuses': [],
    'stealth:get-status': null, 'hotkeys:get-statuses': {}, 'companion:status': null,
    'rag:list-docs': [], 'screen:list-displays': [], 'stt:live:stop': true
  }
  for (const [channel, value] of Object.entries(replies)) ipcMain.handle(channel, () => value)
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_request, reply) => reply({ cancel: true })
  )
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  const win = new BrowserWindow({
    show: false,
    webPreferences: { preload: join(out, 'preload/index.js'), sandbox: true, contextIsolation: true }
  })
  const errors = []
  win.webContents.on('preload-error', (_e, _path, err) => errors.push(String(err)))
  win.webContents.on('console-message', (details) => {
    if (details.level === 'error') errors.push(details.message)
  })
  await win.loadFile(join(out, 'renderer/index.html'))
  const mainText = () => win.webContents.executeJavaScript('document.querySelector("main")?.innerText || ""')
  for (const tab of ['live', 'transcript', 'context', 'mock', 'history', 'settings']) {
    let previous = await mainText()
    win.webContents.send('ui:navigate-tab', tab)
    let value
    for (let i = 0; i < 80; i++) {
      await wait(50)
      value = await mainText()
      if (value && !/Loading view|Initializing Audio/.test(value) && (tab === 'live' || value !== previous)) break
    }
    assert.ok(value && !/Loading view|Initializing Audio/.test(value) && (tab === 'live' || value !== previous),
      tab + ' failed ' + errors.join(' '))
    console.log('Loaded', tab, value.slice(0, 32))
  }
  assert.deepEqual(errors, [])
  const mainDir = join(out, 'main')
  const findWorker = prefix => join(mainDir, readdirSync(mainDir).find(f => f.startsWith(prefix)))
  for (const [language, code] of [['python', 'print(int(input()) + 1)'],
    ['javascript', 'console.log(Number(readline()) + 1)'], ['typescript', 'const a: number = 42; print(a)']]) {
    const worker = new Worker(findWorker('snippetWorker-'), {
      workerData: { language, code, stdin: '41' }, env: {}, resourceLimits: { maxOldGenerationSizeMb: 96 }
    })
    const [result] = await once(worker, 'message')
    assert.equal(result.stdout, '42', JSON.stringify(result))
    console.log('Executed', language)
  }
  const vault = new Worker(findWorker('vaultWorker-'), {
    workerData: { path: join(profile, 'fixture.json'), key: Buffer.alloc(32) }
  })
  vault.postMessage({ metadata: { settings }, changedSessions: [], sessionIds: [] })
  assert.deepEqual(await once(vault, 'message'), ['ready'])
  await vault.terminate()
  console.log('Vault worker ready')
  win.destroy()
}

app.whenReady().then(run).then(() => {
  clearTimeout(deadline)
  app.exit(0)
}).catch(error => {
  console.error(error)
  app.exit(1)
})
