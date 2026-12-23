const ts = require('typescript')
const { readFileSync } = require('node:fs')
const { createRequire } = require('node:module')
const { resolve, dirname, extname } = require('node:path')

// Give each test a fresh module graph. Only explicitly supplied fakes replace
// production imports, so tests can exercise real stores without starting Electron.
function loadTs(relativePathWithoutExtension, mocks = {}) {
  const cache = new Map()
  function compile(base) {
    const file = /\.tsx?$/.test(base) ? base : base + '.ts'
    if (cache.has(file)) return cache.get(file).exports
    const mod = { exports: {} }
    cache.set(file, mod)
    const nativeRequire = createRequire(file)
    const localRequire = (id) => {
      if (Object.hasOwn(mocks, id)) return mocks[id]
      if (id.startsWith('.') && (!extname(id) || /\.tsx?$/.test(id))) {
        return compile(resolve(dirname(file), id))
      }
      return nativeRequire(id)
    }
    const js = ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX
      }
    }).outputText
    new Function('require', 'module', 'exports', '__filename', '__dirname', js)(
      localRequire, mod, mod.exports, file, dirname(file)
    )
    return mod.exports
  }
  return compile(resolve(__dirname, '..', relativePathWithoutExtension))
}

module.exports = { loadTs }
