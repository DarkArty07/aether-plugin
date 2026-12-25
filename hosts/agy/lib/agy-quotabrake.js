'use strict'
// Taken from aether-agy 67bc838, lib/agy-quotabrake.js.

// Quota brake for Antigravity CLI sessions:
// 1. Reads fresh statusLine cache (~/.aether/agy-quota-cache.json) or falls back to `agy usage --json` (with cooldown).
// 2. When 5h remaining_fraction <= (100 - threshold) / 100 (default 90 => <= 10%), sets brake state,
//    sends non-blocking desktop notification, and injects a systemMessage directive telling the Lead to
//    save state and call `schedule(DurationSeconds=..., Prompt=...)`.
// 3. Audits `transcript*.jsonl` on `Stop` to verify `schedule` was invoked before ending turn.
// Family: none.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { isObject, readJsonOrNull, writeFileAtomic } = require('./common.js')
const { loadConfig } = require('./config.js')
// The cache the status line writes (aether-agy 67bc838, lib/harness/agy.js).
function quotaCacheFile(env = process.env) {
  if (env.AETHER_QUOTA_CACHE) return env.AETHER_QUOTA_CACHE
  const shared = env.AETHER_SHARED_DIR || path.join(env.HOME || os.homedir(), '.aether')
  return path.join(shared, 'agy-quota-cache.json')
}

function writeJsonAtomic(file, obj) {
  writeFileAtomic(file, `${JSON.stringify(obj, null, 2)}\n`)
}

const CACHE_MAX_AGE_MS = 90 * 1000
const USAGE_COOLDOWN_MS = 60 * 1000
const RESUME_BUFFER_SECONDS = 360

function brakeStateFile(dataDir, sessionId) {
  return path.join(dataDir, 'quotabrake', `${sessionId}.json`)
}

function defaultExec(argv, { timeoutMs = 15000 } = {}) {
  const res = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] })
  if (res.error) return { status: 1, stdout: '', stderr: res.error.message }
  return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '' }
}

