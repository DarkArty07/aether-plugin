'use strict'

// A timed out child or a detached test double may outlive its fixture. Keep every npm test
// invocation in its own directory, including files left by failed test workers (#362).
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

function run(files, args = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeth-suite-'))
  const env = { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir }
  let child
  const onInterrupt = () => child.kill('SIGINT')
  const onTerminate = () => child.kill('SIGTERM')
  const clean = () => {
    process.off('SIGINT', onInterrupt)
    process.off('SIGTERM', onTerminate)
    fs.rmSync(dir, { force: true, recursive: true, maxRetries: 3 })
  }
  try {
    child = spawn(process.execPath, ['--test', ...args, ...files], { stdio: 'inherit', env })
    process.once('SIGINT', onInterrupt)
    process.once('SIGTERM', onTerminate)
    child.once('error', error => {
      console.error(error.message)
      process.exitCode = 1
    })
    child.once('close', (code, signal) => {
      clean()
      process.exitCode = code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1)
    })
  } catch (error) {
    clean()
    throw error
  }
}

if (require.main === module) run(['tests/*.test.js'], process.argv.slice(2))
module.exports = { run }
