// Run with node_modules/.bin/electron tests/reader-smoke.cjs after building.
// READER_SHOTS=1 also saves images of the isolated test window in out/.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { loadTs } = require('./helpers.cjs')
const out = join(__dirname, '..', 'out')
const profile = mkdtempSync(join(tmpdir(), 'copilot-reader-'))
app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.commandLine.appendSwitch('force-device-scale-factor', '1')
const timeout = setTimeout(() => { console.error('Reader test timed out'); app.exit(1) }, 30000)

const opening = '**Start saying:** I compare **heap snapshots** before and after reconnecting the stream.'
const details = [
  '**Key points:**',
  '- Look for listeners that survive when the component unmounts.',
  '- Cancel timers and **unsubscribe** in the effect cleanup.',
  '- Use functional updates so callbacks read the latest state.',
  '**Simple example:** If each reconnect adds a listener, one message can trigger three updates. I remove the old listener first.'
].join('\n')
const shorter = 'I profile the heap, clean up subscriptions and use functional updates.'

async function run() {
  const { DEFAULT_SETTINGS, SAMPLE_TEST_QUESTIONS } = loadTs('src/shared/constants')
  const sample = SAMPLE_TEST_QUESTIONS.find(s => s.mode === 'technical')
  const errors = []
  const requests = []
  const replies = {
    'storage:get-settings': DEFAULT_SETTINGS,
    'storage:get-key-statuses': [{ provider: 'groq', configured: true }],
    'storage:get-custom-key-statuses': [], 'storage:get-sessions': [],
    'storage:upsert-session': true, 'hotkeys:get-statuses': {}, 'stealth:get-status': null,
    'companion:status': null, 'rag:list-docs': [], 'screen:list-displays': [], 'stt:live:stop': true
  }
  for (const [channel, value] of Object.entries(replies)) ipcMain.handle(channel, () => value)
  ipcMain.handle('storage:save-settings', (_event, settings) => settings)
  ipcMain.handle('llm:stream-start', (_event, req) => { requests.push(req); return true })
  let transcriptions = 0
  ipcMain.handle('stt:transcribe', () => { transcriptions++; return { text: '' } })

  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_request, reply) => reply({ cancel: true })
  )
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
  session.defaultSession.setDisplayMediaRequestHandler((_req, reply) => reply({}))
  const win = new BrowserWindow({
    frame: false, show: false, width: 520, height: 680, useContentSize: true,
    webPreferences: {
      preload: join(out, 'preload/index.js'), sandbox: true, contextIsolation: true,
      backgroundThrottling: false
    }
  })
  const web = win.webContents
  web.on('preload-error', (_e, _path, err) => errors.push(String(err)))
  web.on('console-message', details => { if (details.level === 'error') errors.push(details.message) })
  const query = (fn, arg) => web.executeJavaScript('(' + fn + ')(' + JSON.stringify(arg) + ')')
  const until = async (description, condition, attempts = 100) => {
    for (let i = 0; i < attempts; i++) {
      assert.deepEqual(errors, [])
      if (await condition()) return
      await wait(40)
    }
    assert.fail('Timed out waiting for ' + description + '\n' + await query(() => document.body.innerText))
  }
  const visible = selector => until(selector, () => query(s => !!document.querySelector(s)?.offsetHeight, selector))
  const click = async (selector, text) => {
    await visible(selector)
    const clicked = await query(([s, label]) => {
      const el = [...document.querySelectorAll(s)].find(btn => !label || btn.innerText.trim() === label)
      if (!el) return false
      const { x, y, width, height } = el.getBoundingClientRect()
      if (el.disabled || !el.contains(document.elementFromPoint(x + width / 2, y + height / 2))) return false
      el.click()
      return true
    }, [selector, text])
    assert.ok(clicked, 'Button unavailable or covered: ' + (text || selector))
  }
  const checkLayout = async (name, width = 520, height = 680) => {
    await query(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))
    assert.deepEqual(await query(() => [innerWidth, innerHeight]), [width, height])
    const clipped = await query(() => {
      const controls = document.querySelectorAll('header, nav, .reader, .reader-scroll, button, input, select')
      return Array.from(controls).filter(el => {
        const r = el.getBoundingClientRect()
        return r.width && (r.left < -1 || r.right > innerWidth + 1 ||
          (el.matches('header, nav, .reader, .reader-scroll') && el.scrollWidth > el.clientWidth + 1))
      }).map(el => el.title || el.className || el.tagName)
    })
    assert.deepEqual(clipped, [], name + ' overflow: ' + clipped.join(', '))
    if (name && process.env.READER_SHOTS === '1') {
      const image = await web.capturePage(undefined, { stayHidden: true })
      assert.deepEqual(image.getSize(), { width, height })
      writeFileSync(join(out, name + '.png'), image.toPNG())
    }
  }
  const stream = (type, payload) => web.send('llm:stream-event', {
    requestId: requests.at(-1).requestId, type, ...payload
  })
  const finished = '.reader-answer[aria-busy="false"]'
  const hold = '.reader-controls button[title^="Keep"]'
  const fontSize = () => query(() => parseFloat(getComputedStyle(document.querySelector('.teleprompter-markdown')).fontSize))
  const scrollHeight = () => query(() => document.querySelector('.reader-scroll').clientHeight)

  await win.loadFile(join(out, 'renderer/index.html'))
  await visible('.reader-sample')
  assert.equal(await query(() => document.querySelectorAll('.reader-sample').length), SAMPLE_TEST_QUESTIONS.length)
  assert.match(await query(() => document.querySelector('.reader-foot').innerText), /Groq Whisper.*GPT-OSS 20B/i)
  assert.equal(await query(() => !!document.querySelector('.reader-setup')), false)
  await checkLayout('ready')
  await click('.reader-sample[title=' + JSON.stringify(sample.question) + ']')
  await until('sample request', () => requests.length === 1)
  assert.equal(requests[0].question, sample.question)
  assert.equal(requests[0].mode, sample.mode)
  await visible('.reader-stop')
  stream('ttft', { ttftMs: 260, provider: 'groq', model: DEFAULT_SETTINGS.llm.models.groq })
  stream('delta', { text: opening })
  await visible('.reader-answer[aria-busy="true"] .reader-lead')
  stream('delta', { text: '\n' + details })
  stream('done', { totalMs: 810 })
  await visible(finished + ' .reader-example')
  assert.match(await query(() => document.querySelector('.reader-foot').innerText), /0\.26s/)
  await checkLayout('answer')

  win.setContentSize(555, 374)
  await until('short window', () => query(() => innerWidth === 555 && innerHeight === 374))
  await checkLayout('short', 555, 374)
  assert.ok(await scrollHeight() >= 150, 'Insufficient reading space at 374px')
  await click('.toggle-answer-tools')
  await visible('select[aria-label="Answer format"]')
  await click('.toggle-answer-tools')
  win.setContentSize(520, 680)
  await until('restore window', () => query(() => innerWidth === 520 && innerHeight === 680))

  await click(hold)
  await visible(hold + '[aria-pressed="true"]')
  const size = await fontSize()
  await click('[title="Larger answer text"]')
  await until('larger answer', async () => (await fontSize()) === size + 1)
  const beforeFocus = await scrollHeight()
  await click('[aria-label="Focus on answer"]')
  await visible('.reader.focused .reader-answer')
  assert.equal(await query(() => !!document.querySelector('nav, .reader-actions, .reader-compose')), false)
  assert.ok(await scrollHeight() > beforeFocus)
  await checkLayout('focus')
  await click('[aria-label="Exit focus"]')
  await visible('.reader-actions')
  await click('[title="Smaller answer text"]')
  await until('original size', async () => (await fontSize()) === size)

  win.setContentSize(360, 520)
  await until('narrow window', () => query(() => innerWidth === 360 && innerHeight === 520))
  await checkLayout('narrow', 360, 520)
  await click('[aria-label="Focus on answer"]')
  await visible('.reader.focused .reader-answer')
  await checkLayout(null, 360, 520)
  await click('[aria-label="Exit focus"]')
  await click('.reader-actions button', 'Shorter')
  await until('refinement request', () => requests.length === 2)
  assert.equal(requests[1].refineAction, 'shorter')
  assert.equal(requests[1].previousAnswer, opening + '\n' + details)
  assert.equal(requests[1].question, sample.question)
  stream('delta', { text: shorter })
  stream('done', { totalMs: 470 })
  await visible(finished)
  assert.equal(await query(() => document.querySelector('.reader-answer').innerText.trim()), shorter)
  await visible(hold + '[aria-pressed="true"]')
  await click(hold)
  await visible(hold + '[aria-pressed="false"]')
  await click('[title="Clear question and answer"]')
  await visible('.reader-ready')
  await checkLayout(null, 360, 520)
  assert.equal(await query(() => !!document.querySelector('.reader-answer, .reader-question')), false)

  // The mic check gets a generated input track. Keep the native permission
  // denied so a regression cannot capture the host's microphone.
  win.setContentSize(555, 680)
  web.send('ui:navigate-tab', 'settings')
  await until('audio settings', () => query(() => [...document.querySelectorAll('button')]
    .some(b => b.innerText.trim() === 'Audio & Speech')))
  await click('button', 'Audio & Speech')
  await visible('meter[aria-label="Microphone input level"]')
  await web.executeJavaScript(`(async () => {
    const ctx = window.testTone = new AudioContext()
    await ctx.resume()
    const tone = ctx.createOscillator()
    const dest = ctx.createMediaStreamDestination()
    tone.connect(dest)
    tone.start()
    window.testStream = dest.stream
    navigator.mediaDevices.getUserMedia = async () => dest.stream
    ;[...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Test mic').scrollIntoView({ block: 'center' })
  })()`, true)
  await click('button', 'Test mic')
  await until('local meter signal', () => query(() => document.querySelector('meter').value > -50))
  await until('microphone auto stop', () => query(() =>
    document.body.innerText.includes('Signal detected') &&
    window.testStream.getAudioTracks()[0].readyState === 'ended'), 180)
  await query(() => window.testTone.close())
  assert.equal(transcriptions, 0)
  assert.equal(requests.length, 2)
  assert.deepEqual(errors, [])
  console.log('Reader passed: stream, hold, size, focus, short and narrow layouts, refine, clear, local mic auto stop')
  win.destroy()
}

app.whenReady().then(run).then(() => {
  clearTimeout(timeout)
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
