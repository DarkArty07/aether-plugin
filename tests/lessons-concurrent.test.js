'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { tempDir } = require('./helpers.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const modulePath = require.resolve('../plugins/aether/lib/lessons.js')

test('two recordLesson calls at the same time keep both lessons and their history (#393)', async (t) => {
  const root = tempDir(t)
  await Promise.all(Array.from({ length: 20 }, (_, i) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', `require(${JSON.stringify(modulePath)}).recordLesson(${JSON.stringify(root)}, {rule: ${JSON.stringify('rule ' + i)}})`], { timeout: 3500 })
    child.on('error', reject)
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`child exited ${code}`)))
  })))
  const rows = lessons.readLessons(root)
  assert.equal(rows.length, 20)
  assert.ok(rows.every((row) => row.hits === 1))
})
