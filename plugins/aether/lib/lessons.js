'use strict'

// Universal learning and errors ledger for spec 058: stores verified project rules in
// .agents/lessons.jsonl (git-tracked, shared across harnesses), auto-captures delegate and swarm
// rulings into git-excluded .aether/lessons-pending.jsonl, injects matching rules by scope,
// surfaces promotion candidates (skills at 2 hits, AGENTS.md/guard at 3 hits), and prunes stale
// or dead-scope entries.
// Family: lessons.

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { isObject, isText, parseJson, readTextOrEmpty, writeAtomic } = require('./common.js')
const { git, repoPaths } = require('./git.js')
const { matchesAny, normalizePattern, patternsOverlap } = require('./globs.js')
const { currentHarness, ensureExcluded } = require('./run.js')

const LESSONS_FILE = path.join('.agents', 'lessons.jsonl')
const PENDING_FILE = path.join('.aether', 'lessons-pending.jsonl')
const SKILL_PROMOTE_HITS = 2
const AGENTS_PROMOTE_HITS = 3
const DEFAULT_STALE_DAYS = 90
const MAX_INJECT = 5
const MAX_INJECT_CHARS = 1500
const DAY_MS = 24 * 60 * 60 * 1000
const PROMOTE_KINDS = ['skill', 'agents', 'hook']
const VALID_STATUSES = ['active', 'promoted', 'retired', 'all']
// A private copy of the pending list made by ingest (spec 061 R3): lessons-pending.jsonl.<pid>.<ms>.work, where <ms> is the
// instant of the rename. A copy whose rename is older than this is the leftover of a run that died.
const PENDING_WORK = /^lessons-pending\.jsonl\.(\d+)\.(\d+)\.work$/
const WORK_STALE_MS = 10 * 60 * 1000

const USAGE =
  'usage: aether-lessons record --rule <text> [--scope <glob>]... [--cause <text>] [--evidence <text>]... [--id <id>] | list [--status active|promoted|retired|all] | match [--path <glob>]... [--max N] | candidates | promote --id <id> --to skill|agents|hook --target <path> | retire --id <id> [--reason <text>] | prune [--days N] [--dry-run] | pending | ingest [--from <file> | --keep <id>... --drop <id>...]'

// Ledger functions take the root whose .agents/ holds the ledger: the worktree the caller works in (spec 061 R4).
// Pending functions take the main checkout, whose .aether/ holds the pending list shared by every worktree.
const lessonsPath = (mainRoot) => path.join(mainRoot, LESSONS_FILE)
const pendingPath = (mainRoot) => path.join(mainRoot, PENDING_FILE)
const isPendingEntry = (r) => isObject(r) && isText(r.rule)

function normalizeRule(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
}

function normalizeScope(scope) {
  const list = Array.isArray(scope) ? scope : scope == null ? [] : [scope]
  const cleaned = list
    .filter(isText)
    .map((entry) => normalizePattern(entry))
    .filter(Boolean)
  return cleaned.length > 0 ? [...new Set(cleaned)].sort() : ['*']
}

function lessonId(scope, rule) {
  const key = `${normalizeScope(scope).join(',')}\0${normalizeRule(rule)}`
  return `les-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 8)}`
}

function readEntries(file, check) {
  const text = readTextOrEmpty(file)
  if (!text) return []
  const items = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = parseJson(trimmed, file)
      if (check(parsed)) items.push(parsed)
    } catch {
      // Ignore malformed JSONL lines instead of halting reads.
    }
  }
  return items
}

function readLessons(mainRoot) {
  return readEntries(lessonsPath(mainRoot), (r) => isObject(r) && isText(r.id) && isText(r.rule))
}

function readPending(mainRoot) {
  return readEntries(pendingPath(mainRoot), isPendingEntry)
}

// The id of a pending line (spec 061 R1): pen- and the first 8 hex digits of the SHA-1 of its scope, normalized rule and at.
function pendingId(entry) {
  const key = `${normalizeScope(entry.scope).join(',')}\0${normalizeRule(entry.rule)}\0${String(entry.at ?? '')}`
  return `pen-${crypto.createHash('sha1').update(key).digest('hex').slice(0, 8)}`
}

