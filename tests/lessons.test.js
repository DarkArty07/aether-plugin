'use strict'

// Spec 058: Universal learning & errors policy (.agents/lessons.jsonl, aether-lessons,
// surgical injection into delegates and swarm briefs, git-clean auto-capture & ingest,
// promotion ladder, stale/dead-scope pruning, and startup notice).

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { PLUGIN, PLAN_BIN, tempDir, makeRepo, compile, runBin } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const lessonCases = require('../plugins/aether/lib/lessons-cases.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')
const delegateTask = require('../plugins/aether/lib/delegate-task.js')
const { parsePlan, renderBrief } = require('../plugins/aether/lib/plan.js')
const { ladderCommand } = require('../plugins/aether/lib/wt-ladder.js')
const lanes = require('../plugins/aether/lib/lanes.js')
const { recordFinding } = require('../plugins/aether/lib/report.js')
const treeClean = require('../plugins/aether/lib/tree-clean.js')
const sessionStart = require('../plugins/aether/lib/session-start.js')
const run = require('../plugins/aether/lib/run.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-lessons')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const DAY_MS = 24 * 60 * 60 * 1000

function cli(cwd, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv },
  })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null }
}

// ---------------------------------------------------------------------------
// C1: Store, deduplication, deterministic ids, and aether-lessons CLI
// ---------------------------------------------------------------------------

test('C1: aether-lessons bin is executable, prints usage on no args (exit 2), and CLI manages .agents/lessons.jsonl', (t) => {
  assert.ok(fs.statSync(BIN).mode & 0o111, 'aether-lessons is executable')
  const empty = cli(tempDir(t, 'empty-'), [])
  assert.equal(empty.status, 2)
  for (const sub of ['record', 'list', 'match', 'candidates', 'promote', 'retire', 'prune', 'ingest']) {
    assert.ok(empty.stderr.includes(sub), `usage names ${sub}`)
  }

  const repo = makeRepo(t)
  const first = cli(repo.dir, [
    'record',
    '--rule', 'Guard against empty input before splitting lines.',
    '--scope', 'plugins/aether/lib/foo.js',
    '--cause', 'verdict-fix',
    '--evidence', 'task:t-1',
  ], { AGY_SESSION_ID: 'agy-cli-1' })
  assert.equal(first.status, 0, first.stderr)
  assert.equal(first.json.created, true)
  assert.match(first.json.lesson.id, /^les-[0-9a-f]{8}$/)
  assert.equal(first.json.lesson.hits, 1)
  assert.equal(first.json.lesson.harness, 'agy')

  // Duplicate normalized rule + same scope increments hits and merges evidence
  const dup = cli(repo.dir, [
    'record',
    '--rule', '  guard   against empty INPUT before splitting lines. ',
    '--scope', './plugins/aether/lib/foo.js',
    '--evidence', 'task:t-2',
  ])
  assert.equal(dup.status, 0, dup.stderr)
  assert.equal(dup.json.created, false)
  assert.equal(dup.json.lesson.id, first.json.lesson.id)
  assert.equal(dup.json.lesson.hits, 2)
  assert.deepEqual(dup.json.lesson.evidence, ['task:t-1', 'task:t-2'])

  const listed = cli(repo.dir, ['list', '--status', 'active'])
  assert.equal(listed.status, 0)
  assert.equal(listed.json.lessons.length, 1)

  const matched = cli(repo.dir, ['match', '--path', 'plugins/aether/lib/foo.js'])
  assert.equal(matched.status, 0)
  assert.equal(matched.json.lessons.length, 1)
  assert.ok(matched.json.section.includes('## Project lessons (from .agents/lessons.jsonl)'))

  const retired = cli(repo.dir, ['retire', '--id', first.json.lesson.id, '--reason', 'superseded'])
  assert.equal(retired.status, 0)
  assert.equal(retired.json.retired.status, 'retired')
  assert.equal(cli(repo.dir, ['match', '--path', 'plugins/aether/lib/foo.js']).json.lessons.length, 0)

  // Re-recording a retired lesson reactivates it
  const reactivated = cli(repo.dir, [
    'record',
    '--rule', 'Guard against empty input before splitting lines.',
    '--scope', 'plugins/aether/lib/foo.js',
  ])
  assert.equal(reactivated.json.lesson.status, 'active')
  assert.equal(reactivated.json.lesson.hits, 3)
})

// ---------------------------------------------------------------------------
// C2: Surgical injection into delegate-task.begin and plan / plan-compile
// ---------------------------------------------------------------------------

test('C2: matchLessons orders specific before wildcard, caps max/chars, and excludes promoted/retired; injects into delegates and swarm briefs', async (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'data-c2-')
  const deps = {
    dataDir,
    cwd: repo.dir,
    now: () => 1_700_000_000_000,
    settings: NATIVE,
    newId: () => 'gen-c2',
    pickPair: async () => ({ pick: null, quota: [] }),
  }

  // Baseline prompt without .agents/lessons.jsonl
  const rawPrompt = 'AETHER-TASK: c2-base\nAETHER-OWNS: src/alpha.js\nAETHER-TESTS: npm test\nDo alpha.'
  const withoutLessons = await delegateTask.begin({ session: 's-c2', event: { subagent_type: 'general-purpose', description: 'alpha', prompt: rawPrompt } }, deps)
  assert.equal(withoutLessons.args.prompt?.includes('Project lessons') || false, false)

  // Add matching specific, wildcard, unrelated, and promoted lessons
  const baseMs = Date.parse('2026-12-01T10:00:00Z')
  lessons.recordLesson(repo.dir, { scope: ['*'], rule: 'Global low hits rule', hits: 1, now: baseMs })
  lessons.recordLesson(repo.dir, { scope: ['*'], rule: 'Global high hits rule', now: baseMs + 1000 })
  lessons.recordLesson(repo.dir, { scope: ['*'], rule: 'Global high hits rule', now: baseMs + 2000 })
  lessons.recordLesson(repo.dir, { scope: ['src/alpha.js'], rule: 'Validate alpha checksum', now: baseMs + 3000 })
  lessons.recordLesson(repo.dir, { scope: ['src/beta.js'], rule: 'Beta only rule', now: baseMs + 4000 })
  const promo = lessons.recordLesson(repo.dir, { scope: ['src/alpha.js'], rule: 'Promoted rule should stay out', now: baseMs + 5000 }).lesson
  lessons.promoteLesson(repo.dir, { id: promo.id, to: 'agents', target: 'AGENTS.md' })

  const matched = lessons.matchLessons(repo.dir, { paths: ['src/alpha.js'] })
  assert.deepEqual(matched.map((l) => l.rule), [
    'Validate alpha checksum',
    'Global high hits rule',
    'Global low hits rule',
  ])

  const withLessons = await delegateTask.begin({
    session: 's-c2',
    event: { subagent_type: 'general-purpose', description: 'alpha', prompt: 'AETHER-TASK: c2-hit\nAETHER-OWNS: src/alpha.js\nAETHER-TESTS: npm test\nDo alpha.' },
  }, deps)
  assert.ok(withLessons.args.prompt.includes('## Project lessons (from .agents/lessons.jsonl)'))
  assert.ok(withLessons.args.prompt.includes('Validate alpha checksum'))
  assert.ok(!withLessons.args.prompt.includes('Beta only rule'))
  assert.ok(!withLessons.args.prompt.includes('Promoted rule should stay out'))

  // Swarm brief compilation injects matching lessons and omits unrelated ones
  fs.mkdirSync(path.join(repo.dir, 'specs', '001-demo'), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, 'specs', '001-demo', 'spec.md'), '# Demo\n- C1: ok\n')
  const planText = plan([
    task(1, { owns: 'src/alpha.js' }),
    task(2, { owns: 'src/beta.js' }),
  ])
  const compiled = compile(repo, planText)
  const brief1 = fs.readFileSync(compiled.tasks['task-1'].brief, 'utf8')
  const brief2 = fs.readFileSync(compiled.tasks['task-2'].brief, 'utf8')
  assert.ok(brief1.includes('Validate alpha checksum'))
  assert.ok(!brief1.includes('Beta only rule'))
  assert.ok(brief2.includes('Beta only rule'))
  assert.ok(!brief2.includes('Validate alpha checksum'))

  // renderBrief leaves prompt unchanged when no lessons are supplied
  const parsedTask = parsePlan(plan([task(1, { owns: 'src/empty.js' })])).tasks[0]
  assert.equal(renderBrief(parsedTask, { planPath: 'tasks.md', spec: 'spec.md', globalConstraints: '' }).includes('Project lessons'), false)

  // max and maxChars cap injected lessons
  for (let i = 0; i < 8; i++) lessons.recordLesson(repo.dir, { scope: ['src/cap.js'], rule: `Cap rule number ${i} ${'x'.repeat(250)}` })
  assert.equal(lessons.matchLessons(repo.dir, { paths: ['src/cap.js'], max: 3 }).length, 3)
  const bounded = lessons.matchLessons(repo.dir, { paths: ['src/cap.js'], max: 10, maxChars: 700 })
  assert.ok(bounded.length >= 1 && bounded.length <= 3)
  assert.ok(lessons.lessonsSection(bounded).length <= 700)
})

