#!/usr/bin/env node
'use strict'

// Every hook event of Codex CLI (hooks/hooks.json). A tool call that cannot be judged is denied; any other failure
// stays silent.
const fs = require('node:fs')
const path = require('node:path')

let input = null
try {
  input = JSON.parse(fs.readFileSync(0, 'utf8'))
  const root = path.resolve(__dirname, '..')
  process.stdout.write(`${JSON.stringify(require(path.join(root, 'lib', 'codex-hooks.js')).handle(input, { pluginRoot: root }))}\n`)
} catch {
  const out = input && input.hook_event_name !== 'PreToolUse' ? {} : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Aether could not check this call' } }
  process.stdout.write(`${JSON.stringify(out)}\n`)
}