// The findings of the pending list, one per id, in file order: two lines with the same id are one finding (spec 061 R1).
function pendingFindings(mainRoot) {
  const seen = new Map()
  for (const entry of readPending(mainRoot)) {
    const id = pendingId(entry)
    if (seen.has(id)) continue
    seen.set(id, {
      id,
      scope: normalizeScope(entry.scope),
      rule: entry.rule,
      cause: entry.cause ?? null,
      evidence: Array.isArray(entry.evidence) ? entry.evidence : [],
      harness: entry.harness ?? null,
      at: entry.at ?? null,
    })
  }
  return [...seen.values()]
}

function appendPending(mainRoot, entries) {
  if (entries.length === 0) return
  const file = pendingPath(mainRoot)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  for (const entry of entries) fs.appendFileSync(file, JSON.stringify(entry) + '\n')
}

// Gives back to the list the lines of every private copy whose rename is older than WORK_STALE_MS (spec 061 R3). A younger
// copy belongs to a run in progress and is never touched. The age comes from the name, never from the file's mtime.
function recoverStale(mainRoot, now = Date.now()) {
  const dir = path.dirname(pendingPath(mainRoot))
  if (!fs.existsSync(dir)) return
  for (const name of fs.readdirSync(dir)) {
    const match = PENDING_WORK.exec(name)
    if (!match) continue
    const renamedAt = Number(match[2])
    if (!Number.isFinite(renamedAt) || now - renamedAt <= WORK_STALE_MS) continue
    const copy = path.join(dir, name)
    appendPending(mainRoot, readEntries(copy, isPendingEntry))
    fs.rmSync(copy, { force: true })
  }
}

// The pending findings after giving back the leftovers of dead runs: what `aether-lessons pending` prints.
function listPending(mainRoot) {
  recoverStale(mainRoot)
  return pendingFindings(mainRoot)
}

function writeLessons(mainRoot, rows) {
  const body = rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length > 0 ? '\n' : '')
  writeAtomic(lessonsPath(mainRoot), body)
}

function cleanEvidence(evidence) {
  const raw = Array.isArray(evidence) ? evidence : evidence == null ? [] : [evidence]
  return [...new Set(raw.filter(isText).map((s) => s.trim()).filter(Boolean))]
}

function recordLesson(mainRoot, { rule, scope = ['*'], cause = 'manual', evidence = [], id = null, harness = currentHarness(), now = Date.now() } = {}) {
  if (!isText(rule) || !rule.trim()) throw new Error('record requires a non-empty --rule')
  const normScope = normalizeScope(scope)
  const cleanRule = rule.trim()
  const normKey = normalizeRule(cleanRule)
  const targetId = isText(id) && id.trim() ? id.trim() : lessonId(normScope, cleanRule)
  const iso = new Date(now).toISOString()
  const ev = cleanEvidence(evidence)
  const scopeKey = normScope.join(',')

  const rows = readLessons(mainRoot)
  const idx = rows.findIndex(
    (r) => r.id === targetId || (normalizeScope(r.scope).join(',') === scopeKey && normalizeRule(r.rule) === normKey),
  )

  if (idx >= 0) {
    const existing = rows[idx]
    const updated = {
      ...existing,
      hits: (Number.isInteger(existing.hits) && existing.hits > 0 ? existing.hits : 1) + 1,
      evidence: [...new Set([...(Array.isArray(existing.evidence) ? existing.evidence : []), ...ev])],
      updatedAt: iso,
      lastHitAt: iso,
      ...(existing.status === 'retired' ? { status: 'active', retiredReason: null } : {}),
    }
    rows[idx] = updated
    writeLessons(mainRoot, rows)
    return { lesson: updated, created: false }
  }

  const lesson = {
    id: targetId,
    status: 'active',
    scope: normScope,
    rule: cleanRule,
    cause: isText(cause) && cause.trim() ? cause.trim() : 'manual',
    evidence: ev,
    hits: 1,
    harness: isText(harness) && harness.trim() ? harness.trim() : currentHarness(),
    createdAt: iso,
    updatedAt: iso,
    lastHitAt: iso,
    promotedTo: null,
    retiredReason: null,
  }
  rows.push(lesson)
  writeLessons(mainRoot, rows)
  return { lesson, created: true }
}

