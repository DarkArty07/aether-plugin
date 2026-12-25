'use strict'

// Path helpers that lib/run.js and the host adapters share. They import no lib: the port must not close a cycle
// with lib/git.js, which asks it for its options.
// Family: host.

const fs = require('node:fs')
const path = require('node:path')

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

// The plugin's manifest: Claude Code's, else the plugin.json an artifact of another host carries at its root.
function manifestFile(root) {
  const claude = path.join(root, '.claude-plugin', 'plugin.json')
  if (fs.existsSync(claude)) return claude
  const other = path.join(root, 'plugin.json')
  return fs.existsSync(other) ? other : claude
}

module.exports = { manifestFile, safeRealpath, toId }
