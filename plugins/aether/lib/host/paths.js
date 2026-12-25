'use strict'

// Path helpers that lib/run.js and the host adapters share. They import no lib: the port must not close a cycle
// with lib/git.js, which asks it for its options.
// Family: host.

const fs = require('node:fs')

function toId(s) {
  return String(s).replace(/[^A-Za-z0-9_-]/g, '-')
}

function safeRealpath(p) {
  try {
    return fs.realpathSync(p)
  } catch {
    return p
  }
}

module.exports = { safeRealpath, toId }