// Best-effort git-clean auto-capture to .aether/lessons-pending.jsonl: never throws.
function capturePending(mainRoot, { rule, scope = ['*'], cause = 'captured', evidence = [], harness = currentHarness() } = {}, { gitCommonDir = null, now = Date.now() } = {}) {
  try {
    if (!isText(mainRoot) || !isText(rule) || !rule.trim()) return false
    const commonDir = gitCommonDir || repoPaths(mainRoot).gitCommonDir
    ensureExcluded(commonDir)
    const entry = {
      scope: normalizeScope(scope),
      rule: rule.trim(),
      cause: isText(cause) && cause.trim() ? cause.trim() : 'captured',
      evidence: cleanEvidence(evidence),
      harness: isText(harness) && harness.trim() ? harness.trim() : currentHarness(),
      at: new Date(now).toISOString(),
    }
    const file = pendingPath(mainRoot)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, JSON.stringify(entry) + '\n')
    return true
  } catch {
    return false
  }
}

// Records one pending finding (its first line) in the ledger at ledgerRoot.
function recordFinding(ledgerRoot, entry, now) {
  return recordLesson(ledgerRoot, {
    rule: entry.rule,
    scope: entry.scope,
    cause: entry.cause || 'captured',
    evidence: entry.evidence,
    harness: entry.harness,
    now: entry.at && Number.isFinite(Date.parse(entry.at)) ? Date.parse(entry.at) : now,
  })
}

const emptyIngest = (ledgerRoot) => ({ ingested: 0, created: 0, updated: 0, dropped: 0, remaining: 0, lessons: readLessons(ledgerRoot) })

// Resolves the pending list (spec 061 R2, R3). Without --from the list is renamed to a private copy first, so a line another
// session appends meanwhile lands in the new list and survives; the copy is worked on, the findings that stay go back with
// one append per line, and the copy is deleted. --keep and --drop name finding ids; a finding that no flag names stays. With
// no flag every finding is kept. With --from the shared list is not touched (S6).
function ingestPending(mainRoot, { from = null, now = Date.now(), ledgerRoot = mainRoot, keep = [], drop = [], afterRename = null } = {}) {
  if (from) {
    const source = path.resolve(from)
    if (!fs.existsSync(source)) throw new Error(`pending file not found: ${source}`)
    const entries = readEntries(source, isPendingEntry)
    let created = 0
    let updated = 0
    for (const entry of entries) {
      if (recordFinding(ledgerRoot, entry, now).created) created++
      else updated++
    }
    return { ingested: entries.length, created, updated, lessons: readLessons(ledgerRoot) }
  }

  recoverStale(mainRoot)
  const named = [...keep, ...drop]
  if (named.length > 0) {
    const known = new Set(readPending(mainRoot).map(pendingId))
    const unknown = [...new Set(named)].filter((id) => !known.has(id))
    if (unknown.length > 0) throw new Error(`unknown finding id(s): ${unknown.join(', ')}`)
  }

  const list = pendingPath(mainRoot)
  const renamedAt = Date.now()
  const work = path.join(path.dirname(list), `${path.basename(list)}.${process.pid}.${renamedAt}.work`)
  try {
    fs.renameSync(list, work)
  } catch (err) {
    if (err && err.code === 'ENOENT') return emptyIngest(ledgerRoot)
    throw err
  }

  try {
    if (typeof afterRename === 'function') afterRename()
    const groups = new Map()
    for (const entry of readEntries(work, isPendingEntry)) {
      const id = pendingId(entry)
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id).push(entry)
    }
    const keepIds = new Set(keep)
    const dropIds = new Set(drop)
    const stays = []
    let kept = 0
    let dropped = 0
    let created = 0
    let updated = 0
    for (const [id, lines] of groups) {
      const action = named.length === 0 ? 'keep' : dropIds.has(id) ? 'drop' : keepIds.has(id) ? 'keep' : 'stay'
      if (action === 'stay') {
        stays.push(...lines)
      } else if (action === 'drop') {
        dropped++
      } else {
        // Lines with one id are one finding: it is recorded once.
        const res = recordFinding(ledgerRoot, lines[0], now)
        kept++
        if (res.created) created++
        else updated++
      }
    }
    appendPending(mainRoot, stays)
    fs.rmSync(work, { force: true })
    return {
      ingested: kept,
      created,
      updated,
      dropped,
      remaining: new Set(stays.map(pendingId)).size,
      lessons: readLessons(ledgerRoot),
    }
  } catch (err) {
    // The copy is given back whole: nothing stays lost when the run fails (S7 accepts that a kept line may repeat).
    appendPending(mainRoot, readEntries(work, isPendingEntry))
    fs.rmSync(work, { force: true })
    throw err
  }
}