// ---------------------------------------------------------------------------
// C3: Git-clean auto-capture (delegate verdict, wt-ladder, report) & ingest
// ---------------------------------------------------------------------------

test('C3: delegate-task verdict fix, wt-ladder fix, and report.recordFinding capture cleanly into .aether/lessons-pending.jsonl and ingest merges them', async (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'data-c3-')
  const deps = {
    dataDir,
    cwd: repo.dir,
    now: () => 1_700_000_000_000,
    settings: NATIVE,
    newId: () => 'gen-c3',
    pickPair: async () => ({ pick: null, quota: [] }),
  }

  // 1) delegate-task fix verdict captures pending ruling cleanly
  await delegateTask.begin({
    session: 's-c3',
    event: { subagent_type: 'general-purpose', description: 'work', prompt: 'AETHER-TASK: t-cap\nAETHER-OWNS: src/a.js\nAETHER-TESTS: npm test\nWork.' },
  }, deps)
  const judged = await delegateTask.verdict({
    task: 't-cap',
    verdict: 'fix',
    findings: ['src/a.js:5: Missing null guard on config lookup'],
  }, deps)
  assert.equal(judged.ok, true)

  // 2) wt-ladder fix captures pending ruling cleanly
  const compiled = compile(repo, plan([task(1, { owns: 'src/a.js' })]))
  repo.git('add', 'plan.md')
  repo.git('commit', '-q', '-m', 'add plan')
  const ladderBody = JSON.stringify({ findings: [{ file: 'src/a.js', line: 5, what: 'Missing null guard on config lookup' }] })
  const payloadFile = path.join(compiled.runDir, 'ladder', 'task-1-verdict.json')
  fs.mkdirSync(path.dirname(payloadFile), { recursive: true })
  fs.writeFileSync(payloadFile, ladderBody)
  const laddered = ladderCommand(repo.dir, compiled.runId, 'task-1', {
    verdict: 'fix',
    payload: payloadFile,
    digest: lanes.digest(ladderBody),
  })
  assert.equal(laddered.accepted, true)
  assert.ok(lessons.readPending(repo.dir).some((row) => row.cause === 'swarm-fix' && row.evidence.includes('source:src/a.js:5')))

  // 3) report.recordFinding captures final review ruling cleanly
  const reviewPayload = {
    units: [{ id: 'task-1', status: 'merged', tiers: ['haiku'], attempts: 1, rounds: [] }],
    finalReview: {
      status: 'done',
      verdict: 'not-ready',
      findings: [{ severity: 'major', file: 'src/b.js', title: 'Export shared parser instead of duplicating it' }],
      declined: [],
      summary: '',
    },
    agents: { total: 1 },
  }
  run.writeJson(path.join(compiled.runDir, 'result.json'), reviewPayload)
  recordFinding(repo.dir, compiled.runId, { finding: 1, fate: 'discarded', reason: 'out of scope' })

  assert.equal(repo.git('status', '--short'), '')
  const pending = lessons.readPending(repo.dir)
  assert.equal(pending.length, 3)

  // tree-clean preserves .aether/lessons-pending.jsonl even if aged
  const pFile = lessons.pendingPath(repo.dir)
  const staleTime = new Date(Date.now() - 10 * DAY_MS)
  fs.utimesSync(pFile, staleTime, staleTime)
  treeClean.cleanProject(repo.dir, { now: Date.now(), dataDir })
  assert.equal(fs.existsSync(pFile), true)

  // Ingest deduplicates matching findings into .agents/lessons.jsonl and removes pending file
  const ingested = lessons.ingestPending(repo.dir, { keep: lessons.pendingFindings(repo.dir).map((f) => f.id) })
  // Spec 066 R23: ingested counts cases, and the two captures of the same rule in one scope are one case (one ruling).
  assert.equal(ingested.ingested, 2)
  assert.equal(ingested.created, 2)
  assert.equal(ingested.updated, 0)
  assert.equal(fs.existsSync(pFile), false)

  const all = lessons.readLessons(repo.dir)
  const duplicated = all.find((l) => l.rule === 'Missing null guard on config lookup')
  // Spec 066 R11: the delegate's fix carries its session, so the loose task and the swarm run are two independent jobs.
  assert.deepEqual([...duplicated.jobs].sort(), [`run:${compiled.runId}`, 'task:t-cap@s-c3'])
  assert.equal(duplicated.hits, 2)
  const reviewRule = all.find((l) => l.cause === 'review-ruling')
  assert.ok(reviewRule.rule.includes('Export shared parser instead of duplicating it (discarded: out of scope)'))
})

// ---------------------------------------------------------------------------
// C4: Promotion ladder, stale & dead-scope pruning, and SessionStart notice
// ---------------------------------------------------------------------------

