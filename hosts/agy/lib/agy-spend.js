'use strict'
// Taken from aether-agy 67bc838, lib/agy-spend.js.

// Reconstructs list-price spend from Antigravity CLI transcripts (`transcript*.jsonl`)
// for a top-level conversation and all child subagents / run_workflow agents.
// agy keeps no usage meter: `ingest` writes those requests as one, which `aether-report --spend` reads.
// Family: spend.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isObject, writeFileAtomic } = require('./common.js')
const { loadPrices, priceEntry } = require('./prices.js')
const delegateLog = require('./delegate-log.js')

const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function resolveAgyDir(agyDir, env = process.env) {
  return agyDir || env.ANTIGRAVITY_APP_DATA_DIR || env.AGY_APP_DATA_DIR || path.join(env.HOME || os.homedir(), '.gemini', 'antigravity-cli')
}

function transcriptFileFor(baseAgyDir, sessionId) {
  if (!sessionId || typeof sessionId !== 'string' || sessionId.includes('/') || sessionId.includes('\\') || sessionId.includes('..')) {
    return null
  }
  const logsDir = path.join(baseAgyDir, 'brain', sessionId, '.system_generated', 'logs')
  for (const name of ['transcript_full.jsonl', 'transcript.jsonl']) {
    const candidate = path.join(logsDir, name)
    try {
      if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate
    } catch {
      continue
    }
  }
  return null
}

function parseModelAndEffort(rawModel) {
  const model = typeof rawModel === 'string' && rawModel.trim() !== '' ? rawModel.trim() : 'unknown'
  const idx = model.lastIndexOf('-')
  if (idx > 0) {
    const tail = model.slice(idx + 1)
    if (EFFORTS.has(tail)) {
      return { baseModel: model.slice(0, idx), effort: tail }
    }
  }
  return { baseModel: model, effort: null }
}

function discoverChildren(records, parentId) {
  const children = new Map()
  const add = (id, role) => {
    if (!id || id === parentId || !UUID_RE.test(id)) return
    if (!children.has(id)) children.set(id, role || 'agent')
  }
  for (const rec of records) {
    if (!isObject(rec) || typeof rec.content !== 'string') continue
    const text = rec.content
    for (const m of text.matchAll(/"conversationId"\s*:\s*"([0-9a-f-]{36})"/gi)) {
      add(m[1], 'subagent')
    }
    for (const m of text.matchAll(/brain\/([0-9a-f-]{36})\/\.system_generated\/logs/gi)) {
      add(m[1], 'subagent')
    }
    for (const m of text.matchAll(/\[agent:([A-Za-z0-9_-]+)\][^(\n]*\(([0-9a-f-]{36})\)/gi)) {
      add(m[2], m[1])
    }
  }
  return [...children.entries()].map(([id, role]) => ({ id, role }))
}

function parseRecords(file) {
  const raw = fs.readFileSync(file, 'utf8')
  const records = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const parsed = JSON.parse(line)
      if (isObject(parsed)) records.push(parsed)
    } catch {
      // Skip malformed line without dropping valid turns.
    }
  }
  return records
}

function toCount(val) {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : 0
}