const isWildcardScope = (scope) => normalizeScope(scope).some((g) => g === '*' || g === '**' || g === '**/*')

function lessonsSection(matched) {
  if (!Array.isArray(matched) || matched.length === 0) return ''
  const lines = matched.map((l) => `- [${l.id}] (hits: ${l.hits || 1}, scope: ${normalizeScope(l.scope).join(', ')}): ${l.rule}`)
  return ['## Project lessons (from .agents/lessons.jsonl)', '', 'Apply these verified project rules to the files you touch:', ...lines, ''].join('\n')
}

function lessonEpoch(lesson) {
  const t = Date.parse(lesson.lastHitAt || lesson.updatedAt || lesson.createdAt || '')
  return Number.isFinite(t) ? t : 0
}

function scopeMatches(lessonScope, targetPaths) {
  if (isWildcardScope(lessonScope)) return true
  if (targetPaths.length === 0) return false
  return lessonScope.some((g) => targetPaths.some((p) => patternsOverlap(g, p)))
}

function matchLessons(mainRoot, { paths = [], max = MAX_INJECT, maxChars = MAX_INJECT_CHARS } = {}) {
  const rawPaths = Array.isArray(paths) ? paths : [paths]
  const targets = rawPaths.filter(isText).map((p) => normalizePattern(p)).filter(Boolean)
  const matching = readLessons(mainRoot)
    .filter((l) => l.status === 'active' && scopeMatches(l.scope, targets))
    .sort((a, b) => {
      const aWild = isWildcardScope(a.scope) ? 1 : 0
      const bWild = isWildcardScope(b.scope) ? 1 : 0
      if (aWild !== bWild) return aWild - bWild
      const hitsDiff = (b.hits || 1) - (a.hits || 1)
      if (hitsDiff !== 0) return hitsDiff
      const timeDiff = lessonEpoch(b) - lessonEpoch(a)
      if (timeDiff !== 0) return timeDiff
      return a.id.localeCompare(b.id)
    })

  const selected = []
  for (const lesson of matching) {
    if (selected.length >= max) break
    const next = [...selected, lesson]
    if (selected.length > 0 && lessonsSection(next).length > maxChars) break
    if (selected.length === 0 && lessonsSection(next).length > maxChars) break
    selected.push(lesson)
  }
  return selected
}

function candidates(mainRoot, { skillHits = SKILL_PROMOTE_HITS, agentsHits = AGENTS_PROMOTE_HITS } = {}) {
  return readLessons(mainRoot)
    .filter((l) => l.status === 'active' && (l.hits || 1) >= skillHits)
    .map((l) => ({ ...l, recommendedTarget: (l.hits || 1) >= agentsHits ? 'agents' : 'skill' }))
    .sort((a, b) => (b.hits || 1) - (a.hits || 1) || a.id.localeCompare(b.id))
}

function promoteLesson(mainRoot, { id, to, target, now = Date.now() } = {}) {
  if (!isText(id) || !id.trim()) throw new Error('promote requires --id <id>')
  if (!PROMOTE_KINDS.includes(to)) throw new Error(`invalid --to target kind: ${to}`)
  if (!isText(target) || !target.trim()) throw new Error('promote requires --target <path>')
  const rows = readLessons(mainRoot)
  const idx = rows.findIndex((r) => r.id === id.trim())
  if (idx < 0) throw new Error(`lesson not found: ${id}`)
  const iso = new Date(now).toISOString()
  rows[idx] = {
    ...rows[idx],
    status: 'promoted',
    promotedTo: { kind: to, target: target.trim(), at: iso },
    updatedAt: iso,
  }
  writeLessons(mainRoot, rows)
  return rows[idx]
}

function retireLesson(mainRoot, { id, reason = 'manual', now = Date.now() } = {}) {
  if (!isText(id) || !id.trim()) throw new Error('retire requires --id <id>')
  const rows = readLessons(mainRoot)
  const idx = rows.findIndex((r) => r.id === id.trim())
  if (idx < 0) throw new Error(`lesson not found: ${id}`)
  const iso = new Date(now).toISOString()
  rows[idx] = {
    ...rows[idx],
    status: 'retired',
    retiredReason: isText(reason) && reason.trim() ? reason.trim() : 'manual',
    updatedAt: iso,
  }
  writeLessons(mainRoot, rows)
  return rows[idx]
}

