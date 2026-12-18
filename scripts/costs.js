#!/usr/bin/env node
'use strict'

// From a development checkout, read the normal installed plugin's counters. Never import the inline
// test installation automatically. Creating a reference is a separate, explicit, one-time operation.
const path = require('node:path')
const { trendsCommand } = require('../plugins/aether/lib/observe-trends.js')
const { freezeBaseline } = require('../plugins/aether/lib/observe-costs.js')
const { dataDir } = require('../plugins/aether/lib/run.js')

const dir = process.env.AETHER_DATA_DIR || path.join(path.dirname(dataDir()), 'aether-aether-plugin')
const args = process.argv.slice(2)
try {
  const result = args.length === 1 && args[0] === '--freeze' ? freezeBaseline(dir) : trendsCommand(['--trends', ...args], dir)
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
