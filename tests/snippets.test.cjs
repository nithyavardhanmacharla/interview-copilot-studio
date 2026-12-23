const test = require('node:test')
const assert = require('node:assert/strict')
const { Worker } = require('node:worker_threads')
const { loadTs } = require('./helpers.cjs')

let run
const { registerCodeHandlers } = loadTs('src/main/ipc/codeHandlers', {
  electron: { ipcMain: { handle: (_channel, handler) => { run = req => handler(null, req) } } },
  './snippetWorker?nodeWorker': options => new Worker(
    'require(' + JSON.stringify(require.resolve('./helpers.cjs')) + ').loadTs("src/main/ipc/snippetWorker")',
    { ...options, eval: true }
  )
})
const cancel = registerCodeHandlers()

test('WASI Python accepts stdin and exposes no host environment', async () => {
  const result = await run({ language: 'py', code: 'import os, math\nprint(math.sqrt(int(input())), len(os.environ))', stdin: '49' })
  assert.equal(result.stdout, '7.0 0', result.stderr)
})

test('QuickJS runs TypeScript, common stdin patterns and isolated JS', async () => {
  const ts = await run({ language: 'ts', code: 'const x: number = Number(readline()); console.log(x * 2)', stdin: '17' })
  assert.equal(ts.stdout, '34', ts.stderr)
  const js = await run({ language: 'js', code: "console.log(require('fs').readFileSync(0, 'utf8'), typeof process.env, typeof fetch)", stdin: 'example' })
  assert.equal(js.stdout, 'example undefined undefined', js.stderr)
})

test('runner caps output, handles errors, and cancels promptly', async () => {
  const long = await run({ language: 'js', code: "print('x'.repeat(40000))" })
  assert.equal(long.stdout.length, 32768)
  const syntax = await run({ language: 'js', code: 'let = ;' })
  assert.equal(syntax.ok, false)
  assert.match(syntax.stderr, /SyntaxError/)
  const pending = run({ language: 'python', code: 'print(1)' })
  cancel()
  assert.match((await pending).stderr, /cancelled/)
})

test('runner enforces time limit and reports timeout', async () => {
  const result = await run({ language: 'js', code: 'while(true) {}' })
  assert.equal(result.timedOut, true)
  assert.equal(result.ok, false)
})