function scopeExistsInRepo(mainRoot, repoFiles, scope) {
  if (isWildcardScope(scope)) return true
  return normalizeScope(scope).some((pattern) => {
    if (fs.existsSync(path.join(mainRoot, pattern))) return true
    return repoFiles.some((file) => matchesAny(file, [pattern]))
  })
}

function pruneLessons(mainRoot, { days = DEFAULT_STALE_DAYS, dryRun = false, now = Date.now() } = {}) {
  const rows = readLessons(mainRoot)
  const ls = git(['ls-files'], mainRoot, { allowFail: true })
  const repoFiles = ls.status === 0 && ls.stdout ? ls.stdout.split('\n').filter(Boolean) : []
  const cutoffMs = now - days * DAY_MS
  const iso = new Date(now).toISOString()

  const pruned = []
  let kept = 0
  const nextRows = rows.map((row) => {
    if (row.status !== 'active') return row
    if (repoFiles.length > 0 && !scopeExistsInRepo(mainRoot, repoFiles, row.scope)) {
      const updated = { ...row, status: 'retired', retiredReason: 'dead-scope', updatedAt: iso }
      pruned.push(updated)
      return updated
    }
    if ((row.hits || 1) <= 1 && lessonEpoch(row) > 0 && lessonEpoch(row) < cutoffMs) {
      const updated = { ...row, status: 'retired', retiredReason: 'stale', updatedAt: iso }
      pruned.push(updated)
      return updated
    }
    kept++
    return row
  })

  if (!dryRun && pruned.length > 0) writeLessons(mainRoot, nextRows)
  return { pruned, kept, dryRun }
}

// The startup line (spec 058, spec 061 R6): the pending findings of the main checkout and the promotion candidates of
// ledgerRoot, the worktree the session starts in. It reads only; a leftover copy is counted by no notice (S5).
function startupNotice(mainRoot, { spanish = false, ledgerRoot = mainRoot } = {}) {
  const pending = pendingFindings(mainRoot)
  const promo = candidates(ledgerRoot)
  if (pending.length === 0 && promo.length === 0) return ''
  const parts = []
  if (pending.length > 0) {
    parts.push(
      spanish
        ? `${pending.length} hallazgo(s) pendiente(s) en .aether/lessons-pending.jsonl (aether-lessons pending)`
        : `${pending.length} pending ruling(s) in .aether/lessons-pending.jsonl (aether-lessons pending)`,
    )
  }
  if (promo.length > 0) {
    parts.push(
      spanish
        ? `${promo.length} lección(es) lista(s) para promover (aether-lessons candidates)`
        : `${promo.length} lesson(s) ready to promote (aether-lessons candidates)`,
    )
  }
  return `Aether lessons: ${parts.join('; ')}.`
}

function parseCli(argv, booleanFlags = []) {
  const opts = { multi: new Map(), single: new Map(), flags: new Set() }
  const multiNames = new Set(['--scope', '--evidence', '--path', '--keep', '--drop'])
  const boolSet = new Set(booleanFlags)
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (!token.startsWith('--')) throw new Error(USAGE)
    if (boolSet.has(token)) {
      opts.flags.add(token)
      continue
    }
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) throw new Error(USAGE)
    if (multiNames.has(token)) {
      if (!opts.multi.has(token)) opts.multi.set(token, [])
      opts.multi.get(token).push(next)
    } else {
      opts.single.set(token, next)
    }
    i++
  }
  return opts
}

function parsePositiveCount(raw, flag) {
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) throw new Error(`invalid ${flag}: ${raw}`)
  return n
}

