/// <reference lib="webworker" />
import { readFileSync } from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'

const { language, code, stdin } = workerData as { language: string; code: string; stdin: string }
const LIMIT = 32768
let stdout = ''
let stderr = ''
function write(text: string, error = false): void {
  if (error) stderr += text.slice(0, LIMIT - stderr.length)
  else stdout += text.slice(0, LIMIT - stdout.length)
}

// The pinned CPython build has one unbounded memory. Constrain it before
// compilation to 2048 pages (128 MiB). Reject a changed layout on upgrade.
function pythonBinary(): Buffer {
  const path = createRequire(__filename).resolve('@antonz/python-wasi/dist/python.wasm')
  const bytes = readFileSync(path)
  let pos = 8
  while (pos < bytes.length) {
    const id = bytes[pos++]
    const sizePos = pos
    let size = 0
    let shift = 0
    do {
      size |= (bytes[pos] & 127) << shift
      shift += 7
    } while (bytes[pos++] & 128)
    if (id === 5) {
      if (!bytes.subarray(sizePos, pos + size).equals(Buffer.from([4, 1, 0, 160, 1]))) break
      return Buffer.concat([
        bytes.subarray(0, sizePos), Buffer.from([6, 1, 1, 160, 1, 128, 16]), bytes.subarray(pos + size)
      ])
    }
    pos += size
  }
  throw new Error('Incompatible Python runtime memory layout.')
}

async function runPython(): Promise<number> {
  const { WASI, OpenFile, File, ConsoleStdout } = await import('@bjorn3/browser_wasi_shim')
  const out = new TextDecoder()
  const err = new TextDecoder()
  // No host directories, environment variables, sockets or process bridge.
  const wasi = new WASI(['python', '-B', '-c', code], [], [
    new OpenFile(new File(Buffer.from(stdin), { readonly: true })),
    new ConsoleStdout((data) => write(out.decode(data, { stream: true }))),
    new ConsoleStdout((data) => write(err.decode(data, { stream: true }), true))
  ], { debug: false })
  const binary = pythonBinary()
  const module = await WebAssembly.compile(new Uint8Array(binary))
  const instance = new WebAssembly.Instance(module, { wasi_snapshot_preview1: wasi.wasiImport })
  return wasi.start(instance as unknown as Parameters<typeof wasi.start>[0])
}

async function runJs(): Promise<number> {
  const { getQuickJS } = await import('quickjs-emscripten')
  const js = await getQuickJS()
  const vm = js.newContext()
  vm.runtime.setMemoryLimit(64 * 1024 * 1024)
  try {
    const print = vm.newFunction('print', (value, error) => {
      write(vm.getString(value), vm.getNumber(error) === 1)
    })
    vm.setProp(vm.global, '__write', print)
    print.dispose()
    // Provide console and typical programming-exercise stdin conventions.
    // All adapters are inside the guest. No host require or process is exposed.
    const setup = `
      ((write, input) => {
        delete globalThis.__write
        const format = x => typeof x === "object" ? JSON.stringify(x) : String(x)
        const log = (...args) => write(args.map(format).join(' ') + '\\n', 0)
        const error = (...args) => write(args.map(format).join(' ') + '\\n', 1)
        globalThis.console = { log, error, warn: error, info: log, debug: log }
        globalThis.print = log
        const lines = input.split(/\\r?\\n/)
        globalThis.readline = globalThis.prompt = () => lines.shift()
        globalThis.require = name => {
          if (name !== 'fs' && name !== 'node:fs') throw Error('Module unavailable in WebAssembly')
          return { readFileSync(fd) {
            if (fd !== 0 && fd !== '/dev/stdin') throw Error('Only stdin is available')
            return input
          } }
        }
        globalThis.process = { stdout: { write: x => write(String(x), 0) }, stderr: { write: x => write(String(x), 1) } }
      })(globalThis.__write, ${JSON.stringify(stdin)})
    `
    vm.unwrapResult(vm.evalCode(setup)).dispose()
    const source = language === 'typescript' ? stripTypeScriptTypes(code, { mode: 'transform' }) : code
    vm.unwrapResult(vm.evalCode(source, 'solution.js')).dispose()
    vm.unwrapResult(vm.runtime.executePendingJobs())
    return 0
  } finally {
    vm.dispose()
  }
}

void (language === 'python' ? runPython() : runJs()).then(
  (exitCode) => parentPort!.postMessage({
    ok: exitCode === 0, exitCode, stdout: stdout.trimEnd(), stderr: stderr.trimEnd()
  }),
  (error) => parentPort!.postMessage({ stdout, stderr: String(error).slice(0, LIMIT), exitCode: 1 })
)
