'use strict'

// Daily check of the models each active harness offers, and the notice of the models still pending (spec 043, spec 048 B).
// A model is pending while the last reading lists it as new or retired, the table does not know it yet and the owner has not
// dismissed it: the notice then repeats at every Lead session start until the table gains the model or `aether-observe
// models-dismiss` drops it. The readings are kept in model-watch/result.json, the dismissals in model-watch/dismissed.json.
// Family: model.

const childProcess = require('node:child_process')
const path = require('node:path')
const { readJsonOrNull, writeAtomic } = require('./common.js')
const { compare, baseOf, listModels: defaultListModels } = require('./model-listing.js')

const DEFAULT_CONFIG_PATH = path.join(__dirname, '..', 'config', 'model-watch.json')
const DEFAULT_TABLE_PATH = path.join(__dirname, '..', 'config', 'models', 'harness-models.json')
const BIN = path.join(__dirname, '..', 'bin', 'aether-observe')
const MAX_NOTICE_CHARS = 400
// The efforts of one model in the order a person reads them; an unknown effort goes last.
const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

function watchDir(dataDir) {
  return path.join(dataDir, 'model-watch')
}

function resultFile(dataDir) {
  return path.join(watchDir(dataDir), 'result.json')
}

function stampFile(dataDir) {
  return path.join(watchDir(dataDir), 'stamp.json')
}

function dismissedFile(dataDir) {
  return path.join(watchDir(dataDir), 'dismissed.json')
}

function readConfig() {
  return readJsonOrNull(DEFAULT_CONFIG_PATH) || { perHarnessSeconds: 10, totalSeconds: 30, captureVia: {} }
}

function readTable() {
  return readJsonOrNull(DEFAULT_TABLE_PATH) || { harnesses: {} }
}

// The notice's language follows the welcome line (session-start.js): Spanish when the first non-empty of LC_ALL, LC_MESSAGES
// and LANG starts with es.
function spanishLocale(env = process.env) {
  const locale = ['LC_ALL', 'LC_MESSAGES', 'LANG'].map((name) => env[name]).find((value) => typeof value === 'string' && value !== '') || ''
  return /^es/i.test(locale)
}

function sameCalendarDay(a, b) {
  const da = new Date(a)
  const db = new Date(b)
  return da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
}

function readStampAt(dataDir) {
  const data = readJsonOrNull(stampFile(dataDir))
  return data && Number.isFinite(data.at) ? data.at : null
}

function isStampedToday(dataDir, now) {
  const at = readStampAt(dataDir)
  return at !== null && sameCalendarDay(at, now)
}

function readResult(dataDir) {
  if (!dataDir) return null
  const data = readJsonOrNull(resultFile(dataDir))
  return data && typeof data === 'object' && data.harnesses && typeof data.harnesses === 'object' ? data : null
}

// The dismissed models: [{ harness, model, time, reason }]. A missing or broken file dismisses nothing.
function readDismissed(dataDir) {
  if (!dataDir) return []
  const data = readJsonOrNull(dismissedFile(dataDir))
  if (!Array.isArray(data)) return []
  return data.filter((e) => e && typeof e === 'object' && typeof e.harness === 'string' && typeof e.model === 'string')
}

// Adds a dismissal (atomic write). A model dismissed again keeps only its newest entry. The model is an id with its effort or
// the base model, which covers every effort of it.
function dismissModel(dataDir, { harness, model, reason = '', now = Date.now() } = {}) {
  const kept = readDismissed(dataDir).filter((e) => !(e.harness === harness && e.model === model))
  const entry = { harness, model, time: new Date(now).toISOString(), reason: typeof reason === 'string' ? reason : '' }
  kept.push(entry)
  writeAtomic(dismissedFile(dataDir), `${JSON.stringify(kept, null, 2)}\n`)
  return entry
}

function isDismissed(dismissed, harness, id) {
  const base = baseOf(id)
  return dismissed.some((e) => e.harness === harness && (e.model === id || e.model === base))
}

function watchableHarnesses(harnesses, config) {
  const captureVia = (config && config.captureVia) || {}
  const allowed = new Set(Object.keys(captureVia))
  const list = Array.isArray(harnesses) ? harnesses : []
  const seen = new Set()
  const out = []
  for (const name of list) {
    if (typeof name === 'string' && allowed.has(name) && !seen.has(name)) {
      seen.add(name)
      out.push(name)
    }
  }
  return out
}