function readAgyTranscriptEvents(sessionId, { agyDir = null, dataDir = null, env = process.env, prices = loadPrices(), maxDepth = 4 } = {}) {
  const baseAgyDir = resolveAgyDir(agyDir, env)
  const visited = new Set()
  const events = []
  const children = []
  let exists = false
  let complete = true

  function walk(id, role, depth, { optional = false } = {}) {
    if (visited.has(id) || depth > maxDepth) return false
    const file = transcriptFileFor(baseAgyDir, id)
    if (!file) {
      if (depth > 0 && !optional) complete = false
      return false
    }
    visited.add(id)
    exists = true
    let records
    try {
      records = parseRecords(file)
    } catch {
      complete = false
      return false
    }
    const isChild = depth > 0
    for (const rec of records) {
      if (rec.source !== 'MODEL' || rec.type !== 'PLANNER_RESPONSE') continue
      const input = toCount(rec.input_tokens)
      const output = toCount(rec.output_tokens)
      const cacheRead = toCount(rec.cache_read_tokens)
      const thinking = toCount(rec.thinking_tokens)
      const { baseModel, effort } = parseModelAndEffort(rec.model)
      const tokens = { input, output: output + thinking, cacheRead, cacheWrite: 0 }
      const timeMs = typeof rec.created_at === 'string' ? Date.parse(rec.created_at) : NaN
      events.push({
        source: 'meter',
        time: Number.isFinite(timeMs) ? timeMs : null,
        model: baseModel,
        effort,
        tokens,
        agent: isChild ? id : null,
        usd: priceEntry({ model: baseModel, ...tokens, agent: isChild ? id : null }, prices),
        lead: !isChild,
        role: isChild ? role || 'subagent' : 'main',
      })
    }
    for (const child of discoverChildren(records, id)) {
      if (!visited.has(child.id)) {
        children.push(child)
        walk(child.id, child.role, depth + 1)
      }
    }
    return true
  }

  walk(sessionId, 'main', 0)

  if (dataDir) {
    for (const entry of delegateLog.readAllEntries(dataDir, { session: sessionId })) {
      if (!isObject(entry)) continue
      const cid = typeof entry.conversationId === 'string' && UUID_RE.test(entry.conversationId) ? entry.conversationId : null
      const role = typeof entry.task === 'string' && entry.task ? entry.task : 'delegate'
      if (cid) {
        if (visited.has(cid)) continue
        children.push({ id: cid, role })
        if (walk(cid, role, 1, { optional: isObject(entry.usage) })) continue
      }
      if (entry.kind === 'meter' && isObject(entry.usage)) {
        const u = entry.usage
        const input = toCount(u.input_tokens)
        const output = toCount(u.output_tokens) + toCount(u.thinking_tokens)
        const cacheRead = toCount(u.cache_read_tokens)
        if (input + output + cacheRead === 0) continue
        const parsed = parseModelAndEffort(entry.model)
        const model = parsed.baseModel
        const effort = entry.effort || parsed.effort
        exists = true
        events.push({
          source: 'meter',
          time: typeof entry.time === 'number' && Number.isFinite(entry.time) ? entry.time : null,
          model,
          effort,
          tokens: { input, output, cacheRead, cacheWrite: 0 },
          agent: cid || role,
          usd: priceEntry({ model, input, output, cacheRead, cacheWrite: 0, agent: cid || role }, prices),
          lead: false,
          role,
        })
      }
    }
  }
  return { exists, events, complete, children }
}

// The folder of agy that holds `transcript`, when it is the session's own transcript where agy writes it.
function agyDirOf(transcript, session) {
  if (typeof transcript !== 'string') return null
  const logs = path.dirname(transcript)
  const root = path.resolve(logs, '..', '..', '..', '..')
  return logs === path.join(root, 'brain', session, '.system_generated', 'logs') ? root : null
}

// Writes the session's requests as the usage part `aether-report --spend` reads. The whole part is rewritten each
// time, so reading twice counts once. `transcript` is the path a hook of agy names.
function ingest({ dataDir, session, transcript = null, env = process.env }) {
  const agyDir = resolveAgyDir(agyDirOf(transcript, session), env)
  const read = readAgyTranscriptEvents(session, { agyDir, dataDir, env })
  const dir = path.join(dataDir, 'usage', session)
  const file = path.join(dir, '1.json')
  // A transcript agy no longer keeps must not erase the Lead's requests already metered.
  if (!read.exists || (!transcriptFileFor(agyDir, session) && fs.existsSync(file))) return { complete: read.complete, entries: 0 }
  const agents = {}
  const entries = read.events.map(({ time, model, effort, tokens, agent, role }) => {
    if (agent) agents[agent] = { type: role }
    return { t: time || 0, model, effort, activity: 0, ...(agent ? { agent } : {}), ...tokens }
  })
  fs.mkdirSync(dir, { recursive: true })
  writeFileAtomic(file, JSON.stringify({ session, part: 1, agents, entries }))
  return { complete: read.complete, entries: entries.length }
}

function latestAgySession({ agyDir = null, env = process.env } = {}) {
  const baseAgyDir = resolveAgyDir(agyDir, env)
  const brain = path.join(baseAgyDir, 'brain')
  let entries
  try {
    entries = fs.readdirSync(brain, { withFileTypes: true })
  } catch {
    return null
  }
  let best = null
  for (const entry of entries) {
    if (!entry.isDirectory() || !UUID_RE.test(entry.name)) continue
    const file = transcriptFileFor(baseAgyDir, entry.name)
    if (!file) continue
    try {
      const mtime = fs.statSync(file).mtimeMs
      if (!best || mtime > best.mtime || (mtime === best.mtime && entry.name > best.id)) {
        best = { id: entry.name, mtime }
      }
    } catch {
      continue
    }
  }
  return best ? best.id : null
}

module.exports = {
  resolveAgyDir,
  transcriptFileFor,
  parseModelAndEffort,
  discoverChildren,
  readAgyTranscriptEvents,
  ingest,
  latestAgySession,
}
