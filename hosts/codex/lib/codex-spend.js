'use strict'

// The list-price usage of a Codex thread: its rollout's token counts, written as a usage part that
// `aether-report --spend` reads. The whole part is rewritten each time, so reading twice counts once.
// Family: host.

const fs = require('node:fs')
const path = require('node:path')
const { isObject, writeFileAtomic } = require('./common.js')
const delegateLog = require('./delegate-log.js')
const voice = require('./voice.js')

const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : 0)

// input_tokens of Codex includes the cached ones; here they are apart.
function tokensOf(usage) {
  const cacheRead = count(usage.cached_input_tokens)
  return { input: Math.max(0, count(usage.input_tokens) - cacheRead), output: count(usage.output_tokens), cacheRead, cacheWrite: 0 }
}

function entriesOf(file) {
  const entries = []
  let model = 'unknown'
  let effort = null
  let total = null
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    let record
    try {
      record = JSON.parse(line)
    } catch {
      continue
    }
    const payload = isObject(record) && isObject(record.payload) ? record.payload : null
    if (!payload) continue
    if (record.type === 'turn_context') {
      model = payload.model || model
      effort = payload.effort || effort
      continue
    }
    const info = record.type === 'event_msg' && payload.type === 'token_count' ? payload.info : null
    if (!isObject(info) || !isObject(info.last_token_usage)) continue
    // Codex repeats the last count with a rate limit update: an unchanged total is not a new request.
    const seen = JSON.stringify(info.total_token_usage || null)
    if (info.total_token_usage && seen === total) continue
    total = seen
    entries.push({ t: Date.parse(record.timestamp) || 0, model, effort, activity: 0, ...tokensOf(info.last_token_usage) })
  }
  return entries
}

function ingest({ dataDir, session, transcript = null, env = process.env }) {
  const file = transcript && fs.existsSync(transcript) ? transcript : voice.findTranscript(session, { harness: 'codex', env })
  if (!file) return { exists: false, entries: 0 }
  const entries = entriesOf(file)
  // What the delegates of this thread spent: their own runs are not in its rollout.
  const agents = {}
  for (const entry of delegateLog.readAllEntries(dataDir, { session })) {
    if (!isObject(entry) || entry.kind !== 'meter' || !isObject(entry.usage)) continue
    const tokens = tokensOf({ input_tokens: entry.usage.input, output_tokens: entry.usage.output, cached_input_tokens: entry.usage.cacheRead })
    const agent = `${entry.task}@${entry.attempt}`
    agents[agent] = { role: 'delegate' }
    entries.push({ t: count(entry.time), model: entry.model, effort: entry.effort, activity: 0, agent, ...tokens })
  }
  const dir = path.join(dataDir, 'usage', session)
  fs.mkdirSync(dir, { recursive: true })
  writeFileAtomic(path.join(dir, '1.json'), JSON.stringify({ session, part: 1, agents, entries }))
  return { exists: true, entries: entries.length }
}

module.exports = { ingest, entriesOf }
