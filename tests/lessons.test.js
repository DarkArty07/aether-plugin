'use strict'

// Spec 058: Universal learning & errors policy (.agents/lessons.jsonl, aether-lessons,
// surgical injection into delegates and swarm briefs, git-clean auto-capture & ingest,
// promotion ladder, stale/dead-scope pruning, and startup notice).

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, tempDir, makeRepo, compile } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const lessons = require('../plugins/aether/lib/lessons.js')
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
  const ingested = lessons.ingestPending(repo.dir)
  assert.equal(ingested.ingested, 3)
  assert.equal(ingested.created, 2)
  assert.equal(ingested.updated, 1)
  assert.equal(fs.existsSync(pFile), false)

  const all = lessons.readLessons(repo.dir)
  const duplicated = all.find((l) => l.rule === 'Missing null guard on config lookup')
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
  // Skill candidate (2 hits)
  for (let i = 0; i < 2; i++) lessons.recordLesson(repo.dir, { scope: ['src/live.js'], rule: 'Run edge suite before approving', now: now - 10 * DAY_MS })
  // Agents candidate (3 hits)
  for (let i = 0; i < 3; i++) lessons.recordLesson(repo.dir, { scope: ['src/live.js'], rule: 'Never mutate shared config in place', now: now - 5 * DAY_MS })
  // Old 1-hit lesson (> 90 days) -> stale
  const oldRule = lessons.recordLesson(repo.dir, { scope: ['src/live.js'], rule: 'Ancient 1-hit note', now: now - 95 * DAY_MS }).lesson
  // Non-wildcard dead-scope lesson (file never committed / removed) -> dead-scope
  const deadRule = lessons.recordLesson(repo.dir, { scope: ['src/deleted.js'], rule: 'Legacy deleted file rule', now: now - DAY_MS }).lesson
  // Also capture one pending ruling
  lessons.capturePending(repo.dir, { scope: ['src/live.js'], rule: 'Pending review note' }, { now })

  const cand = lessons.candidates(repo.dir)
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
  assert.match(enCtx, /Aether lessons: 1 pending ruling\(s\) in \.aether\/lessons-pending\.jsonl.*2 lesson\(s\) ready to promote/)

  let esOut = ''
  sessionStart.main({
    input: { hook_event_name: 'SessionStart', session_id: 's-c4-2', source: 'startup', agent_type: 'aether:lead' },
    env: { ...envBase, LANG: 'es_MX.UTF-8' },
    cwd: repo.dir,
    stdout: { write: (s) => { esOut += s } },
  })
  assert.match(JSON.parse(esOut).hookSpecificOutput.additionalContext, /Aether lessons: 1 hallazgo\(s\) pendiente\(s\).*2 lección\(es\) lista\(s\) para promover/)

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
  assert.equal(lessons.candidates(repo.dir).length, 1)
  assert.equal(lessons.matchLessons(repo.dir, { paths: ['src/live.js'] }).length, 1)
})
