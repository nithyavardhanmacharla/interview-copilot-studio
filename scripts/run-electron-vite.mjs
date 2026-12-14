import { spawn } from 'child_process'
import { resolve } from 'path'

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const cliPath = resolve('node_modules/electron-vite/bin/electron-vite.js')
const args = process.argv.slice(2)

const child = spawn(process.execPath, [cliPath, ...args], {
  stdio: 'inherit',
  env
})

child.on('exit', (code) => {
  process.exit(code ?? 0)
})
