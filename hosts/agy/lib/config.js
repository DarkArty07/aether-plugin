'use strict'
// Taken from aether-agy 67bc838, lib/config.js.

// External configuration store for aether-agy (in place of a host's own plugin options).
// Precedence: environment variables > $PLUGIN_DATA/config.json > ~/.aether/config.json > config/defaults.json.
// Family: none.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isObject, readJsonOrNull, writeFileAtomic } = require('./common.js')
const { dataDir, sharedDir } = require('./run.js')

const DEFAULTS_FILE = path.join(__dirname, '..', 'config', 'defaults.json')
const ALLOWED_DELEGATE_MODES = ['hybrid', 'native', 'external']
const BOOLEAN_KEYS = new Set(['superdelegation', 'brakepush', 'observedev', 'autoissue'])
const STRING_KEYS = new Set(['harnesses', 'deadlines', 'leadModel', 'delegateMode'])
const NUMBER_KEYS = new Set(['quotabrake'])
const ALL_KEYS = new Set([...BOOLEAN_KEYS, ...STRING_KEYS, ...NUMBER_KEYS])
const USAGE = 'usage: aether-config list | show | get <key> | set <key> <value> [--scope shared|data] | path'

function readDefaults() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DEFAULTS_FILE, 'utf8'))
    return isObject(parsed) ? parsed : {}
  } catch {
    return {
      superdelegation: false,
      harnesses: 'claude,codex,muse',
      deadlines: 'quota=3',
      quotabrake: 90,
      brakepush: false,
      observedev: false,
      autoissue: false,
      leadModel: 'gemini-4-hydrogen-xhigh',
      delegateMode: 'hybrid',
    }
  }
}

function configPaths({ env = process.env } = {}) {
  const shared = path.join(sharedDir(env), 'config.json')
  const data = path.join(dataDir(env), 'config.json')
  return { defaultsFile: DEFAULTS_FILE, sharedFile: shared, dataFile: data }
}

function coerceOption(key, raw) {
  if (!ALL_KEYS.has(key)) throw new Error(`unknown config key: ${key}`)
  if (BOOLEAN_KEYS.has(key)) {
    if (typeof raw === 'boolean') return raw
    const text = String(raw).trim().toLowerCase()
    if (text === 'true' || text === '1' || text === 'on' || text === 'yes') return true
    if (text === 'false' || text === '0' || text === 'off' || text === 'no') return false
    throw new Error(`${key} must be a boolean (true|false), got ${JSON.stringify(raw)}`)
  }
  if (NUMBER_KEYS.has(key)) {
    const num = Number(raw)
    if (!Number.isFinite(num) || num <= 0 || num > 100) {
      throw new Error(`${key} must be a number in (0, 100], got ${JSON.stringify(raw)}`)
    }
    return num
  }
  const text = String(raw).trim()
  if (key === 'delegateMode' && !ALLOWED_DELEGATE_MODES.includes(text)) {
    throw new Error(`delegateMode must be one of ${ALLOWED_DELEGATE_MODES.join('|')}`)
  }
  return text
}

function readLayer(file) {
  const obj = readJsonOrNull(file)
  return isObject(obj) ? obj : {}
}

function envOverrides(env = process.env) {
  const out = {}
  const sd = env.AETHER_SUPERDELEGATION ?? env.CLAUDE_PLUGIN_OPTION_SUPERDELEGATION
  if (sd === 'on' || sd === 'true') out.superdelegation = true
  else if (sd === 'off' || sd === 'false') out.superdelegation = false

  const harnesses = env.AETHER_LANE_HARNESSES ?? env.AETHER_HARNESSES ?? env.CLAUDE_PLUGIN_OPTION_HARNESSES
  if (typeof harnesses === 'string' && harnesses.trim() !== '') out.harnesses = harnesses.trim()

  const deadlines = env.AETHER_DEADLINES ?? env.CLAUDE_PLUGIN_OPTION_DEADLINES
  if (typeof deadlines === 'string' && deadlines.trim() !== '') out.deadlines = deadlines.trim()

  const qb = env.AETHER_QUOTABRAKE ?? env.CLAUDE_PLUGIN_OPTION_QUOTABRAKE
  if (qb !== undefined && String(qb).trim() !== '') {
    const num = Number(String(qb).trim())
    if (Number.isFinite(num) && num > 0 && num <= 100) out.quotabrake = num
  }

  const bp = env.AETHER_BRAKE_PUSH ?? env.CLAUDE_PLUGIN_OPTION_BRAKEPUSH
  if (bp === 'true' || bp === '1') out.brakepush = true
  else if (bp === 'false' || bp === '0') out.brakepush = false

  const obs = env.AETHER_OBSERVE ?? env.CLAUDE_PLUGIN_OPTION_OBSERVEDEV
  if (obs === 'dev' || obs === 'true') out.observedev = true
  else if (obs === 'standard' || obs === 'false') out.observedev = false

  const ai = env.AETHER_AUTOISSUE ?? env.CLAUDE_PLUGIN_OPTION_AUTOISSUE
  if (ai === 'true' || ai === '1') out.autoissue = true
  else if (ai === 'false' || ai === '0') out.autoissue = false

  if (typeof env.AETHER_LEAD_MODEL === 'string' && env.AETHER_LEAD_MODEL.trim() !== '') {
    out.leadModel = env.AETHER_LEAD_MODEL.trim()
  }
  if (typeof env.AETHER_DELEGATE_MODE === 'string' && ALLOWED_DELEGATE_MODES.includes(env.AETHER_DELEGATE_MODE.trim())) {
    out.delegateMode = env.AETHER_DELEGATE_MODE.trim()
  }
  return out
}