test('C4: candidates recommends skill/agents thresholds, promote marks promoted, prune retires stale and dead-scope, and startup notices cleanly', (t) => {
  const repo = makeRepo(t)
  const dataDir = tempDir(t, 'data-c4-')
  const envBase = {
    CLAUDE_PLUGIN_ROOT: PLUGIN,
    AETHER_DATA_DIR: dataDir,
    CLAUDE_ENV_FILE: path.join(dataDir, 'env.sh'),
    LANG: 'en_US.UTF-8',
  }

  // Startup emits nothing about lessons when none are candidates or pending
  let emptyOut = ''
  sessionStart.main({
    input: { hook_event_name: 'SessionStart', session_id: 's-c4-0', source: 'startup', agent_type: 'aether:lead' },
    env: envBase,
    cwd: repo.dir,
    stdout: { write: (s) => { emptyOut += s } },
  })
  assert.ok(!JSON.parse(emptyOut).hookSpecificOutput.additionalContext.includes('Aether lessons:'))

  fs.mkdirSync(path.join(repo.dir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, 'src', 'live.js'), '// live\n')
  repo.git('add', 'src/live.js')
  repo.git('commit', '-q', '-m', 'add live.js')

  const now = Date.parse('2026-12-14T10:00:00Z')
  // Skill candidate (2 distinct jobs)
  for (const job of ['run:run-a', 'run:run-b']) lessons.recordLesson(repo.dir, { scope: ['src/live.js'], rule: 'Run edge suite before approving', jobs: [job], now: now - 10 * DAY_MS })
  // Agents candidate (3 distinct jobs)
  for (const job of ['run:run-a', 'run:run-b', 'run:run-c']) lessons.recordLesson(repo.dir, { scope: ['src/live.js'], rule: 'Never mutate shared config in place', jobs: [job], now: now - 5 * DAY_MS })
  // Old 1-hit lesson (> 90 days) -> stale
  const oldRule = lessons.recordLesson(repo.dir, { scope: ['src/live.js'], rule: 'Ancient 1-hit note', now: now - 95 * DAY_MS }).lesson
  // Non-wildcard dead-scope lesson (file never committed / removed) -> dead-scope
  const deadRule = lessons.recordLesson(repo.dir, { scope: ['src/deleted.js'], rule: 'Legacy deleted file rule', now: now - DAY_MS }).lesson
  // Also capture one pending ruling
  lessons.capturePending(repo.dir, { scope: ['src/live.js'], rule: 'Pending review note' }, { now })

  const cand = lessons.candidates(repo.dir).candidates
  assert.equal(cand.length, 2)
  assert.equal(cand.find((c) => c.rule.includes('Never mutate')).recommendedTarget, 'agents')
  assert.equal(cand.find((c) => c.rule.includes('Run edge suite')).recommendedTarget, 'skill')

  // Startup notice warns about pending rulings and promotion candidates in EN and ES
  let enOut = ''
  sessionStart.main({
    input: { hook_event_name: 'SessionStart', session_id: 's-c4-1', source: 'startup', agent_type: 'aether:lead' },
    env: envBase,
    cwd: repo.dir,
    stdout: { write: (s) => { enOut += s } },
  })
  const enCtx = JSON.parse(enOut).hookSpecificOutput.additionalContext
  assert.match(enCtx, /Aether lessons: 1 pending ruling\(s\) in \.aether\/lessons-pending\.jsonl \(aether-lessons pending\).*2 lesson\(s\) ready to promote/)

  let esOut = ''
  sessionStart.main({
    input: { hook_event_name: 'SessionStart', session_id: 's-c4-2', source: 'startup', agent_type: 'aether:lead' },
    env: { ...envBase, LANG: 'es_MX.UTF-8' },
    cwd: repo.dir,
    stdout: { write: (s) => { esOut += s } },
  })
  assert.match(JSON.parse(esOut).hookSpecificOutput.additionalContext, /Aether lessons: 1 hallazgo\(s\) pendiente\(s\) en \.aether\/lessons-pending\.jsonl \(aether-lessons pending\).*2 lección\(es\) lista\(s\) para promover/)

  // Dry-run prune leaves file unchanged; live prune retires stale and dead-scope
  const dry = lessons.pruneLessons(repo.dir, { days: 90, dryRun: true, now })
  assert.equal(dry.pruned.length, 2)
  assert.equal(lessons.readLessons(repo.dir).filter((l) => l.status === 'active').length, 4)

  const live = lessons.pruneLessons(repo.dir, { days: 90, dryRun: false, now })
  assert.equal(live.pruned.length, 2)
  assert.equal(live.pruned.find((l) => l.id === oldRule.id).retiredReason, 'stale')
  assert.equal(live.pruned.find((l) => l.id === deadRule.id).retiredReason, 'dead-scope')

  // Promoting removes the lesson from candidates and matchLessons
  const skillCand = cand.find((c) => c.recommendedTarget === 'skill')
  const promoted = lessons.promoteLesson(repo.dir, { id: skillCand.id, to: 'skill', target: '.agents/skills/edge-suite/SKILL.md', now })
  assert.equal(promoted.status, 'promoted')
  assert.equal(promoted.promotedTo.kind, 'skill')
  assert.equal(lessons.candidates(repo.dir).candidates.length, 1)
  assert.equal(lessons.matchLessons(repo.dir, { paths: ['src/live.js'] }).length, 1)
})

test('S7 R10: record --job adds one hit per distinct job; skill at two jobs, rule at three', (t) => {
  const repo = makeRepo(t)
  const rec = (job, rule = 'Check null before use') => cli(repo.dir, ['record', '--rule', rule, '--scope', 'src/a.js', '--job', job])
  assert.equal(rec('run:run-a').status, 0)
  rec('run:run-a')
  assert.equal(lessons.readLessons(repo.dir)[0].hits, 1, 'the same job again adds nothing')
  assert.deepEqual(cli(repo.dir, ['candidates']).json, { candidates: [], unidentified: [] })
  rec('task:t-1@s-1')
  let c = cli(repo.dir, ['candidates']).json
  assert.equal(c.candidates.length, 1)
  assert.equal(c.candidates[0].recommendedTarget, 'skill')
  rec('task:t-1@s-2')
  c = cli(repo.dir, ['candidates']).json
  assert.equal(c.candidates[0].recommendedTarget, 'agents')
})

test('S12 R12: an entry with no job identity stays active and is injected, but is never proposed, and is listed apart', (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 3; i++) cli(repo.dir, ['record', '--rule', 'No identity rule', '--scope', 'src/a.js'])
  const row = lessons.readLessons(repo.dir)[0]
  assert.equal(row.hits, 3)
  assert.equal(row.status, 'active')
  assert.equal(lessons.matchLessons(repo.dir, { paths: ['src/a.js'] }).length, 1)
  const c = cli(repo.dir, ['candidates']).json
  assert.deepEqual(c.candidates, [])
  assert.equal(c.unidentified.length, 1)
  assert.equal(c.unidentified[0].id, row.id)
  assert.equal(c.unidentified[0].recommendedTarget, undefined, 'an unidentified entry has no recommended destination')
})

test('R10 R12: old calls without job mixed with one job do not reach two known jobs', (t) => {
  const repo = makeRepo(t)
  cli(repo.dir, ['record', '--rule', 'Mixed rule', '--scope', 'src/a.js'])
  cli(repo.dir, ['record', '--rule', 'Mixed rule', '--scope', 'src/a.js'])
  cli(repo.dir, ['record', '--rule', 'Mixed rule', '--scope', 'src/a.js', '--job', 'run:run-a'])
  const c = cli(repo.dir, ['candidates']).json
  assert.deepEqual(c.candidates, [])
  assert.equal(c.unidentified.length, 1)
})

test('S8 R11: three tasks of one run are one job; a single job keeps a validated rule and proposes nothing', (t) => {
  const repo = makeRepo(t)
  for (const task of ['task-a', 'task-b', 'task-c']) {
    lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', cause: 'swarm-fix', evidence: ['run:run-a', `task:${task}`] }, { now: BASE + task.charCodeAt(5) })
  }
  const c = cli(repo.dir, ['ingest']).json.cases
  assert.equal(c.length, 1)
  assert.deepEqual(c[0].jobs, ['run:run-a'])
  assert.equal(cli(repo.dir, ['ingest', '--keep', c[0].id]).status, 0)
  const row = lessons.readLessons(repo.dir)[0]
  assert.equal(row.status, 'active')
  assert.deepEqual(row.jobs, ['run:run-a'])
  assert.deepEqual(cli(repo.dir, ['candidates']).json.candidates, [])
})

test('S7 R11: four attempts and two reviews of one delegate task in one session are one job; two sessions are two', (t) => {
  const repo = makeRepo(t)
  const base = { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', cause: 'verdict-fix' }
  for (let a = 1; a <= 4; a++) lessons.capturePending(repo.dir, { ...base, evidence: ['task:t-1', 'session:s-1', `attempt:${a}`] }, { now: BASE + a })
  for (const k of [1, 2]) lessons.capturePending(repo.dir, { ...base, evidence: ['task:t-1', 'session:s-1', `review:${k}`] }, { now: BASE + 10 + k })
  let cs = cli(repo.dir, ['ingest']).json.cases
  assert.equal(cs.length, 1)
  assert.deepEqual(cs[0].jobs, ['task:t-1@s-1'])
  lessons.capturePending(repo.dir, { ...base, evidence: ['task:t-1', 'session:s-2', 'attempt:1'] }, { now: BASE + 99 })
  cs = cli(repo.dir, ['ingest']).json.cases
  assert.deepEqual(cs[0].jobs.sort(), ['task:t-1@s-1', 'task:t-1@s-2'])
  cli(repo.dir, ['ingest', '--keep', cs[0].id])
  assert.equal(cli(repo.dir, ['candidates']).json.candidates.length, 1)
})

test('R12: a task with no session and no run is an unknown job and is not counted', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Orphan task rule', evidence: ['task:t-9', 'attempt:1'] }, { now: BASE })
  const [one] = cli(repo.dir, ['ingest']).json.cases
  assert.deepEqual(one.jobs, [])
  cli(repo.dir, ['ingest', '--keep', one.id])
  assert.equal(lessons.readLessons(repo.dir)[0].hits, 1)
  assert.deepEqual(cli(repo.dir, ['candidates']).json.candidates, [])
})