async function runWatch({
  dataDir,
  mainRoot,
  harnesses,
  now = Date.now(),
  force = false,
  listModels = defaultListModels,
  table = readTable(),
  config,
  env = process.env,
} = {}) {
  const cfg = config || readConfig()
  if (!force && isStampedToday(dataDir, now)) {
    return readResult(dataDir) || { at: readStampAt(dataDir) || now, harnesses: {} }
  }

  // Muse is read over `muse serve` and may hang: it never consumes
  // totalSeconds before another harness, so it moves to the end (stable
  // for the others).
  const readable = watchableHarnesses(harnesses, cfg)
  const targets = [...readable.filter((name) => name !== 'muse'), ...readable.filter((name) => name === 'muse')]
  const perHarnessMs = (typeof cfg.perHarnessSeconds === 'number' ? cfg.perHarnessSeconds : 10) * 1000
  const totalMs = (typeof cfg.totalSeconds === 'number' ? cfg.totalSeconds : 30) * 1000
  const startMs = Date.now()
  const harnessesOut = {}

  for (const name of targets) {
    const elapsed = Date.now() - startMs
    if (elapsed >= totalMs) {
      harnessesOut[name] = {
        status: 'skipped',
        skipped: 'total-timeout',
        readAt: now,
        new: [],
        retired: [],
      }
      continue
    }

    const timeoutMs = Math.min(perHarnessMs, Math.max(1, totalMs - elapsed))
    let res
    try {
      res = await listModels(name, { env, timeoutMs, mainRoot })
    } catch (err) {
      res = { status: 'failed', reason: err && err.message ? err.message : String(err) }
    }

    if (res && res.status === 'ok') {
      const listed = Array.isArray(res.ids) ? res.ids.filter((id) => typeof id === 'string') : []
      const diff = compare(name, listed, table)
      const entry = {
        status: 'ok',
        readAt: now,
        new: diff.new,
        retired: diff.retired,
        // The whole listing is kept, so a later notice checks the same listing against the table without listing again.
        listed,
      }
      if (typeof res.version === 'string' && res.version.trim()) entry.version = res.version.trim()
      harnessesOut[name] = entry
    } else {
      const status = (res && res.status) || 'failed'
      const entry = { status, readAt: now, new: [], retired: [] }
      if (res && res.reason) entry.reason = res.reason
      harnessesOut[name] = entry
    }
  }

  const result = { at: now, harnesses: harnessesOut }
  try {
    writeAtomic(resultFile(dataDir), `${JSON.stringify(result, null, 2)}\n`)
    writeAtomic(stampFile(dataDir), `${JSON.stringify({ at: now })}\n`)
  } catch {
    // Best-effort persistence; never throw from watch.
  }
  return result
}

function launch({
  dataDir,
  mainRoot,
  env = process.env,
  isLead = false,
  harnesses = [],
  spawn = childProcess.spawn,
  config,
  now = Date.now(),
} = {}) {
  try {
    if (!isLead) return false
    const cfg = config || readConfig()
    const targets = watchableHarnesses(harnesses, cfg)
    if (targets.length === 0) return false
    if (dataDir && isStampedToday(dataDir, now)) return false

    const childEnv = { ...env, AETHER_LANE_HARNESSES: targets.join(',') }
    if (typeof dataDir === 'string' && dataDir) childEnv.AETHER_DATA_DIR = dataDir
    const opts = { detached: true, stdio: 'ignore', env: childEnv }
    if (typeof mainRoot === 'string' && mainRoot) opts.cwd = mainRoot

    const child = spawn(process.execPath, [BIN, 'models-read'], opts)
    if (child && typeof child.on === 'function') child.on('error', () => {})
    if (child && typeof child.unref === 'function') child.unref()
    return true
  } catch {
    return false
  }
}

// The new and the retired ids of one harness, checked again against the table now: a new id is pending while the table does
// not know it, a retired id while the table still lists it. A reading with its listing is checked with compare; one without
// it (an older file) keeps its own ids and only drops those the table has settled since.
function recheck(harnessName, entry, table) {
  if (Array.isArray(entry.listed)) {
    const diff = compare(harnessName, entry.listed, table)
    return { newIds: diff.new, retiredIds: diff.retired }
  }
  const news = Array.isArray(entry.new) ? entry.new : []
  const retired = Array.isArray(entry.retired) ? entry.retired : []
  const stillNew = new Set(compare(harnessName, news, table).new)
  const stillRetired = new Set(compare(harnessName, [], table).retired)
  return {
    newIds: news.filter((id) => stillNew.has(id)),
    retiredIds: retired.filter((id) => stillRetired.has(id)),
  }
}

