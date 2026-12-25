#!/usr/bin/env node
'use strict'
// Taken from aether-agy 67bc838, scripts/statusline-quota.js.

// Custom statusLine command for Antigravity CLI (`stack_with_default: true`).
// Persists live `quota` and `cost` blocks to ~/.aether/agy-quota-cache.json in <10 ms
// without altering ~/.gemini/antigravity-cli/settings.json.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')

function cacheFilePath(env = process.env) {
  if (env.AETHER_QUOTA_CACHE) return env.AETHER_QUOTA_CACHE
  const shared = env.AETHER_SHARED_DIR || path.join(env.HOME || os.homedir(), '.aether')
  return path.join(shared, 'agy-quota-cache.json')
}

function readExisting(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeAtomic(file, data) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n')
    fs.renameSync(tmp, file)
  } catch {
    try { fs.rmSync(tmp, { force: true }) } catch {}
  }
}

function formatLine(quota, cost) {
  const parts = ['Aether']
  if (quota && typeof quota === 'object') {
    const b5 = quota['gemini-5h'] || Object.values(quota).find((b) => b && !b.disabled && typeof b.remaining_fraction === 'number')
    if (b5 && typeof b5.remaining_fraction === 'number') {
      parts.push(`quota ${Math.round(b5.remaining_fraction * 100)}%`)
    }
  }
  if (cost && typeof cost.total_usd === 'number') {
    parts.push(`$${cost.total_usd.toFixed(2)}`)
  }
  return parts.join(' | ')
}

function main() {
  let raw = ''
  try {
    raw = fs.readFileSync(0, 'utf8')
  } catch {
    process.stdout.write('Aether\n')
    return
  }
  let payload = null
  try {
    payload = JSON.parse(raw)
  } catch {
    process.stdout.write('Aether\n')
    return
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    process.stdout.write('Aether\n')
    return
  }
  const file = cacheFilePath(process.env)
  const prev = readExisting(file)
  const hasQuota = payload.quota && typeof payload.quota === 'object' && Object.keys(payload.quota).length > 0
  // Preserve last valid quota reading if an initial/idle TUI status tick reports quota: null.
  const quota = hasQuota ? payload.quota : (prev.quota && typeof prev.quota === 'object' ? prev.quota : null)
  const cost = payload.cost && typeof payload.cost === 'object' ? payload.cost : (prev.cost || null)
  const next = {
    updatedAt: Date.now(),
    quotaUpdatedAt: hasQuota ? Date.now() : (prev.quotaUpdatedAt || null),
    conversationId: payload.conversation_id || payload.session_id || prev.conversationId || '',
    model: payload.model || prev.model || null,
    quota,
    cost,
  }
  writeAtomic(file, next)
  process.stdout.write(`${formatLine(quota, cost)}\n`)
}

try {
  main()
} catch {
  process.stdout.write('Aether\n')
}