test('R10: the startup promotion notice appears with enough jobs, in both languages, and not with mentions without a job', (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 3; i++) lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'No identity rule', now: BASE + i })
  assert.doesNotMatch(lessons.startupNotice(repo.dir, { spanish: false }) || '', /ready to promote/)
  assert.doesNotMatch(lessons.startupNotice(repo.dir, { spanish: true }) || '', /para promover/)
  for (const j of ['run:run-a', 'run:run-b']) lessons.recordLesson(repo.dir, { scope: ['src/b.js'], rule: 'Identified rule', jobs: [j], now: BASE + 100 })
  assert.match(lessons.startupNotice(repo.dir, { spanish: false }), /1 lesson\(s\) ready to promote/)
  assert.match(lessons.startupNotice(repo.dir, { spanish: true }), /1 lección\(es\) lista\(s\) para promover \(aether-lessons candidates\)/)
})

test('R5 R10: record --case appends a rule event keyed by the pending mentions, then by the case and the recorded rule once none remain', (t) => {
  const repo = makeRepo(t)
  const rule = 'Missing null guard on config lookup'
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule, cause: 'swarm-fix', evidence: ['run:run-a'] }, { now: BASE })
  const [one] = cli(repo.dir, ['ingest']).json.cases
  assert.equal(cli(repo.dir, ['record', '--rule', rule, '--scope', 'src/a.js', '--case', one.id, '--job', 'run:run-a']).status, 0)
  const rows = lessons.readLessons(repo.dir)
  const ruleEvents = () => lessonCases.readCaseEvents(repo.dir).filter((e) => e.event === 'rule')
  const [{ at, v, ...first }] = ruleEvents()
  assert.equal(typeof at, 'string')
  assert.equal(v, 2)
  assert.deepEqual(first, { event: 'rule', case: one.id, keys: [lessonCases.causeKey({ scope: ['src/a.js'], rule })], lesson: rows[0].id })

  assert.equal(cli(repo.dir, ['ingest', '--keep', one.id]).status, 0)
  const other = 'Guard config lookups before use'
  assert.equal(cli(repo.dir, ['record', '--rule', other, '--scope', 'src/a.js', '--case', one.id]).status, 0)
  const second = ruleEvents()[1]
  // #392: the original wording stays tied to the reworded rule.
  assert.deepEqual(second.keys, [rule, other].map((text) => lessonCases.causeKey({ scope: ['src/a.js'], rule: text })))

  const bad = cli(repo.dir, ['record', '--rule', 'Unknown case rule', '--scope', 'src/a.js', '--case', 'cas-00000000'])
  assert.equal(bad.status, 1)
  assert.equal(lessons.readLessons(repo.dir).some((r) => r.rule === 'Unknown case rule'), false, 'an unknown case writes nothing')
})

test('R10: record --job refuses a value that is not a job identity and writes nothing', (t) => {
  const repo = makeRepo(t)
  const r = cli(repo.dir, ['record', '--rule', 'Bad job rule', '--scope', 'src/a.js', '--job', 'just-a-word'])
  assert.equal(r.status, 1)
  assert.match(r.stdout + r.stderr, /invalid --job/)
  assert.deepEqual(lessons.readLessons(repo.dir), [])
})

// ---------------------------------------------------------------------------
// C5: Settling the pending list and moving the ledger with the work (spec 061)
// ---------------------------------------------------------------------------

const copiesOf = (dir) => fs.readdirSync(path.dirname(lessons.pendingPath(dir))).filter((name) => name.endsWith('.work'))
const rulesOf = (dir) => lessons.readPending(dir).map((entry) => entry.rule)
const keepEvery = (ids) => ids.flatMap((id) => ['--keep', id])
const BASE = Date.parse('2026-12-14T10:00:00Z')
// Nine mentions of one defect in one run: one case (spec 066 R1).
function seedNine(repo, over = {}) {
  for (let k = 1; k <= 9; k++) {
    lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', cause: 'review-ruling', harness: 'claude', evidence: ['run:run-a', 'task:task-1', `review:${k}`, 'finding:1'], ...over }, { now: BASE + k * 60000 })
  }
}

// A linked worktree of repo on a new branch, removed with the test.
function linkedWorktree(t, repo, branch) {
  const dir = tempDir(t, 'aether-linked-')
  repo.git('worktree', 'add', '-q', dir, '-b', branch)
  return dir
}

test('R1: pending prints one finding per id, with the fields of the spec, and an empty list prints an empty array', (t) => {
  const repo = makeRepo(t)
  const empty = cli(repo.dir, ['pending'])
  assert.equal(empty.status, 0)
  assert.deepEqual(empty.json, { pending: [] })

  const at = Date.parse('2026-12-14T10:00:00.000Z')
  const line = { scope: ['src/a.js'], rule: 'Check null before use', cause: 'verdict-fix', evidence: ['task:t-1'], harness: 'claude' }
  lessons.capturePending(repo.dir, line, { now: at })
  lessons.capturePending(repo.dir, line, { now: at })
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Another rule', cause: 'review-ruling', harness: 'claude' }, { now: at + 1000 })

  const listed = cli(repo.dir, ['pending'])
  assert.equal(listed.status, 0, listed.stderr)
  assert.equal(listed.json.pending.length, 2, 'two lines with the same id are one finding')
  const [first, second] = listed.json.pending
  const expectedId = `pen-${crypto.createHash('sha1').update(`src/a.js\0check null before use\0${new Date(at).toISOString()}`).digest('hex').slice(0, 8)}`
  assert.equal(first.id, expectedId)
  assert.deepEqual(Object.keys(first).sort(), ['at', 'cause', 'evidence', 'harness', 'id', 'rule', 'scope'])
  assert.deepEqual(first.scope, ['src/a.js'])
  assert.deepEqual(first.evidence, ['task:t-1'])
  assert.equal(second.rule, 'Another rule')
  assert.match(second.id, /^pen-[0-9a-f]{8}$/)
})

test('R2: ingest --keep records the named finding, --drop removes it, and an unnamed finding stays in the list', (t) => {
  const repo = makeRepo(t)
  const base = Date.parse('2026-12-14T10:00:00Z')
  ;['Keep this rule', 'Drop this one', 'Leave this for later'].forEach((rule, i) => {
    lessons.capturePending(repo.dir, { scope: ['src/k.js'], rule, harness: 'claude' }, { now: base + i * 1000 })
  })
  const byRule = (rule) => cli(repo.dir, ['pending']).json.pending.find((f) => f.rule === rule).id

  const settled = cli(repo.dir, ['ingest', '--keep', byRule('Keep this rule'), '--drop', byRule('Drop this one')])
  assert.equal(settled.status, 0, settled.stderr)
  assert.equal(settled.json.ingested, 1)
  assert.equal(settled.json.dropped, 1)
  assert.equal(settled.json.remaining, 1)
  assert.deepEqual(lessons.readLessons(repo.dir).map((l) => l.rule), ['Keep this rule'])
  assert.deepEqual(rulesOf(repo.dir), ['Leave this for later'])
  assert.deepEqual(copiesOf(repo.dir), [])
})

test('R2: an unknown id exits 1, names the unknown ids and changes nothing', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Only finding' })
  const before = fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8')
  const r = cli(repo.dir, ['ingest', '--keep', 'pen-deadbeef', '--drop', 'pen-cafef00d'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /pen-deadbeef/)
  assert.match(r.stderr, /pen-cafef00d/)
  assert.equal(fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8'), before)
  assert.deepEqual(copiesOf(repo.dir), [])
  assert.deepEqual(lessons.readLessons(repo.dir), [])
})

test('R2: the same id under --keep and --drop, or a finding flag with --from, exits 2 with the usage', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Some finding' })
  const id = cli(repo.dir, ['pending']).json.pending[0].id
  const other = path.join(tempDir(t), 'other.jsonl')
  fs.writeFileSync(other, '')
  for (const args of [
    ['ingest', '--keep', id, '--drop', id],
    ['ingest', '--from', other, '--keep', id],
    ['ingest', '--from', other, '--drop', id],
  ]) {
    const r = cli(repo.dir, args)
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, /usage: aether-lessons/)
  }
  assert.equal(cli(repo.dir, ['pending']).json.pending.length, 1, 'the list is untouched')
})

