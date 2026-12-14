import { spawn } from 'child_process'
import { resolve } from 'path'

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'

function runNodeScript(scriptPath, args) {
  return new Promise((res, rej) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      stdio: 'inherit',
      env
    })
    child.on('exit', (code) => {
      if (code === 0) res()
      else rej(new Error(`${scriptPath} exited with code ${code}`))
    })
  })
}

async function main() {
  await runNodeScript(resolve('node_modules/electron-vite/bin/electron-vite.js'), ['build'])
  await runNodeScript(resolve('node_modules/electron-builder/cli.js'), [
    '--win',
    'nsis',
    '--x64'
  ])
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
