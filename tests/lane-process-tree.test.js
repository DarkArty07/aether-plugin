'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { descendantsOf } = require('../plugins/aether/lib/lane-process.js')

// A node parent that starts a grandchild in a session of its own (detached), prints both pids on one line, then waits.
function spawnTree(t) {
  const script = `
    const { spawn } = require('node:child_process');
    const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { detached: true, stdio: 'ignore' });
    grandchild.unref();
    console.log(JSON.stringify({ parent: process.pid, grandchild: grandchild.pid }));
    setInterval(() => {}, 60000);
  `
  const parent = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] })
  const pids = new Promise((resolve, reject) => {
    let out = ''
    parent.stdout.on('data', (chunk) => {
      out += chunk
      if (!out.includes('\n')) return
      resolve(JSON.parse(out.slice(0, out.indexOf('\n'))))
    })
    parent.once('error', reject)
  })
  t.after(async () => {
    try { process.kill(parent.pid, 'SIGKILL') } catch {}
    const { grandchild } = await pids.catch(() => ({}))
    if (grandchild) {
      try { process.kill(grandchild, 'SIGKILL') } catch {}
    }
  })
  return pids
}

test('descendantsOf finds a grandchild that left its parent process group, and nothing for a pid that does not exist', async (t) => {
  const { parent, grandchild } = await spawnTree(t)
  assert.ok(descendantsOf(parent).includes(grandchild))
  assert.deepEqual(descendantsOf(999999), [])
})