test('R2: a repeated --keep names each finding, and each one is recorded', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Rule one' })
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Rule two' })
  const [one, two] = cli(repo.dir, ['pending']).json.pending.map((f) => f.id)
  const kept = cli(repo.dir, ['ingest', '--keep', one, '--keep', two])
  assert.equal(kept.status, 0, kept.stderr)
  assert.equal(kept.json.ingested, 2)
  assert.deepEqual(lessons.readLessons(repo.dir).map((l) => l.rule).sort(), ['Rule one', 'Rule two'])
})

test('R3: a line another session appends between the rename and the give-back survives', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'First finding' })
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Second finding' })
  const firstId = lessons.pendingFindings(repo.dir)[0].id
  lessons.ingestPending(repo.dir, {
    drop: [firstId],
    afterRename: () => lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Late finding' }),
  })
  assert.deepEqual(rulesOf(repo.dir).sort(), ['Late finding', 'Second finding'])
  assert.deepEqual(lessons.readLessons(repo.dir), [], 'the dropped finding is not recorded')
  assert.deepEqual(copiesOf(repo.dir), [])
})

test('R3: a private copy renamed more than 10 minutes ago is given back by pending and by ingest, and a younger copy is left alone', (t) => {
  const repo = makeRepo(t)
  const dir = path.dirname(lessons.pendingPath(repo.dir))
  fs.mkdirSync(dir, { recursive: true })
  const line = (rule) => JSON.stringify({ scope: ['*'], rule, cause: 'captured', evidence: [], harness: 'claude', at: '2026-12-14T10:00:00.000Z' }) + '\n'
  const old = Date.now() - 11 * 60 * 1000
  const young = Date.now() - 60 * 1000
  fs.writeFileSync(path.join(dir, `lessons-pending.jsonl.4242.${old}.work`), line('Old copy rule'))
  fs.writeFileSync(path.join(dir, `lessons-pending.jsonl.4243.${young}.work`), line('Young copy rule'))

  assert.deepEqual(cli(repo.dir, ['pending']).json.pending.map((f) => f.rule), ['Old copy rule'])
  assert.deepEqual(copiesOf(repo.dir), [`lessons-pending.jsonl.4243.${young}.work`])

  fs.writeFileSync(path.join(dir, `lessons-pending.jsonl.4244.${old}.work`), line('Second old copy rule'))
  const ids = cli(repo.dir, ['pending']).json.pending.map((f) => f.id)
  const settled = cli(repo.dir, ['ingest', ...keepEvery(ids)])
  assert.equal(settled.status, 0, settled.stderr)
  assert.deepEqual(lessons.readLessons(repo.dir).map((l) => l.rule).sort(), ['Old copy rule', 'Second old copy rule'])
  assert.deepEqual(copiesOf(repo.dir), [`lessons-pending.jsonl.4243.${young}.work`], 'the younger copy is not touched')
})

test('R3: ingest alone gives back an old private copy, both in its preview and when keeping by id', (t) => {
  const repo = makeRepo(t)
  const dir = path.dirname(lessons.pendingPath(repo.dir))
  fs.mkdirSync(dir, { recursive: true })
  const entry = (rule) => ({ scope: ['*'], rule, cause: 'captured', evidence: [], harness: 'claude', at: '2026-12-14T10:00:00.000Z' })
  const leave = (pid, rule) => fs.writeFileSync(path.join(dir, `lessons-pending.jsonl.${pid}.${Date.now() - 11 * 60 * 1000}.work`), JSON.stringify(entry(rule)) + '\n')

  leave(4245, 'Previewed old copy rule')
  const preview = cli(repo.dir, ['ingest'])
  assert.deepEqual(preview.json.cases.flatMap((c) => c.mentions.map((m) => m.rule)), ['Previewed old copy rule'])
  assert.deepEqual(copiesOf(repo.dir), [])

  leave(4246, 'Kept old copy rule')
  const kept = cli(repo.dir, ['ingest', '--keep', lessons.pendingId(entry('Kept old copy rule'))])
  assert.equal(kept.status, 0, kept.stderr)
  assert.deepEqual(lessons.readLessons(repo.dir).map((l) => l.rule), ['Kept old copy rule'])
  assert.deepEqual(copiesOf(repo.dir), [])
})

test('R3: the age of a copy comes from its rename instant, so an old list just renamed is not given back by a concurrent pending', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Held finding' })
  const longAgo = new Date(Date.now() - 3 * DAY_MS)
  fs.utimesSync(lessons.pendingPath(repo.dir), longAgo, longAgo)
  let during = null
  lessons.ingestPending(repo.dir, {
    keep: lessons.pendingFindings(repo.dir).map((f) => f.id),
    afterRename: () => {
      during = { copies: copiesOf(repo.dir).length, listed: lessons.listPending(repo.dir) }
    },
  })
  assert.deepEqual(during, { copies: 1, listed: [] })
  assert.deepEqual(lessons.readLessons(repo.dir).map((l) => [l.rule, l.hits]), [['Held finding', 1]])
  assert.deepEqual(copiesOf(repo.dir), [])
})

test('R3: after an ingest that keeps everything the list does not exist and no copy is left', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Keep me' })
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Keep me too' })
  const r = cli(repo.dir, ['ingest', ...keepEvery(lessons.pendingFindings(repo.dir).map((f) => f.id))])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.ingested, 2)
  assert.equal(fs.existsSync(lessons.pendingPath(repo.dir)), false)
  assert.deepEqual(copiesOf(repo.dir), [])
})