function loadConfig({ env = process.env } = {}) {
  const defaults = readDefaults()
  const paths = configPaths({ env })
  const shared = readLayer(paths.sharedFile)
  const data = paths.dataFile !== paths.sharedFile ? readLayer(paths.dataFile) : {}
  const overrides = envOverrides(env)
  const merged = { ...defaults }
  for (const layer of [shared, data, overrides]) {
    for (const [key, val] of Object.entries(layer)) {
      if (!ALL_KEYS.has(key) || val === undefined) continue
      try {
        merged[key] = coerceOption(key, val)
      } catch {
        // Ignore invalid persisted value and preserve prior layer.
      }
    }
  }
  return merged
}

function getOption(key, { env = process.env } = {}) {
  if (!ALL_KEYS.has(key)) throw new Error(`unknown config key: ${key}`)
  return loadConfig({ env })[key]
}

function setOption(key, value, { env = process.env, scope = 'shared' } = {}) {
  const coerced = coerceOption(key, value)
  const paths = configPaths({ env })
  const target = scope === 'data' ? paths.dataFile : paths.sharedFile
  const current = readLayer(target)
  const updated = { ...current, [key]: coerced }
  writeFileAtomic(target, `${JSON.stringify(updated, null, 2)}\n`)
  return { ok: true, key, value: coerced, file: target, scope }
}

function main(argv, { env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  const sub = argv[0]
  if (!sub || !['list', 'show', 'get', 'set', 'path'].includes(sub)) {
    stderr.write(`${USAGE}\n`)
    return 2
  }
  try {
    if (sub === 'path') {
      if (argv.length !== 1) { stderr.write(`${USAGE}\n`); return 2 }
      stdout.write(`${JSON.stringify(configPaths({ env }))}\n`)
      return 0
    }
    if (sub === 'list' || sub === 'show') {
      if (argv.length !== 1) { stderr.write(`${USAGE}\n`); return 2 }
      stdout.write(`${JSON.stringify({ config: loadConfig({ env }), paths: configPaths({ env }) })}\n`)
      return 0
    }
    if (sub === 'get') {
      if (argv.length !== 2) { stderr.write(`${USAGE}\n`); return 2 }
      const key = argv[1]
      stdout.write(`${JSON.stringify({ key, value: getOption(key, { env }) })}\n`)
      return 0
    }
    if (sub === 'set') {
      const rest = argv.slice(1)
      let scope = 'shared'
      const pos = []
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--scope') {
          scope = rest[++i]
          if (scope !== 'shared' && scope !== 'data') throw new Error('--scope must be shared or data')
        } else {
          pos.push(rest[i])
        }
      }
      if (pos.length !== 2) { stderr.write(`${USAGE}\n`); return 2 }
      const res = setOption(pos[0], pos[1], { env, scope })
      stdout.write(`${JSON.stringify(res)}\n`)
      return 0
    }
  } catch (err) {
    stderr.write(`${JSON.stringify({ ok: false, error: err ? err.message : String(err) })}\n`)
    return 1
  }
}

module.exports = {
  ALL_KEYS,
  BOOLEAN_KEYS,
  NUMBER_KEYS,
  STRING_KEYS,
  ALLOWED_DELEGATE_MODES,
  USAGE,
  configPaths,
  coerceOption,
  loadConfig,
  getOption,
  setOption,
  main,
}