// The pending models of a reading: [{ harness, kind: 'new' | 'retired', id }], in the reading's order, without the dismissed ones.
function pendingModels(result, { table = readTable(), dismissed = [] } = {}) {
  const out = []
  if (!result || typeof result !== 'object' || !result.harnesses || typeof result.harnesses !== 'object') return out
  for (const [name, entry] of Object.entries(result.harnesses)) {
    if (!entry || typeof entry !== 'object') continue
    const { newIds, retiredIds } = recheck(name, entry, table)
    for (const id of newIds) if (!isDismissed(dismissed, name, id)) out.push({ harness: name, kind: 'new', id })
    for (const id of retiredIds) if (!isDismissed(dismissed, name, id)) out.push({ harness: name, kind: 'retired', id })
  }
  return out
}

// The pending models grouped by base model, in order of first appearance: one group per (kind, harness, base).
function groupsOf(pending) {
  const groups = []
  const index = new Map()
  for (const p of pending) {
    const base = baseOf(p.id)
    const key = `${p.kind}\u0000${p.harness}\u0000${base}`
    let group = index.get(key)
    if (!group) {
      group = { kind: p.kind, harness: p.harness, base, ids: [] }
      index.set(key, group)
      groups.push(group)
    }
    group.ids.push(p.id)
  }
  for (const group of groups) {
    const efforts = group.ids
      .filter((id) => id !== group.base)
      .map((id) => id.slice(group.base.length + 1))
    const rank = (effort) => (EFFORT_ORDER.indexOf(effort) === -1 ? EFFORT_ORDER.length : EFFORT_ORDER.indexOf(effort))
    group.efforts = [...efforts].sort((a, b) => rank(a) - rank(b))
    group.label = group.efforts.length > 0 ? `${group.base} (${group.efforts.join(', ')})` : group.base
  }
  return groups
}

// One line for the groups: the first k of them, grouped by kind and harness, and the dismiss command of the first one. The
// longest k that keeps the line within MAX_NOTICE_CHARS wins; the rest is counted as "and N more".
function composeLine(groups, spanish) {
  const first = groups[0]
  const tail = spanish
    ? `Descartar: aether-observe models-dismiss ${first.harness} ${first.base}.`
    : `Dismiss: aether-observe models-dismiss ${first.harness} ${first.base}.`
  const render = (shown) => {
    const chunks = new Map()
    for (const group of groups.slice(0, shown)) {
      const key = `${group.kind}\u0000${group.harness}`
      if (!chunks.has(key)) chunks.set(key, { kind: group.kind, harness: group.harness, labels: [] })
      chunks.get(key).labels.push(group.label)
    }
    const parts = [...chunks.values()].map((c) => {
      if (spanish) {
        const word = c.kind === 'new' ? 'modelos nuevos' : 'modelos retirados'
        return `${word} en ${c.harness}: ${c.labels.join(', ')}`
      }
      const word = c.kind === 'new' ? 'new models' : 'retired models'
      return `${word} in ${c.harness}: ${c.labels.join(', ')}`
    })
    const dropped = groups.length - shown
    let body = parts.join('; ')
    if (dropped > 0) body += spanish ? ` y ${dropped} más` : ` and ${dropped} more`
    return `Aether: ${body}. ${tail}`
  }
  for (let shown = groups.length; shown >= 1; shown -= 1) {
    const line = render(shown)
    if (line.length <= MAX_NOTICE_CHARS) return line
  }
  return render(1).slice(0, MAX_NOTICE_CHARS)
}

// The notice line for a reading: the pending models of it, or null when none is pending. The table and the dismissals default to
// the shipped table and no dismissal; the session start passes the data dir's dismissals (noticeFor).
function noticeLine(result, { table = readTable(), dismissed = [], env = process.env } = {}) {
  const groups = groupsOf(pendingModels(result, { table, dismissed }))
  if (groups.length === 0) return null
  return composeLine(groups, spanishLocale(env))
}

// The notice line of the last reading in a data dir, with its dismissals (what session-start shows).
function noticeFor(dataDir, env = process.env) {
  return noticeLine(readResult(dataDir), { dismissed: readDismissed(dataDir), env })
}

module.exports = {
  runWatch,
  launch,
  readResult,
  readDismissed,
  dismissModel,
  pendingModels,
  noticeLine,
  noticeFor,
  readTable,
  spanishLocale,
}