test('R4: from a linked worktree, record writes that worktree ledger and leaves the main checkout ledger alone', (t) => {
  const repo = makeRepo(t)
  const wt = linkedWorktree(t, repo, 'wt-record')
  const r = cli(wt, ['record', '--rule', 'Worktree-only rule', '--scope', 'src/w.js'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(lessons.readLessons(wt).map((l) => l.rule), ['Worktree-only rule'])
  assert.equal(fs.existsSync(lessons.lessonsPath(repo.dir)), false, 'the main checkout ledger is untouched')
})

test('R4: the pending list stays in the main checkout and is shared by every worktree', (t) => {
  const repo = makeRepo(t)
  const wt = linkedWorktree(t, repo, 'wt-shared')
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Shared finding' })
  const listed = cli(wt, ['pending'])
  assert.deepEqual(listed.json.pending.map((f) => f.rule), ['Shared finding'])
  const settled = cli(wt, ['ingest', '--keep', listed.json.pending[0].id])
  assert.equal(settled.status, 0, settled.stderr)
  assert.deepEqual(lessons.readLessons(wt).map((l) => l.rule), ['Shared finding'], 'the ledger is the worktree\'s')
  assert.deepEqual(lessons.readLessons(repo.dir), [])
  assert.equal(fs.existsSync(lessons.pendingPath(repo.dir)), false)
})

test('R4: a delegate launched from a linked worktree reads that worktree ledger', async (t) => {
  const repo = makeRepo(t)
  const wt = linkedWorktree(t, repo, 'wt-delegate')
  lessons.recordLesson(repo.dir, { scope: ['src/alpha.js'], rule: 'Main checkout alpha rule' })
  lessons.recordLesson(wt, { scope: ['src/alpha.js'], rule: 'Worktree alpha rule' })
  const deps = {
    dataDir: tempDir(t, 'data-r4-'),
    cwd: wt,
    now: () => 1_700_000_000_000,
    settings: NATIVE,
    newId: () => 'gen-r4',
    pickPair: async () => ({ pick: null, quota: [] }),
  }
  const begun = await delegateTask.begin({
    session: 's-r4',
    event: { subagent_type: 'general-purpose', description: 'alpha', prompt: 'AETHER-TASK: r4-hit\nAETHER-OWNS: src/alpha.js\nAETHER-TESTS: npm test\nDo alpha.' },
  }, deps)
  assert.ok(begun.args.prompt.includes('Worktree alpha rule'))
  assert.ok(!begun.args.prompt.includes('Main checkout alpha rule'))
})

test('R4: compiling a plan from an integration worktree reads the ledger of that worktree', (t) => {
  const repo = makeRepo(t)
  const wt = linkedWorktree(t, repo, 'integration')
  lessons.recordLesson(repo.dir, { scope: ['src/alpha.js'], rule: 'Main checkout compile rule' })
  lessons.recordLesson(wt, { scope: ['src/alpha.js'], rule: 'Integration worktree compile rule' })
  fs.mkdirSync(path.join(wt, 'specs', '001-demo'), { recursive: true })
  fs.writeFileSync(path.join(wt, 'specs', '001-demo', 'spec.md'), '# Demo\n- C1: ok\n')
  const planFile = path.join(wt, 'plan.md')
  fs.writeFileSync(planFile, plan([task(1, { owns: 'src/alpha.js' })]))
  const compiled = runBin(PLAN_BIN, ['compile', planFile], wt)
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
  const brief = fs.readFileSync(compiled.json.tasks['task-1'].brief, 'utf8')
  assert.ok(brief.includes('Integration worktree compile rule'))
  assert.ok(!brief.includes('Main checkout compile rule'))
})

test('R4: prune from a linked worktree checks the scopes against the files of that worktree', (t) => {
  const repo = makeRepo(t)
  const wt = linkedWorktree(t, repo, 'wt-prune')
  fs.mkdirSync(path.join(wt, 'src'), { recursive: true })
  fs.writeFileSync(path.join(wt, 'src', 'only-wt.js'), '// only in the worktree\n')
  const now = Date.now()
  lessons.recordLesson(wt, { scope: ['src/only-wt.js'], rule: 'Rule for the worktree file', now })
  lessons.recordLesson(wt, { scope: ['src/gone.js'], rule: 'Rule for a removed file', now })
  const pruned = cli(wt, ['prune'])
  assert.equal(pruned.status, 0, pruned.stderr)
  assert.deepEqual(pruned.json.pruned.map((l) => [l.rule, l.retiredReason]), [['Rule for a removed file', 'dead-scope']])
})

test('R6: the startup texts name aether-lessons pending in both languages and no longer name ingest', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Startup text rule' })
  const en = lessons.startupNotice(repo.dir, { spanish: false })
  const es = lessons.startupNotice(repo.dir, { spanish: true })
  assert.match(en, /\(aether-lessons pending\)/)
  assert.match(es, /\(aether-lessons pending\)/)
  assert.doesNotMatch(en + es, /aether-lessons ingest/)
  assert.match(es, /hallazgo\(s\) pendiente\(s\)/)
})

// ---------------------------------------------------------------------------
// Spec 066: cases, the preview of ingest, --keep and --drop by case, the case verbs and the startup count
// ---------------------------------------------------------------------------

test('S1 R2: ingest with no flag previews one case with nine sources and writes nothing to the ledger', (t) => {
  const repo = makeRepo(t)
  assert.deepEqual(cli(repo.dir, ['ingest']).json, { cases: [] })
  seedNine(repo)
  const r = cli(repo.dir, ['ingest'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.cases.length, 1)
  assert.deepEqual(Object.keys(r.json.cases[0]).sort(), ['cause', 'findings', 'id', 'jobs', 'mentions', 'scope'])
  assert.equal(r.json.cases[0].mentions.length, 9)
  assert.deepEqual(r.json.cases[0].jobs, ['run:run-a'])
  assert.deepEqual(lessons.readLessons(repo.dir), [])
  assert.equal(fs.existsSync(path.join(repo.dir, '.agents', 'lessons.jsonl')), false)
  assert.equal(cli(repo.dir, ['pending']).json.pending.length, 9, 'the list is untouched')
  const again = cli(repo.dir, ['ingest'])
  assert.deepEqual(again.json.cases.map((c) => c.id), r.json.cases.map((c) => c.id), 'a second pass is stable')
})

test('S1 R23: ingest --from previews the cases of that file and leaves the shared list and the ledger alone', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const copy = path.join(tempDir(t), 'copy.jsonl')
  fs.copyFileSync(lessons.pendingPath(repo.dir), copy)
  const before = fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8')
  const r = cli(repo.dir, ['ingest', '--from', copy])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.cases.length, 1)
  assert.equal(fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8'), before)
  assert.deepEqual(lessons.readLessons(repo.dir), [])
})

test('S4 R6: a raw case with no rule from the Lead leaves the memory unchanged', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  cli(repo.dir, ['ingest'])
  assert.deepEqual(lessons.readLessons(repo.dir), [])
  assert.deepEqual(cli(repo.dir, ['ingest']).json.cases[0].findings.length, 9)
})

test('R23: --keep of a case records one rule once, with the oldest ruling whole, and archives every mention', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const id = cli(repo.dir, ['ingest']).json.cases[0].id
  const r = cli(repo.dir, ['ingest', '--keep', id])
  assert.equal(r.status, 0, r.stderr)
  const rows = lessons.readLessons(repo.dir)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].rule, 'Missing null guard on config lookup')
  assert.equal(r.json.remaining, 0)
  assert.equal(fs.existsSync(lessons.pendingPath(repo.dir)), false)
  const archived = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-archive.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(archived.filter((a) => a.kind === 'finding' && a.reason === 'kept').length, 9)
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.rule, rows[0].id)
})

test('R23: --keep by pen id resolves to its case, and --drop of a case drops every finding and archives them', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error', cause: 'review-ruling' }, { now: BASE + 1e6 })
  const out = cli(repo.dir, ['ingest']).json.cases
  const nine = out.find((c) => c.findings.length === 9)
  const one = out.find((c) => c.findings.length === 1)
  const r = cli(repo.dir, ['ingest', '--keep', nine.findings[3], '--drop', one.id])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.ingested, 1, 'one case kept, not nine findings')
  assert.equal(r.json.created, 1)
  assert.equal(r.json.updated, 0)
  assert.equal(r.json.dropped, 1, 'one finding dropped')
  assert.equal(lessons.readLessons(repo.dir).length, 1)
  assert.equal(r.json.remaining, 0)
  const archive = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-archive.jsonl'), 'utf8')
  assert.match(archive, /"reason":"dropped"/)
})

test('R23: an incompatible selection exits 2 with the usage and no effect; an unknown id exits 1', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const c = cli(repo.dir, ['ingest']).json.cases[0]
  const before = fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8')
  for (const args of [
    ['ingest', '--keep', c.findings[0], '--drop', c.findings[1]],
    ['ingest', '--keep', c.id, '--drop', c.id],
    ['ingest', '--keep', c.id, '--drop', c.findings[0]],
  ]) {
    const r = cli(repo.dir, args)
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, /usage: aether-lessons/)
  }
  const unknown = cli(repo.dir, ['ingest', '--keep', 'cas-deadbeef'])
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /cas-deadbeef/)
  assert.equal(fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8'), before)
  assert.deepEqual(lessons.readLessons(repo.dir), [])
})

test('S3 R5: case merge joins paraphrases and case split separates them, and both survive another pass', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup' }, { now: BASE })
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'The config lookup has no null check' }, { now: BASE + 1000 })
  const two = cli(repo.dir, ['ingest']).json.cases
  assert.equal(two.length, 2)
  const m = cli(repo.dir, ['case', 'merge', two[0].id, two[1].id])
  assert.equal(m.status, 0, m.stderr)
  const merged = cli(repo.dir, ['ingest']).json.cases
  assert.equal(merged.length, 1)
  assert.deepEqual(cli(repo.dir, ['ingest']).json.cases.map((c) => c.id), merged.map((c) => c.id))
  assert.equal(cli(repo.dir, ['case', 'split', merged[0].findings[1]]).status, 0)
  assert.equal(cli(repo.dir, ['ingest']).json.cases.length, 2)
  assert.deepEqual(lessons.readLessons(repo.dir), [])
})

