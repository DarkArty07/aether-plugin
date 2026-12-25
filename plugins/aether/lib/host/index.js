'use strict'

// The host port (spec 074, plan §3): what differs between the CLIs that can host the Lead. The host.json beside the
// plugin's root names the adapter, lib/host/<id>.js; without that file the host is Claude Code. The libs never ask
// which host they are on: they ask the port.
// Family: host.

const fs = require('node:fs')
const path = require('node:path')

const PLUGIN_ROOT = path.join(__dirname, '..', '..')
const ID = /^[a-z][a-z0-9-]*$/

const MEMBERS = Object.freeze([
  'id', 'productName', 'nativePlanApproval', 'dataDir', 'sessionId', 'transcriptHarness', 'protectedPaths',
  'hookInput', 'hookOutput', 'runShell', 'gitOptions', 'normalizeTapPath', 'externalHarnesses',
])

// The port of the plugin at `root`. A host.json that cannot be read, or that names no adapter, throws: a host that
// is not understood must not be taken for Claude.
function loadHost(root = PLUGIN_ROOT) {
  let text
  try {
    text = fs.readFileSync(path.join(root, 'host.json'), 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return require('./claude.js')
    throw err
  }
  const { id } = JSON.parse(text)
  if (typeof id !== 'string' || !ID.test(id)) throw new Error(`host.json: "id" must name an adapter of lib/host/, not ${JSON.stringify(id)}`)
  const port = require(path.join(__dirname, `${id}.js`))
  const missing = MEMBERS.filter((name) => port[name] === undefined)
  if (missing.length) throw new Error(`lib/host/${id}.js lacks: ${missing.join(', ')}`)
  return port
}

let loaded = null
function host() {
  if (loaded === null) loaded = loadHost()
  return loaded
}

module.exports = { host, loadHost, MEMBERS }
