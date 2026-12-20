'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { tempDir } = require('./helpers.js')
const { appendPending, pendingFile } = require('../plugins/aether/lib/pending.js')
const modulePath = require.resolve('../plugins/aether/lib/pending.js')

function child(root, code, onOutput) {
  const p = spawn(process.execPath, ['-e', code, modulePath, root], {
    stdio: onOutput ? ['pipe', 'pipe', 'inherit'] : ['ignore', 'ignore', 'inherit']
  })
  if (onOutput) p.stdout.once('data', () => onOutput(p))
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      p.kill()
      reject(new Error('child timed out'))
    }, 5000)
    p.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    p.once('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`child exited ${code}`))
    })
  })
  return done
}
function lines(root) {
  return fs.readFileSync(pendingFile(root), 'utf8').trim().split('\n').map(JSON.parse)
}

test('removePending keeps an entry of another class appended at the same time (#374)', async (t) => {
  const root = tempDir(t)
  for (let n = 0; n < 300; n++) { appendPending(root, { kind: 'skill', n }); appendPending(root, { kind: 'push', n }) }
  // Release the remover after actual lock contention, or after all writes if unlocked.
  let appender
  await child(root, `
    const assert = require('node:assert/strict')
    const fs = require('node:fs')
    const p = require(process.argv[1])
    let first = true
    assert.equal(p.removePending(process.argv[2], entry => {
      if (first) {
        first = false
        fs.writeSync(1, 'snapshot read')
        assert.equal(fs.readSync(0, Buffer.alloc(1)), 1)
      }
      return entry.kind === 'skill'
    }), 300)
  `, (remover) => {
    remover.stdin.on('error', () => {}) // The child may have timed out.
    appender = child(root, `
      const assert = require('node:assert/strict')
      const fs = require('node:fs')
      const p = require(process.argv[1])
      const root = process.argv[2]
      const open = fs.openSync
      let signaled = false
      function releaseRemover() {
        if (signaled) return
        signaled = true
        fs.writeSync(1, 'append reached pending list')
      }
      fs.openSync = function (file, flags, ...args) {
        try {
          return open.call(this, file, flags, ...args)
        } catch (error) {
          if (file === p.pendingFile(root) + '.lock' && flags === 'wx' && error.code === 'EEXIST') {
            releaseRemover()
          }
          throw error
        }
      }
      for (let n = 300; n < 400; n++) assert.equal(p.appendPending(root, { kind: 'push', n }), true)
      releaseRemover()
    `, () => remover.stdin.end('1'))
    // Attach a handler while the remover is still running.
    appender.catch(() => {})
  })
  assert.ok(appender, 'remover did not signal that it read the snapshot')
  await appender
  const entries = lines(root)
  assert.equal(entries.length, 400)
  assert.deepEqual(entries.map(e => e.n).sort((a, b) => a - b), Array.from({ length: 400 }, (_, n) => n))
  assert.ok(entries.every(e => e.kind === 'push'))
})
test('two children appending 200 lines each leave 400 whole lines', async (t) => {
  const root = tempDir(t)
  await Promise.all([0, 1].map(id => child(root, `const p = require(process.argv[1]); for (let n = 0; n < 200; n++) if (!p.appendPending(process.argv[2], {id:${id}, n})) process.exit(1)`)))
  const entries = lines(root)
  assert.equal(new Set(entries.map(e => `${e.id}:${e.n}`)).size, 400)
  assert.equal(entries.length, 400)
})
test('with the list free, appendPending does not wait (under 200 ms)', (t) => {
  const root = tempDir(t); const start = performance.now()
  assert.equal(appendPending(root, { kind: 'push' }), true)
  assert.ok(performance.now() - start < 200)
})
test('a lock held by a dead process does not block appendPending (the lock goes stale or the call runs without it)', (t) => {
  const root = tempDir(t); fs.mkdirSync(path.dirname(pendingFile(root)), { recursive: true })
  fs.writeFileSync(pendingFile(root) + '.lock', '')
  const old = new Date(Date.now() - 11000); fs.utimesSync(pendingFile(root) + '.lock', old, old)
  assert.equal(appendPending(root, { kind: 'push' }), true)
  assert.equal(lines(root).length, 1)
})