test('S5 R7: case link stores the issue of the Lead with no process and no network; the issue of a deferred finding is the same record', (t) => {
  const repo = makeRepo(t)
  const empty = tempDir(t, 'nopath-')
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Deferred problem', issue: 55 }, { now: BASE })
  const id = cli(repo.dir, ['ingest']).json.cases[0].id
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.issue, 55)
  const linked = cli(repo.dir, ['case', 'link', id, '--issue', 'https://github.com/o/r/issues/96'], { PATH: empty })
  assert.equal(linked.status, 0, linked.stderr)
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.issue, 96)
  assert.equal(cli(repo.dir, ['case', 'link', id, '--issue', '97'], { PATH: empty }).status, 0)
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.issue, 97)
  const lines = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-cases.jsonl'), 'utf8').trim().split('\n')
  assert.equal(lines.length, 2, 'the earlier link stays in the append-only file')
  assert.equal(cli(repo.dir, ['case', 'link', id, '--issue', 'nope']).status, 2)
  assert.equal(lessons.pendingFindings(repo.dir)[0].issue, 55)
  assert.equal(cli(repo.dir, ['pending']).json.pending[0].issue, undefined, 'pending does not print the issue')
})

test('S6 R8 R9: closing a corrected incident keeps the rule active and the incident closed; retire and promote leave the case state alone', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const id = cli(repo.dir, ['ingest']).json.cases[0].id
  cli(repo.dir, ['ingest', '--keep', id])
  const closed = cli(repo.dir, ['case', 'close', id])
  assert.equal(closed.status, 0, closed.stderr)
  const shown = cli(repo.dir, ['case', 'show', id]).json.case
  assert.equal(shown.incident, 'corrected')
  assert.ok(shown.rule)
  assert.equal(lessons.readLessons(repo.dir)[0].status, 'active')
  cli(repo.dir, ['retire', '--id', shown.rule])
  assert.deepEqual(cli(repo.dir, ['case', 'show', id]).json.case, shown)
  assert.equal(cli(repo.dir, ['case', 'close', id, '--as', 'dismissed']).status, 0)
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.incident, 'dismissed')
})

test('R18: the startup line counts cases, once, with the same text in both languages', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error' }, { now: BASE + 1e6 })
  const en = lessons.startupNotice(repo.dir, { spanish: false })
  const es = lessons.startupNotice(repo.dir, { spanish: true })
  assert.match(en, /2 pending ruling\(s\) in \.aether\/lessons-pending\.jsonl \(aether-lessons pending\)/)
  assert.match(es, /2 hallazgo\(s\) pendiente\(s\) en \.aether\/lessons-pending\.jsonl \(aether-lessons pending\)/)
  assert.equal(en.split('\n').length, 1)
})

const readArchive = (dir) => {
  const f = path.join(dir, '.aether', 'lessons-archive.jsonl')
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
}

test('S11 R17: retire keeps its effect, archives the previous row whole and restore puts it back exactly', (t) => {
  const repo = makeRepo(t)
  const { lesson } = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Check null before use', now: BASE })
  const before = JSON.parse(JSON.stringify(lessons.readLessons(repo.dir)[0]))
  const r = cli(repo.dir, ['retire', '--id', lesson.id, '--reason', 'covered'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(lessons.readLessons(repo.dir)[0].status, 'retired')
  const [entry] = readArchive(repo.dir).filter((a) => a.kind === 'lesson')
  assert.equal(entry.id, lesson.id)
  assert.equal(entry.reason, 'covered')
  assert.deepEqual(entry.before, before)
  const back = cli(repo.dir, ['restore', '--id', lesson.id])
  assert.equal(back.status, 0, back.stderr)
  assert.deepEqual(lessons.readLessons(repo.dir)[0], before)
  assert.ok(readArchive(repo.dir).some((a) => a.event === 'restore' && a.id === lesson.id))
})

test('S11 R17: prune archives each retired row with its reason, and a dry run archives nothing', (t) => {
  const repo = makeRepo(t)
  lessons.recordLesson(repo.dir, { scope: ['src/gone.js'], rule: 'Legacy deleted file rule', now: Date.now() })
  const dry = cli(repo.dir, ['prune', '--dry-run'])
  assert.equal(dry.status, 0, dry.stderr)
  assert.equal(readArchive(repo.dir).length, 0)
  const real = cli(repo.dir, ['prune'])
  assert.equal(real.status, 0, real.stderr)
  const [entry] = readArchive(repo.dir)
  assert.equal(entry.kind, 'lesson')
  assert.equal(entry.reason, 'dead-scope')
})

test('S11 R17: a duplicate the Lead retires is archived with its reason; a repeated record is not a purge and archives nothing', (t) => {
  const repo = makeRepo(t)
  const { lesson } = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Check null before use', now: BASE })
  lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'check  null before use', now: BASE + 1000 })
  assert.equal(lessons.readLessons(repo.dir).length, 1, 'the repeated record united into the one row')
  assert.deepEqual(readArchive(repo.dir), [], 'a repeated record archives nothing')
  const before = JSON.parse(JSON.stringify(lessons.readLessons(repo.dir)[0]))
  assert.equal(cli(repo.dir, ['retire', '--id', lesson.id, '--reason', 'duplicate']).status, 0)
  const dup = readArchive(repo.dir).filter((a) => a.kind === 'lesson' && a.reason === 'duplicate')
  assert.equal(dup.length, 1)
  assert.deepEqual(dup[0].before, before)
})

test('S11 R17: a finding dropped with ingest --drop is restored whole, and a second restore does not duplicate it', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const c = cli(repo.dir, ['ingest']).json.cases[0]
  const mention = c.mentions[2]
  assert.equal(cli(repo.dir, ['ingest', '--drop', c.id]).status, 0)
  assert.equal(cli(repo.dir, ['pending']).json.pending.length, 0)
  const back = cli(repo.dir, ['restore', '--id', mention.id])
  assert.equal(back.status, 0, back.stderr)
  const restored = cli(repo.dir, ['pending']).json.pending
  assert.equal(restored.length, 1)
  assert.deepEqual(restored[0], { at: mention.at, cause: mention.cause, evidence: mention.evidence, harness: mention.harness, id: mention.id, rule: mention.rule, scope: mention.scope })
  cli(repo.dir, ['restore', '--id', mention.id])
  assert.equal(cli(repo.dir, ['pending']).json.pending.length, 1)
})

test('R17: restoring an id the archive does not hold exits 1 and names it', (t) => {
  const repo = makeRepo(t)
  const r = cli(repo.dir, ['restore', '--id', 'les-deadbeef'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /les-deadbeef/)
  assert.equal(cli(repo.dir, ['restore']).status, 2)
})

test('R17: from a linked worktree, retire archives the row in the main checkout and restore puts it back in that worktree ledger', (t) => {
  const repo = makeRepo(t)
  const dir = linkedWorktree(t, repo, 'feat/restore-archive')
  const { lesson } = lessons.recordLesson(dir, { scope: ['src/a.js'], rule: 'Check null before use', now: BASE })
  const before = JSON.parse(JSON.stringify(lessons.readLessons(dir)[0]))
  assert.equal(cli(dir, ['retire', '--id', lesson.id, '--reason', 'stale']).status, 0)
  assert.equal(readArchive(repo.dir).filter((a) => a.kind === 'lesson').length, 1)
  assert.equal(readArchive(dir).length, 0, 'the linked worktree keeps no archive')
  assert.equal(cli(dir, ['restore', '--id', lesson.id]).status, 0)
  assert.deepEqual(lessons.readLessons(dir)[0], before)
  assert.ok(readArchive(repo.dir).some((a) => a.event === 'restore' && a.id === lesson.id))
})

test('R13: matchLessonsDetailed splits what entered the brief from what the limits left out; matchLessons is unchanged', (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 7; i++) lessons.recordLesson(repo.dir, { scope: ['*'], rule: `Global rule number ${i}`, now: BASE + i * 1000 })
  const d = lessons.matchLessonsDetailed(repo.dir, { paths: ['src/a.js'] })
  assert.equal(d.selected.length, 5)
  assert.equal(d.omitted.length, 2)
  assert.deepEqual(lessons.matchLessons(repo.dir, { paths: ['src/a.js'] }).map((l) => l.id), d.selected.map((l) => l.id))
  const tight = lessons.matchLessonsDetailed(repo.dir, { paths: ['src/a.js'], max: 10, maxChars: 300 })
  assert.equal(tight.selected.length + tight.omitted.length, 7)
  assert.ok(lessons.lessonsSection(tight.selected).length <= 300)
})

