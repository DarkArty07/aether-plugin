#!/usr/bin/env node
'use strict'
// Taken from aether-agy 67bc838, scripts/hook-runner.js.

// Hook entrypoint executed by scripts/hooks/<role>.json via `node ../hook-runner.js --role <role>`.
// Always exits 0; PreToolUse fails closed ({"decision":"deny"}) on internal errors.

const fs = require('node:fs')
const path = require('node:path')

const PLUGIN_ROOT = path.resolve(__dirname, '..')

function parseRole(argv) {
  const idx = argv.indexOf('--role')
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1]
  return 'lead'
}

function main() {
  const role = parseRole(process.argv.slice(2))
  let input = null
  try {
    const raw = fs.readFileSync(0, 'utf8')
    if (raw.trim() !== '') input = JSON.parse(raw)
  } catch (err) {
    process.stdout.write('{}\n')
    return
  }
  const event = input && (input.hookEventName || input.hook_event_name)
  try {
    const agyHooks = require(path.join(PLUGIN_ROOT, 'lib', 'agy-hooks.js'))
    const output = agyHooks.handle(input, { role, env: process.env, pluginRoot: PLUGIN_ROOT })
    process.stdout.write(`${JSON.stringify(output || {})}\n`)
  } catch (err) {
    if (event === 'PreToolUse') {
      process.stdout.write(
        `${JSON.stringify({ decision: 'deny', reason: `aether-guard runner error (fail-closed): ${err && err.message ? err.message : String(err)}` })}\n`,
      )
    } else {
      process.stdout.write('{}\n')
    }
  }
}

main()