function sendDesktopNotification(title, body, env = process.env) {
  if (env.AETHER_NO_NOTIFY === '1') return false
  try {
    const child = spawn('notify-send', ['--app-name=Aether', title, body], { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}

function quotaMapFromUsageJson(stdout) {
  let parsed
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  const groups = parsed?.command?.data?.groups
  if (!Array.isArray(groups)) return null
  const map = {}
  for (const g of groups) {
    for (const b of g.buckets || []) {
      if (!b || !b.id) continue
      map[b.id] = {
        window: b.window,
        remaining_fraction: b.remaining_fraction,
        reset_time: b.reset_time || null,
        disabled: Boolean(b.disabled),
        group: g.name,
      }
    }
  }
  return Object.keys(map).length > 0 ? map : null
}

function readFreshQuotaCache(env, nowMs) {
  const file = quotaCacheFile(env)
  const cache = readJsonOrNull(file)
  if (!isObject(cache) || !isObject(cache.quota) || Object.keys(cache.quota).length === 0) return null
  const stamp = Number.isFinite(cache.quotaUpdatedAt) ? cache.quotaUpdatedAt : cache.updatedAt
  if (!Number.isFinite(stamp) || nowMs - stamp > CACHE_MAX_AGE_MS) return null
  return cache.quota
}

function writeQuotaCache(env, quotaMap, nowMs) {
  try {
    const file = quotaCacheFile(env)
    const prev = readJsonOrNull(file)
    writeJsonAtomic(file, {
      ...(isObject(prev) ? prev : {}),
      updatedAt: nowMs,
      quotaUpdatedAt: nowMs,
      quota: quotaMap,
    })
  } catch {
    // Non-fatal if cache cannot be persisted.
  }
}

function isBrakeActive(dataDir, sessionId, now = Date.now) {
  if (!sessionId) return null
  const file = brakeStateFile(dataDir, sessionId)
  const state = readJsonOrNull(file)
  if (!isObject(state) || !state.active) return null
  const resetMs = state.resetTime ? Date.parse(state.resetTime) : NaN
  if (Number.isFinite(resetMs) && now() >= resetMs) {
    try {
      writeJsonAtomic(file, { ...state, active: false, clearedAt: now(), clearReason: 'reset_elapsed' })
    } catch {}
    return null
  }
  return state
}

function pickRelevantBucket(quotaMap, modelName = '') {
  if (!isObject(quotaMap)) return null
  const lower = String(modelName || '').toLowerCase()
  const is3p = lower.includes('claude') || lower.includes('gpt')
  const preferredId = is3p ? '3p-5h' : 'gemini-5h'
  if (isObject(quotaMap[preferredId]) && !quotaMap[preferredId].disabled && Number.isFinite(quotaMap[preferredId].remaining_fraction)) {
    return { id: preferredId, ...quotaMap[preferredId] }
  }
  if (is3p && isObject(quotaMap['3p-weekly']) && !quotaMap['3p-weekly'].disabled && Number.isFinite(quotaMap['3p-weekly'].remaining_fraction)) {
    return { id: '3p-weekly', ...quotaMap['3p-weekly'] }
  }
  for (const [id, b] of Object.entries(quotaMap)) {
    if (isObject(b) && !b.disabled && Number.isFinite(b.remaining_fraction) && id.includes('5h')) {
      return { id, ...b }
    }
  }
  return null
}

function computeWaitSeconds(resetTime, nowMs) {
  const resetMs = resetTime ? Date.parse(resetTime) : NaN
  if (!Number.isFinite(resetMs)) return 3600
  const diffSec = Math.ceil((resetMs - nowMs) / 1000) + RESUME_BUFFER_SECONDS
  return Math.max(60, diffSec)
}

function evaluatePostInvocation({
  dataDir,
  sessionId,
  modelName = '',
  env = process.env,
  now = Date.now,
  exec = defaultExec,
} = {}) {
  if (!sessionId) return { triggered: false, reason: 'no-session' }
  const cfg = loadConfig({ env })
  const threshold = Number(cfg.quotabrake)
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 100) {
    return { triggered: false, reason: 'disabled' }
  }
  const nowMs = now()
  const existing = isBrakeActive(dataDir, sessionId, () => nowMs)
  if (existing) {
    return { triggered: false, alreadyActive: true, state: existing }
  }

  const stateFile = brakeStateFile(dataDir, sessionId)
  const prevState = readJsonOrNull(stateFile) || {}

  let quotaMap = readFreshQuotaCache(env, nowMs)
  if (!quotaMap) {
    const lastCheckAt = Number.isFinite(prevState.lastCheckAt) ? prevState.lastCheckAt : 0
    if (nowMs - lastCheckAt < USAGE_COOLDOWN_MS) {
      return { triggered: false, reason: 'cooldown' }
    }
    const res = exec(['agy', 'usage', '--json'], { timeoutMs: 15000 })
    const parsed = res && res.status === 0 ? quotaMapFromUsageJson(res.stdout) : null
    try {
      writeJsonAtomic(stateFile, { ...prevState, lastCheckAt: nowMs })
    } catch {}
    if (!parsed) return { triggered: false, reason: 'quota-unreadable' }
    quotaMap = parsed
    writeQuotaCache(env, quotaMap, nowMs)
  }

  const bucket = pickRelevantBucket(quotaMap, modelName)
  if (!bucket) return { triggered: false, reason: 'no-bucket' }

  const minRemaining = (100 - threshold) / 100
  if (bucket.remaining_fraction > minRemaining + 1e-9) {
    return { triggered: false, remaining: bucket.remaining_fraction, threshold }
  }

  const waitSeconds = computeWaitSeconds(bucket.reset_time, nowMs)
  const remainingPct = Math.round(bucket.remaining_fraction * 100)
  const state = {
    active: true,
    sessionId,
    triggeredAt: nowMs,
    lastCheckAt: nowMs,
    bucket: bucket.id,
    remaining: bucket.remaining_fraction,
    threshold,
    resetTime: bucket.reset_time || null,
    waitSeconds,
  }
  writeJsonAtomic(stateFile, state)
  sendDesktopNotification(
    'Aether: Freno de cuota activado',
    `${bucket.id} al ${remainingPct}% restante (umbral <= ${100 - threshold}%). Reanudación en ${waitSeconds}s.`,
    env,
  )
  const resumeAt = bucket.reset_time || `en ${waitSeconds}s`
  const directive = [
    `AETHER QUOTA BRAKE: La cuota ${bucket.id} bajó a ${remainingPct}% restante (freno configurado en ${threshold}% usado / <= ${100 - threshold}% restante).`,
    `Detén trabajo nuevo de inmediato (PreToolUse bloqueará nuevas ediciones/delegaciones).`,
    `1) Guarda el estado actual y 2) llama a la tool nativa schedule(DurationSeconds=${waitSeconds}, Prompt="Reanudar tarea tras reinicio de cuota (${resumeAt}). Revisa .aether/continuity/ y el estado pendiente.") antes de terminar este turno.`,
  ].join(' ')

  return {
    triggered: true,
    state,
    injectSteps: [{ systemMessage: { systemMessage: directive, metadata: { source: 'quotabrake', bucket: bucket.id } } }],
  }
}

function resolveTranscriptCandidates(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== 'string') return []
  const dir = path.dirname(transcriptPath)
  const base = path.basename(transcriptPath)
  const candidates = [transcriptPath]
  if (base === 'transcript_full.jsonl') candidates.push(path.join(dir, 'transcript.jsonl'))
  else if (base === 'transcript.jsonl') candidates.push(path.join(dir, 'transcript_full.jsonl'))
  return candidates
}

function hasScheduledWakeup(transcriptPath, sinceMs = 0) {
  for (const file of resolveTranscriptCandidates(transcriptPath)) {
    if (!fs.existsSync(file)) continue
    let raw
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      let rec
      try {
        rec = JSON.parse(line)
      } catch {
        continue
      }
      if (!rec || rec.type !== 'PLANNER_RESPONSE' || !Array.isArray(rec.tool_calls)) continue
      const ts = typeof rec.created_at === 'string' ? Date.parse(rec.created_at) : NaN
      if (Number.isFinite(sinceMs) && sinceMs > 0 && Number.isFinite(ts) && ts < sinceMs - 2000) continue
      if (rec.tool_calls.some((tc) => tc && tc.name === 'schedule')) return true
    }
  }
  return false
}

function clearBrake(dataDir, sessionId) {
  if (!sessionId) return false
  const file = brakeStateFile(dataDir, sessionId)
  const cur = readJsonOrNull(file)
  if (!isObject(cur) || !cur.active) return false
  writeJsonAtomic(file, { ...cur, active: false, clearedAt: Date.now(), clearReason: 'manual' })
  return true
}

module.exports = {
  brakeStateFile,
  quotaMapFromUsageJson,
  pickRelevantBucket,
  computeWaitSeconds,
  evaluatePostInvocation,
  hasScheduledWakeup,
  isBrakeActive,
  clearBrake,
}