test('S9 S10 S14 R16: recurrences flags a rule delivered before the problem returned, and keeps omitted and without evidence apart', (t) => {
  const repo = makeRepo(t)
  const a = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', now: BASE }).lesson
  const b = lessons.recordLesson(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error', now: BASE }).lesson
  const c = lessons.recordLesson(repo.dir, { scope: ['src/c.js'], rule: 'Pin the cache key', now: BASE }).lesson
  const at = (ms) => new Date(BASE + ms).toISOString()
  delivery.recordDelivery(repo.dir, [
    { at: at(1000), job: 'run:run-a', task: 'task-1', lesson: a.id, state: 'delivered', via: 'swarm' },
    { at: at(1000), job: 'run:run-a', task: 'task-2', lesson: b.id, state: 'omitted', via: 'swarm' },
  ])
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', evidence: ['run:run-a', 'task:task-1'] }, { now: BASE + 5000 })
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error', evidence: ['run:run-a', 'task:task-2'] }, { now: BASE + 5000 })
  lessons.capturePending(repo.dir, { scope: ['src/c.js'], rule: 'Pin the cache key', evidence: ['run:run-a', 'task:task-3'] }, { now: BASE + 5000 })
  const r = cli(repo.dir, ['recurrences'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.json.recurrences.flagged.map((x) => x.lesson), [a.id])
  assert.deepEqual(r.json.recurrences.omitted.map((x) => x.lesson), [b.id])
  assert.deepEqual(r.json.recurrences.noEvidence.map((x) => x.lesson), [c.id])
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'lessons-pending.jsonl')), true, 'recurrences writes nothing')
})

test('S14: an observation older than the delivery does not flag the rule', (t) => {
  const repo = makeRepo(t)
  const a = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', now: BASE }).lesson
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', evidence: ['run:run-a', 'task:task-1'] }, { now: BASE + 1000 })
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE + 9000).toISOString(), job: 'run:run-a', task: 'task-1', lesson: a.id, state: 'delivered', via: 'swarm' }])
  const r = cli(repo.dir, ['recurrences']).json.recurrences
  assert.equal(r.flagged.length, 0)
  assert.equal(r.noEvidence.length, 1)
})

test('R16: a rule rewritten by the Lead and tied with record --case is flagged by its case', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', evidence: ['run:run-a', 'task:task-1'] }, { now: BASE + 5000 })
  const id = cli(repo.dir, ['ingest']).json.cases[0].id
  const rec = cli(repo.dir, ['record', '--rule', 'Always guard the config lookup', '--scope', 'src/a.js', '--job', 'run:run-a', '--case', id])
  assert.equal(rec.status, 0, rec.stderr)
  const lesson = lessons.readLessons(repo.dir)[0]
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE + 1000).toISOString(), job: 'run:run-a', task: 'task-1', lesson: lesson.id, state: 'delivered', via: 'swarm' }])
  assert.deepEqual(cli(repo.dir, ['recurrences']).json.recurrences.flagged.map((x) => x.lesson), [lesson.id])
})

for (const [name, withManual] of [
  ['merged kept case retains state and adds a later paraphrase to the same lesson', false],
  ['keeping a merged paraphrase credits the linked lesson before a wording match', true],
]) {
  test(name, (t) => {
    const repo = makeRepo(t)
    const rules = ['Missing null guard on config lookup', 'The config lookup has no null check']
    const scope = ['src/a.js']
    const key = (rule) => lessonCases.causeKey({ scope, rule })
    const [oldest, later] = rules.sort((a, b) => key(a).localeCompare(key(b)))
    const manual = withManual ? lessons.recordLesson(repo.dir, { scope, rule: later, now: BASE }).lesson : null
    rules.forEach((rule, i) => lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule, evidence: [`run:old-${i}`] }, { now: BASE + i * 1000 }))
    const two = cli(repo.dir, ['ingest']).json.cases
    assert.equal(cli(repo.dir, ['case', 'merge', two[0].id, two[1].id]).status, 0)
    const merged = cli(repo.dir, ['ingest']).json.cases[0]
    assert.equal(merged.id, `cas-${key(oldest)}`)
    assert.equal(cli(repo.dir, ['case', 'link', merged.id, '--issue', '96']).status, 0)
    assert.equal(cli(repo.dir, ['ingest', '--keep', merged.id]).status, 0)
    assert.equal(cli(repo.dir, ['case', 'close', merged.id]).status, 0)
    const lesson = lessons.readLessons(repo.dir).at(-1)
    assert.equal(lesson.rule, oldest)
    assert.notEqual(lesson.rule, later)
    lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: later, evidence: ['run:new'] }, { now: BASE + 5000 })
    assert.equal(cli(repo.dir, ['ingest']).json.cases[0].id, merged.id)
    const state = cli(repo.dir, ['case', 'show', merged.id]).json.case
    assert.equal(state.rule, lesson.id)
    assert.equal(state.issue, 96)
    assert.equal(state.incident, 'corrected')
    assert.equal(cli(repo.dir, ['ingest', '--keep', merged.id]).status, 0)
    const rows = lessons.readLessons(repo.dir)
    assert.deepEqual(rows.map((row) => row.id), manual ? [manual.id, lesson.id] : [lesson.id])
    if (manual) assert.deepEqual(rows[0], manual)
    assert.equal(rows.at(-1).hits, lesson.hits + 1)
  })
}

test('a keep whose linked lesson is not in this ledger takes a fresh id, never the other ledger\'s id', (t) => {
  const repo = makeRepo(t)
  const scope = ['src/a.js']
  const rule = 'Guard the config lookup'
  lessons.capturePending(repo.dir, { scope, rule, evidence: ['run:old'] }, { now: BASE })
  const id = cli(repo.dir, ['ingest']).json.cases[0].id
  lessonCases.appendCaseEvent(repo.dir, { event: 'rule', case: id, keys: [lessonCases.causeKey({ scope, rule })], lesson: 'les-elsewhere' })
  assert.equal(cli(repo.dir, ['ingest', '--keep', id]).status, 0)
  const rows = lessons.readLessons(repo.dir)
  assert.equal(rows.length, 1)
  assert.notEqual(rows[0].id, 'les-elsewhere')
  assert.equal(rows[0].rule, rule)
})

test('kept merged paraphrase is flagged after delivery', (t) => {
  const repo = makeRepo(t)
  const rules = ['Missing null guard on config lookup', 'The config lookup has no null check']
  rules.forEach((rule, i) => lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule, evidence: ['run:old'] }, { now: BASE + i * 1000 }))
  const two = cli(repo.dir, ['ingest']).json.cases
  assert.equal(cli(repo.dir, ['case', 'merge', two[0].id, two[1].id]).status, 0)
  const merged = cli(repo.dir, ['ingest']).json.cases[0]
  const later = merged.mentions[1].rule
  assert.equal(cli(repo.dir, ['ingest', '--keep', merged.id]).status, 0)
  const lesson = lessons.readLessons(repo.dir)[0]
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE + 3000).toISOString(), job: 'run:new', task: 'task-1', lesson: lesson.id, state: 'delivered', via: 'swarm' }])
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: later, evidence: ['run:new', 'task:task-1'] }, { now: BASE + 5000 })
  assert.deepEqual(cli(repo.dir, ['recurrences']).json.recurrences.flagged.map((x) => x.lesson), [lesson.id])
})

test('unidentified case kept twice gains one hit per call', (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 2; i++) {
    lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Guard the config lookup' }, { now: BASE + i * 1000 })
    const id = cli(repo.dir, ['ingest']).json.cases[0].id
    assert.equal(cli(repo.dir, ['ingest', '--keep', id]).status, 0)
    assert.equal(cli(repo.dir, ['case', 'close', id]).status, 0)
  }
  const rows = lessons.readLessons(repo.dir)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].hits, 2)
  assert.deepEqual(rows[0].jobs, [])
})
