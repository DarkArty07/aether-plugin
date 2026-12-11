'use strict'

// Shared fixture for the Muse reader tests: a fake `muse` executable put first on PATH, so the real
// `muse` is never called. Its modes are the replies the reader must handle, plus two that never answer:
// `hang` stops on SIGTERM, `stubborn` ignores SIGTERM and so needs the reader's SIGKILL.
// This file is a helper, not a test: `npm test` runs only tests/*.test.js.

const fs = require('node:fs')
const path = require('node:path')
const { tempDir } = require('./helpers.js')

function serverScript() {
  return `#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const dir = process.env.FAKE_MUSE_DIR
fs.writeFileSync(path.join(dir, 'pid'), String(process.pid))
fs.writeFileSync(path.join(dir, 'argv.json'), JSON.stringify(process.argv.slice(2)))
const mode = process.env.FAKE_MUSE_MODE
if (mode === 'exit1') process.exit(1)
let buf = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buf += chunk
  let idx
  while ((idx = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, idx)
    buf = buf.slice(idx + 1)
    if (!line.trim()) continue
    let msg
    try { msg = JSON.parse(line) } catch { continue }
    if (msg.method) fs.appendFileSync(path.join(dir, 'log.jsonl'), JSON.stringify({ method: msg.method }) + '\\n')
    if (msg.method === 'initialize') {
      if (mode === 'hang') continue
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'muse' } } }) + '\\n')
    } else if (msg.method === 'model/list') {
      if (mode === 'hang') continue
      if (mode === 'error') {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 2, error: { code: -32600, message: 'bad' } }) + '\\n')
      } else if (mode === 'empty') {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { models: [] } }) + '\\n')
      } else if (mode === 'noarray') {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 2, result: {} }) + '\\n')
      } else if (mode === 'garbage') {
        process.stdout.write('this is not json\\n')
      } else if (mode === 'fallback') {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { models: [{ id: 'second' }, { modelId: 'first' }, { modelId: 'third', id: 'ignored' }] } }) + '\\n')
      } else if (mode === 'five') {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { models: [{ modelId: 'muse-wonder-1.0' }, { modelId: 'muse-wonder-full-1.0' }, { modelId: 'muse-ember-1.0' }, { modelId: 'muse-spark-1.3' }, { modelId: 'muse-spark-1.2' }], profileId: null, providerId: 'meta', source: 'providerCatalog' } }) + '\\n')
      } else {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { models: [{ modelId: 'muse-wonder-1.0' }, { modelId: 'muse-ember-1.0' }], profileId: null, providerId: 'meta', source: 'providerCatalog' } }) + '\\n')
      }
    }
  }
})
`
}

// The hang fakes are shell scripts on purpose: they start in milliseconds even under CPU load, while a
// node runtime may take longer than the 300 ms limit to answer nothing. They never answer and stay alive
// until the reader cuts them. `stubborn` sets `trap '' TERM` first; the trap is inherited by `exec sleep`.
const SHELL_FAKES = {
  hang: '#!/bin/sh\necho $$ > "$FAKE_MUSE_DIR/pid"\nexec sleep 30\n',
  stubborn: "#!/bin/sh\ntrap '' TERM\necho $$ > \"$FAKE_MUSE_DIR/pid\"\nexec sleep 30\n",
}

function fakeMuse(t, mode) {
  const dir = tempDir(t, 'aether-fake-muse-')
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  const file = path.join(bin, 'muse')
  fs.writeFileSync(file, SHELL_FAKES[mode] ?? serverScript(), { mode: 0o755 })
  fs.chmodSync(file, 0o755)
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, FAKE_MUSE_DIR: dir, FAKE_MUSE_MODE: mode }
  return {
    env,
    dir,
    file,
    methods() {
      const log = path.join(dir, 'log.jsonl')
      if (!fs.existsSync(log)) return []
      return fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l).method)
    },
    argv() {
      const argvFile = path.join(dir, 'argv.json')
      if (!fs.existsSync(argvFile)) return null
      return JSON.parse(fs.readFileSync(argvFile, 'utf8'))
    },
    pid() {
      const pidFile = path.join(dir, 'pid')
      if (!fs.existsSync(pidFile)) return null
      return Number(fs.readFileSync(pidFile, 'utf8').trim())
    },
  }
}

module.exports = { fakeMuse }