function dispatch(sub, rest, { mainRoot, ledgerRoot }, env) {
  if (sub === 'record') {
    const opts = parseCli(rest)
    const rule = opts.single.get('--rule')
    if (!rule) throw new Error(USAGE)
    return recordLesson(ledgerRoot, {
      rule,
      scope: opts.multi.get('--scope') || ['*'],
      cause: opts.single.get('--cause') || 'manual',
      evidence: opts.multi.get('--evidence') || [],
      id: opts.single.get('--id') || null,
      harness: opts.single.get('--harness') || currentHarness(env),
    })
  }
  if (sub === 'list') {
    const opts = parseCli(rest)
    const status = opts.single.get('--status') || 'all'
    if (!VALID_STATUSES.includes(status)) throw new Error(USAGE)
    const all = readLessons(ledgerRoot)
    const lessons = status === 'all' ? all : all.filter((l) => l.status === status)
    return { lessons }
  }
  if (sub === 'match') {
    const opts = parseCli(rest)
    const maxRaw = opts.single.get('--max')
    const max = maxRaw === undefined ? MAX_INJECT : parsePositiveCount(maxRaw, '--max')
    const matched = matchLessons(ledgerRoot, { paths: opts.multi.get('--path') || [], max })
    return { lessons: matched, section: lessonsSection(matched) }
  }
  if (sub === 'candidates') {
    parseCli(rest)
    return { candidates: candidates(ledgerRoot) }
  }
  if (sub === 'promote') {
    const opts = parseCli(rest)
    const id = opts.single.get('--id')
    const to = opts.single.get('--to')
    const target = opts.single.get('--target')
    if (!id || !PROMOTE_KINDS.includes(to) || !target) throw new Error(USAGE)
    return { promoted: promoteLesson(ledgerRoot, { id, to, target }) }
  }
  if (sub === 'retire') {
    const opts = parseCli(rest)
    const id = opts.single.get('--id')
    if (!id) throw new Error(USAGE)
    return { retired: retireLesson(ledgerRoot, { id, reason: opts.single.get('--reason') || 'manual' }) }
  }
  if (sub === 'prune') {
    const opts = parseCli(rest, ['--dry-run'])
    const daysRaw = opts.single.get('--days')
    const days = daysRaw === undefined ? DEFAULT_STALE_DAYS : parsePositiveCount(daysRaw, '--days')
    return pruneLessons(ledgerRoot, { days, dryRun: opts.flags.has('--dry-run') })
  }
  if (sub === 'pending') {
    parseCli(rest)
    return { pending: listPending(mainRoot) }
  }
  if (sub === 'ingest') {
    const opts = parseCli(rest)
    const from = opts.single.get('--from') || null
    const keep = opts.multi.get('--keep') || []
    const drop = opts.multi.get('--drop') || []
    // --from reads one file and leaves the shared list alone, so it takes no finding flag; an id under both flags is refused.
    if (from && (keep.length > 0 || drop.length > 0)) throw new Error(USAGE)
    if (keep.some((id) => drop.includes(id))) throw new Error(USAGE)
    return ingestPending(mainRoot, { from, ledgerRoot, keep, drop })
  }
  throw new Error(USAGE)
}

const SUBCOMMANDS = ['record', 'list', 'match', 'candidates', 'promote', 'retire', 'prune', 'pending', 'ingest']

function main(argv, { cwd = process.cwd(), env = process.env, stdout = process.stdout, stderr = process.stderr } = {}) {
  const sub = argv[0]
  if (!sub || !SUBCOMMANDS.includes(sub)) {
    stderr.write(`${USAGE}\n`)
    return 2
  }
  try {
    // The ledger is the worktree's own (spec 061 R4); the pending list is the main checkout's, shared by every worktree.
    let roots
    try {
      const paths = repoPaths(cwd)
      roots = { mainRoot: paths.mainRoot, ledgerRoot: paths.worktree }
    } catch {
      roots = { mainRoot: path.resolve(cwd), ledgerRoot: path.resolve(cwd) }
    }
    const result = dispatch(sub, argv.slice(1), roots, env)
    stdout.write(`${JSON.stringify(result)}\n`)
    return 0
  } catch (err) {
    if (err && err.message === USAGE) {
      stderr.write(`${USAGE}\n`)
      return 2
    }
    stderr.write(`${JSON.stringify({ ok: false, error: err ? err.message : String(err) })}\n`)
    return 1
  }
}

module.exports = {
  LESSONS_FILE,
  PENDING_FILE,
  SKILL_PROMOTE_HITS,
  AGENTS_PROMOTE_HITS,
  DEFAULT_STALE_DAYS,
  MAX_INJECT,
  MAX_INJECT_CHARS,
  PROMOTE_KINDS,
  USAGE,
  lessonsPath,
  pendingPath,
  normalizeRule,
  normalizeScope,
  lessonId,
  readLessons,
  readPending,
  pendingId,
  pendingFindings,
  listPending,
  recordLesson,
  capturePending,
  ingestPending,
  matchLessons,
  lessonsSection,
  candidates,
  promoteLesson,
  retireLesson,
  pruneLessons,
  startupNotice,
  main,
}
