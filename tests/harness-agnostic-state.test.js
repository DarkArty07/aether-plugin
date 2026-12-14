'use strict'

// Spec 057: Harness-agnostic state standard (continuity in .aether/continuity/, shared ~/.aether/
// user state with lazy fallback, multi-harness transcript parsing & Agy plan approval, GEMINI.md check).

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { PLUGIN, tempDir, makeRepo } = require('./helpers.js')
const run = require('../plugins/aether/lib/run.js')
const continuityStore = require('../plugins/aether/lib/continuity-store.js')
const continuityHook = require('../plugins/aether/lib/continuity-hook.js')
const continuityNotice = require('../plugins/aether/lib/continuity-notice.js')
const sessionStart = require('../plugins/aether/lib/session-start.js')
const treeMap = require('../plugins/aether/lib/tree-map.js')
const treeClean = require('../plugins/aether/lib/tree-clean.js')
const treeCheck = require('../plugins/aether/lib/tree-check.js')
const exam = require('../plugins/aether/lib/exam.js')
const skillRules = require('../plugins/aether/lib/skill-rules.js')
const guard = require('../plugins/aether/lib/guard.js')
const autonomy = require('../plugins/aether/lib/autonomy.js')
const worktrees = require('../plugins/aether/lib/worktrees.js')
const report = require('../plugins/aether/lib/report.js')
const laneMarks = require('../plugins/aether/lib/lane-marks.js')
const { main: laneMain } = require('../plugins/aether/lib/lane-command.js')
const voice = require('../plugins/aether/lib/voice.js')
const { markSession } = require('../plugins/aether/lib/session.js')

const VOICE_BIN = path.join(PLUGIN, 'bin', 'aether-voice')
const EXAM_BIN = path.join(PLUGIN, 'bin', 'aether-exam')
const AUTONOMY_BIN = path.join(PLUGIN, 'bin', 'aether-autonomy')

function withEnv(patch, fn) {
  const prev = {}
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  try {
    return fn()
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

function writeProcTree(procRoot, entries) {
  for (const { pid, comm, ppid, start } of entries) {
    const dir = path.join(procRoot, String(pid))
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'stat'), [pid, `(${comm})`, 'S', ppid, ...Array(17).fill('0'), start, 0].join(' '))
  }
}

// ---------------------------------------------------------------------------
// C1: Project continuity in <mainRoot>/.aether/continuity/ & legacy fallback
// ---------------------------------------------------------------------------

test('C1: continuityDir resolves to <mainRoot>/.aether/continuity from root and worktree, openNote excludes it and stamps harness', (t) => {
  const repo = makeRepo(t)
  const wt = path.join(tempDir(t, 'wt-'), 'unit')
  repo.git('worktree', 'add', '-q', '-b', 'feat/c1', wt)
  const configDir = tempDir(t, 'claude-cfg-')

  const fromRoot = continuityStore.continuityDir({ cwd: repo.dir })
  const fromWt = continuityStore.continuityDir({ cwd: wt })
  assert.equal(fromRoot, path.join(fs.realpathSync(repo.dir), '.aether', 'continuity'))
  assert.equal(fromWt, fromRoot)

  const legacy = continuityStore.legacyContinuityDir({ cwd: repo.dir, env: { CLAUDE_CONFIG_DIR: configDir } })
  assert.ok(legacy.startsWith(configDir) && legacy.endsWith(path.join('memory', 'continuity')))

  const procRoot = tempDir(t, 'proc-')
  writeProcTree(procRoot, [
    { pid: 100, comm: 'agy', ppid: 1, start: 42 },
    { pid: 200, comm: 'bash', ppid: 100, start: 43 },
  ])
  const env = { AETHER_DATA_DIR: tempDir(t, 'data-'), CLAUDE_CONFIG_DIR: configDir, AGY_SESSION_ID: 'agy-1' }
  const opened = continuityHook.openNote(
    { cwd: wt, session_id: 's-c1', source: 'startup' },
    { env, now: 1_700_000_000_000, procRoot, from: 200 },
  )
  assert.equal(opened.harness, 'agy')
  assert.deepEqual(opened.process, { pid: 100, start: 42 })
  assert.equal(repo.git('status', '--short'), '')
  assert.ok(fs.readFileSync(path.join(repo.dir, '.git', 'info', 'exclude'), 'utf8').includes('.aether/'))
})

test('C1: harnessProcess, resumeCommand, merged notice, resume migration, and tree layout/clean recognize multi-harness continuity', (t) => {
  const procRoot = tempDir(t, 'proc-all-')
  writeProcTree(procRoot, [
    { pid: 10, comm: 'claude', ppid: 1, start: 11 },
    { pid: 20, comm: 'antigravity', ppid: 1, start: 22 },
    { pid: 30, comm: 'codex', ppid: 1, start: 33 },
    { pid: 31, comm: 'node', ppid: 30, start: 34 },
  ])
  assert.deepEqual(continuityStore.HARNESS_PROCESSES, {
    claude: ['claude'],
    agy: ['agy', 'antigravity'],
    codex: ['codex'],
  })
  assert.deepEqual(continuityStore.harnessProcess({ procRoot, from: 10 }), { pid: 10, start: 11, harness: 'claude' })
  assert.deepEqual(continuityStore.harnessProcess({ procRoot, from: 20 }), { pid: 20, start: 22, harness: 'agy' })
  assert.deepEqual(continuityStore.harnessProcess({ procRoot, from: 31 }), { pid: 30, start: 33, harness: 'codex' })

  assert.equal(continuityNotice.resumeCommand({ session: 's1' }), 'claude --resume s1')
  assert.equal(continuityNotice.resumeCommand({ session: 's2', harness: 'agy' }), 'agy --resume s2')
  assert.equal(continuityNotice.resumeCommand({ session: 's3', harness: 'codex' }), 'codex resume s3')

  const repo = makeRepo(t)
  const dir = continuityStore.continuityDir({ cwd: repo.dir })
  const legacyDir = tempDir(t, 'legacy-cont-')
  continuityStore.writeNote(legacyDir, {
    session: 'leg-1', branch: 'main', commit: 'a'.repeat(40), updatedAt: Date.now() - 2000,
    lastMessage: 'old', process: { pid: 999999, start: 1 }, closed: null, cut: null,
  })
  continuityStore.writeNote(dir, {
    session: 'leg-1', harness: 'codex', branch: 'main', commit: 'a'.repeat(40), updatedAt: Date.now() - 1000,
    lastMessage: 'newer codex note', process: { pid: 999999, start: 1 }, closed: null, cut: null,
  })
  const merged = continuityStore.readNotesMerged([dir, legacyDir])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].lastMessage, 'newer codex note')

  const shown = continuityNotice.notice({
    cwd: repo.dir, session: 'now', source: 'startup', dir, legacyDir,
    env: { LANG: 'en_US.UTF-8' }, procRoot,
  })
  assert.ok(shown.lines.some((l) => l.includes('codex resume leg-1')), shown.lines.join('\n'))

  // SessionStart resume migrates a note existing only in legacyDir into .aether/continuity and keeps git clean.
  const configDir = tempDir(t, 'claude-cfg-')
  const dataDir = tempDir(t, 'data-')
  const migLegacy = continuityStore.legacyContinuityDir({ cwd: repo.dir, env: { CLAUDE_CONFIG_DIR: configDir } })
  continuityStore.writeNote(migLegacy, {
    session: 'resumed-from-legacy', branch: 'main', commit: 'a'.repeat(40), updatedAt: Date.now() - 500,
    lastMessage: 'from claude memory', process: { pid: 10, start: 11 }, closed: { at: 1, reason: 'other' }, cut: null,
  })
  let stdout = ''
  sessionStart.main({
    input: { session_id: 'resumed-from-legacy', agent_type: 'aether:lead', cwd: repo.dir, source: 'resume' },
    env: { AETHER_DATA_DIR: dataDir, CLAUDE_CONFIG_DIR: configDir },
    cwd: repo.dir, procRoot, from: 10, stdout: { write: (s) => { stdout += s } },
  })
  assert.equal(stdout, '')
  const migrated = continuityStore.readNote(dir, 'resumed-from-legacy')
  assert.equal(migrated.lastMessage, 'from claude memory')
  assert.equal(migrated.closed, null)
  assert.equal(repo.git('status', '--short'), '')

  assert.ok(treeMap.LAYOUT_NAMES.has('continuity'))
  assert.ok(treeMap.LAYOUT.some((e) => e.path === 'continuity/'))
  const oldCont = path.join(repo.dir, '.aether', 'continuity', 'old.json')
  fs.mkdirSync(path.dirname(oldCont), { recursive: true })
  fs.writeFileSync(oldCont, '{}')
  const tenDaysAgo = new Date(Date.now() - 10 * 86400 * 1000)
  fs.utimesSync(oldCont, tenDaysAgo, tenDaysAgo)
  treeClean.cleanProject(repo.dir, { now: Date.now(), dataDir })
  assert.equal(fs.existsSync(oldCont), true)
})

// ---------------------------------------------------------------------------
// C2: Shared ~/.aether/ user state & lazy fallback
// ---------------------------------------------------------------------------

test('C2: currentHarness, sharedDir, and sharedReadDirs precedence and deduplication', (t) => {
  const home = tempDir(t, 'home-')
  const shared = tempDir(t, 'shared-')
  const data = tempDir(t, 'data-')

  assert.equal(run.currentHarness({}), 'claude')
  assert.equal(run.currentHarness({ ANTIGRAVITY_CLI_ALIAS: 'agy' }), 'agy')
  assert.equal(run.currentHarness({ AGY_SESSION_ID: 's1' }), 'agy')
  assert.equal(run.currentHarness({ GEMINI_CLI: '1' }), 'agy')
  assert.equal(run.currentHarness({ CODEX_SESSION_ID: 'c1' }), 'codex')
  assert.equal(run.currentHarness({ AETHER_HARNESS: 'Codex', AGY_SESSION_ID: 's1' }), 'codex')

  assert.equal(run.sharedDir({ HOME: home }), path.join(home, '.aether'))
  assert.equal(run.sharedDir({ HOME: home, AETHER_DATA_DIR: data }), data)
  assert.equal(run.sharedDir({ HOME: home, AETHER_DATA_DIR: data, AETHER_SHARED_DIR: shared }), shared)

  const dirs = run.sharedReadDirs({ HOME: home, AETHER_DATA_DIR: data, AETHER_SHARED_DIR: shared })
  assert.equal(dirs[0], shared)
  assert.ok(dirs.includes(data))
  assert.equal(new Set(dirs).size, dirs.length)
})

test('C2: exams, trusted authors, run records, and billing marks read lazily across shared + legacy dirs', async (t) => {
  const repo = makeRepo(t)
  fs.mkdirSync(path.join(repo.dir, 'specs', '001-demo'), { recursive: true })
  fs.writeFileSync(path.join(repo.dir, 'specs', '001-demo', 'spec.md'), '# Demo\n- C1: ok\n')
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'spec')

  const shared = tempDir(t, 'shared-')
  const legacyData = tempDir(t, 'legacy-data-')
  const srcExam = tempDir(t, 'exam-src-')
  fs.writeFileSync(path.join(srcExam, 'exam.json'), JSON.stringify({
    tests: [{ id: 'c1-ok', criterion: 'C1', command: 'test -f specs/001-demo/spec.md', files: [] }],
    notes: 'none',
  }))

  // Write exam only in legacyData, then read & run lazily with AETHER_SHARED_DIR pointing at empty shared dir
  exam.store(repo.dir, 'specs/001-demo', srcExam, { dataDir: legacyData })
  await withEnv({ AETHER_SHARED_DIR: shared, AETHER_DATA_DIR: legacyData }, () => {
    const resolved = exam.resolveExamDir(repo.dir, 'specs/001-demo')
    assert.ok(resolved.startsWith(legacyData), resolved)
    const listed = exam.list(repo.dir)
    assert.equal(listed.length, 1)
    assert.equal(listed[0].tests, 1)
    assert.deepEqual(exam.idsCheckout(repo.dir, 'specs/001-demo').tests.map((x) => x.id), ['c1-ok'])
    const ran = exam.runExam(repo.dir, 'specs/001-demo', { ref: 'HEAD' })
    assert.deepEqual([ran.passed, ran.failed], [1, 0])

    // Explicit dataDir isolates lookups from shared/legacy dirs.
    const isolated = tempDir(t, 'isolated-')
    assert.deepEqual(exam.list(repo.dir, { dataDir: isolated }), [])
  })

  // CLI aether-exam store without --data-dir lands under AETHER_SHARED_DIR
  const storeBin = spawnSync(process.execPath, [EXAM_BIN, 'store', 'specs/001-demo', '--from', srcExam], {
    cwd: repo.dir,
    encoding: 'utf8',
    env: { ...process.env, AETHER_SHARED_DIR: shared, AETHER_DATA_DIR: legacyData },
  })
  assert.equal(storeBin.status, 0, storeBin.stdout + storeBin.stderr)
  assert.ok(JSON.parse(storeBin.stdout).dir.startsWith(shared))

  // Trusted authors: legacy read + copy-on-write on trustAuthor + guard blocks direct Write to ~/.aether/skills/trusted.json
  const cfgDir = tempDir(t, 'cfg-')
  const folder = path.join(cfgDir, 'projects', '-p')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 's-trust.jsonl'), JSON.stringify({
    type: 'user', isSidechain: false, origin: { kind: 'human' }, timestamp: '2026-12-01T10:00:00Z',
    message: { role: 'user', content: 'confio en anthropics y en vercel-labs como autores' },
  }) + '\n')
  const legacyTrustedFile = skillRules.trustedFile(legacyData)
  fs.mkdirSync(path.dirname(legacyTrustedFile), { recursive: true })
  fs.writeFileSync(legacyTrustedFile, JSON.stringify({ authors: ['legacy-author'], log: [] }))

  const combined = skillRules.readTrusted(null, { AETHER_SHARED_DIR: shared, AETHER_DATA_DIR: legacyData })
  assert.deepEqual(combined, ['legacy-author'])
  withEnv({ AETHER_SHARED_DIR: shared, AETHER_DATA_DIR: legacyData }, () => {
    const added = autonomy.trustAuthor(null, { author: 'anthropics', quote: 'confio en anthropics', session: 's-trust' }, { configDir: cfgDir })
    assert.equal(added.ok, true)
    assert.deepEqual(added.authors, ['legacy-author', 'anthropics'])
  })
  assert.deepEqual(skillRules.readTrusted(shared), ['legacy-author', 'anthropics'])

  const home = tempDir(t, 'home-guard-')
  const guardDecision = guard.decide({
    hook_event_name: 'PreToolUse',
    session_id: 's-lead',
    agent_type: 'aether:lead',
    tool_name: 'Write',
    tool_input: { file_path: path.join(home, '.aether', 'skills', 'trusted.json') },
  }, { HOME: home, AETHER_DATA_DIR: legacyData })
  assert.ok(guardDecision && guardDecision.reason)
  assert.match(guardDecision.reason, /aether-autonomy trust/)

  // Run records: appendRecord stamps harness; abandonedRuns, lastRecordStatus, finalizedRecords read across sharedReadDirs
  const mainRoot = fs.realpathSync(repo.dir)
  withEnv({ AETHER_SHARED_DIR: shared, AETHER_DATA_DIR: legacyData, AGY_SESSION_ID: 'agy-rec' }, () => {
    const idShared = '20261201-110000-aa11'
    const idAbandoned = '20261201-103000-bb22'
    const idLegacy = '20261201-100000-cc33'
    run.appendRecord({ runId: idShared, repo: mainRoot, status: 'finalized', finalizedAt: '2026-12-01T11:00:00Z' })
    run.appendRecord({ runId: idAbandoned, repo: mainRoot, status: 'abandoned', sweptAt: '2026-12-01T10:30:00Z' }, legacyData)
    run.appendRecord({ runId: idLegacy, repo: mainRoot, status: 'finalized', finalizedAt: '2026-12-01T10:00:00Z' }, legacyData)
    const rows = fs.readFileSync(path.join(shared, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(rows[0].harness, 'agy')
    assert.equal(worktrees.lastRecordStatus(idLegacy), 'finalized')
    assert.equal(worktrees.hasRecordStatus(idShared, 'finalized'), true)
    const abandoned = autonomy.abandonedRuns(mainRoot)
    assert.equal(abandoned.size, 1)
    assert.equal(abandoned.has(idAbandoned), true)
    assert.deepEqual(report.finalizedRecords().map((r) => r.runId).sort(), [idLegacy, idShared])
  })

  // Billing marks: sessionStart reads across sharedReadDirs and lane billing-clear removes across all readDirs
  laneMarks.markBilling(legacyData, { harness: 'codex', message: 'Billing verification failed', now: Date.parse('2026-12-01T10:00:00Z') })
  const envBilling = {
    CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_SHARED_DIR: shared, AETHER_DATA_DIR: legacyData,
    CLAUDE_ENV_FILE: path.join(shared, 'env.sh'),
    CLAUDE_PLUGIN_OPTION_HARNESSES: 'codex', LANG: 'en_US.UTF-8',
  }
  const runStart = (sessionId) => {
    let out = ''
    sessionStart.main({
      input: { hook_event_name: 'SessionStart', session_id: sessionId, source: 'startup', agent_type: 'aether:lead' },
      env: envBilling, cwd: repo.dir, stdout: { write: (s) => { out += s } },
    })
    return JSON.parse(out)
  }
  const beforeClear = runStart('s-bill-1')
  assert.ok(beforeClear.systemMessage.includes('codex unpaid since 2026-12-01'))
  assert.ok(beforeClear.hookSpecificOutput.additionalContext.includes('codex unpaid since 2026-12-01'))

  let clearOut = ''
  await laneMain(['billing-clear', 'codex'], { cwd: repo.dir, env: envBilling, stdout: { write: (s) => { clearOut += s } } })
  assert.match(clearOut, /^codex: billing mark cleared/)
  const afterClear = runStart('s-bill-2')
  assert.ok(!afterClear.systemMessage.includes('unpaid'))
  assert.ok(!afterClear.hookSpecificOutput.additionalContext.includes('unpaid'))
})

// ---------------------------------------------------------------------------
// C3: Multi-harness transcript parsing (voice.js) & Agy plan approval (autonomy.js)
// ---------------------------------------------------------------------------

test('C3: voice parses Agy and Codex transcripts, locates them on disk, and aether-voice bin reads them', (t) => {
  const home = tempDir(t, 'home-voice-')
  const agySession = '11111111-2222-3333-4444-555555555555'
  const agyLogs = path.join(home, '.gemini', 'antigravity-cli', 'brain', agySession, '.system_generated', 'logs')
  fs.mkdirSync(agyLogs, { recursive: true })
  const agyLines = [
    JSON.stringify({ source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-01T10:00:00Z', content: '<ADDITIONAL_METADATA>meta</ADDITIONAL_METADATA><USER_REQUEST>Aprueba el plan universal.</USER_REQUEST>' }),
    JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:05Z', content: 'assistant plan text' }),
    JSON.stringify({ source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-01T10:01:00Z', content: '<USER_SETTINGS_CHANGE>x</USER_SETTINGS_CHANGE>Adelante trabaja solo.' }),
  ]
  const fullPath = path.join(agyLogs, 'transcript_full.jsonl')
  fs.writeFileSync(fullPath, agyLines.join('\n') + '\n')
  assert.equal(voice.detectTranscriptFormat(agyLines), 'agy')
  assert.equal(voice.extractAgyUserText('<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA><USER_REQUEST>hola</USER_REQUEST>'), 'hola')
  assert.equal(voice.extractAgyUserText('<USER_SETTINGS_CHANGE>y</USER_SETTINGS_CHANGE>mundo'), 'mundo')
  const agyMsgs = voice.ownerMessages(agyLines, { harness: 'auto' })
  assert.deepEqual(agyMsgs.map((m) => m.text), ['Aprueba el plan universal.', 'Adelante trabaja solo.'])
  assert.equal(voice.findAgyTranscript(agySession, { home }), fullPath)

  const codexSession = '019a-codex-sess'
  const codexDir = path.join(home, '.codex', 'sessions', '2026', '12', '01')
  fs.mkdirSync(codexDir, { recursive: true })
  const codexPath = path.join(codexDir, `rollout-2026-12-01-${codexSession}.jsonl`)
  const codexLines = [
    JSON.stringify({ type: 'response_item', timestamp: '2026-12-01T10:00:00Z', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Autorizo merge-main siempre' }] } }),
    JSON.stringify({ type: 'event_msg', timestamp: '2026-12-01T10:00:00Z', payload: { type: 'user_message', message: 'Autorizo merge-main siempre' } }),
  ]
  fs.writeFileSync(codexPath, codexLines.join('\n') + '\n')
  assert.equal(voice.detectTranscriptFormat(codexLines), 'codex')
  assert.deepEqual(voice.ownerMessages(codexLines).map((m) => m.text), ['Autorizo merge-main siempre'])
  assert.deepEqual(
    voice.codexOwnerMessages([
      JSON.stringify({ type: 'event_msg', timestamp: '2026-12-01T10:02:00Z', payload: { type: 'user_message', message: 'Fallback event_msg' } }),
    ]).map((m) => m.text),
    ['Fallback event_msg'],
  )
  assert.equal(voice.findCodexTranscript(codexSession, { home, env: {} }), codexPath)
  assert.equal(voice.findTranscript(agySession, { harness: 'agy', home, env: {} }), fullPath)
  assert.equal(voice.findTranscript(codexSession, { harness: 'auto', home, env: {} }), codexPath)

  const agyEnv = { ...process.env, HOME: home, AGY_SESSION_ID: agySession }
  delete agyEnv.AGY_APP_DATA_DIR
  const agyBin = spawnSync(process.execPath, [VOICE_BIN], {
    encoding: 'utf8',
    env: agyEnv,
  })
  assert.equal(agyBin.status, 0, agyBin.stderr)
  assert.ok(agyBin.stdout.includes(`# The owner's messages (session ${agySession})`))
  assert.ok(agyBin.stdout.includes('Aprueba el plan universal.') && agyBin.stdout.includes('Adelante trabaja solo.'))

  const codexEnv = { ...process.env, HOME: home }
  delete codexEnv.CODEX_HOME
  const codexBin = spawnSync(process.execPath, [VOICE_BIN, '--harness', 'codex', '--session', codexSession], {
    encoding: 'utf8',
    env: codexEnv,
  })
  assert.equal(codexBin.status, 0, codexBin.stderr)
  assert.ok(codexBin.stdout.includes('Autorizo merge-main siempre'))
})

test('C3: autonomy.start and grant verify Agy transcript, extract ceilings from exit_plan_mode, stamp harness, and reject stale plans', (t) => {
  const repo = makeRepo(t)
  const home = tempDir(t, 'home-agy-')
  const shared = tempDir(t, 'shared-agy-')
  const agySession = 'agy-plan-sess-1'
  const logs = path.join(home, '.gemini', 'antigravity-cli', 'brain', agySession, '.system_generated', 'logs')
  fs.mkdirSync(logs, { recursive: true })
  const tFile = path.join(logs, 'transcript_full.jsonl')

  const planMarkdown = '# Plan\n\n## Topes\n- Topes: 4 horas, US$ 25\n- Ruta: Spec and plan\n'
  const initialLines = [
    JSON.stringify({ source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-12-01T10:00:00.000Z', content: '<USER_REQUEST>trabaja por horas y autorizo push siempre</USER_REQUEST>' }),
    JSON.stringify({
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-12-01T10:00:10.000Z',
      tool_calls: [{ id: 'tc-1', name: 'exit_plan_mode', args: { plan: planMarkdown } }],
    }),
    JSON.stringify({ type: 'GENERIC', status: 'DONE', created_at: '2026-12-01T10:00:20.000Z', content: 'Plan mode is off. Proceed.' }),
  ]
  fs.writeFileSync(tFile, initialLines.join('\n') + '\n')

  markSession(shared, agySession, 1000, { repo: repo.dir, claude: null })
  const envAgy = { ...process.env, HOME: home, AETHER_SHARED_DIR: shared, AGY_SESSION_ID: agySession }

  // Grant via CLI verifies Agy transcript using AGY_SESSION_ID fallback and stamps harness: 'agy'
  const grantRes = spawnSync(process.execPath, [AUTONOMY_BIN, 'grant', '--class', 'push', '--quote', 'autorizo push siempre'], {
    cwd: repo.dir,
    encoding: 'utf8',
    env: envAgy,
  })
  assert.equal(grantRes.status, 0, grantRes.stdout + grantRes.stderr)
  assert.equal(autonomy.readGrants(repo.dir).grants[0].harness, 'agy')

  // First start extracts 4h / $25 ceilings from exit_plan_mode args and stamps harness: 'agy'
  withEnv({ HOME: home, AETHER_SHARED_DIR: shared, AGY_SESSION_ID: agySession }, () => {
    const first = autonomy.start(
      repo.dir,
      { quote: 'trabaja por horas', session: agySession },
      { dataDir: shared, now: Date.parse('2026-12-01T10:00:30.000Z') },
    )
    assert.equal(first.ok, true, first.reason)
    assert.equal(first.run.ceilings.hours, 4)
    assert.equal(first.run.ceilings.usd, 25)
    assert.equal(first.run.harness, 'agy')
  })

  autonomy.end(repo.dir, 'done', { now: Date.parse('2026-12-01T10:05:00.000Z') })

  // Stale Agy approval from before first run's startedAt is rejected
  withEnv({ HOME: home, AETHER_SHARED_DIR: shared, AGY_SESSION_ID: agySession }, () => {
    const stale = autonomy.start(
      repo.dir,
      { quote: 'trabaja por horas', session: agySession },
      { dataDir: shared, now: Date.parse('2026-12-01T10:06:00.000Z') },
    )
    assert.equal(stale.ok, false)
    assert.match(stale.reason, /plan mode/i)
  })

  // Second approval with JSON-stringified args.plan and newer timestamp succeeds
  fs.appendFileSync(tFile, [
    JSON.stringify({
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-12-01T10:07:00.000Z',
      tool_calls: [{ id: 'tc-2', name: 'exit_plan_mode', args: { plan: JSON.stringify('Topes: 6 horas, US$ 40') } }],
    }),
    JSON.stringify({ type: 'GENERIC', status: 'DONE', created_at: '2026-12-01T10:07:10.000Z', content: 'Plan mode is off. Execute.' }),
  ].join('\n') + '\n')

  withEnv({ HOME: home, AETHER_SHARED_DIR: shared, AGY_SESSION_ID: agySession }, () => {
    const second = autonomy.start(
      repo.dir,
      { quote: 'trabaja por horas', session: agySession },
      { dataDir: shared, now: Date.parse('2026-12-01T10:08:00.000Z') },
    )
    assert.equal(second.ok, true, second.reason)
    assert.equal(second.run.ceilings.hours, 6)
    assert.equal(second.run.ceilings.usd, 40)
  })
})

// ---------------------------------------------------------------------------
// C4: GEMINI.md import and length checks
// ---------------------------------------------------------------------------

test('C4: tree-check reports gemini-no-import and gemini-too-long in EN/ES and triggers on posttool for GEMINI.md', (t) => {
  const repo = makeRepo(t)
  const agents = path.join(repo.dir, 'AGENTS.md')
  const gemini = path.join(repo.dir, 'GEMINI.md')
  fs.writeFileSync(agents, '# Map\n')
  fs.writeFileSync(gemini, '```md\n@AGENTS.md\n```\n' + 'line\n'.repeat(202))

  const findings = treeCheck.checkProjectFiles(repo.dir)
  assert.deepEqual(findings.map((f) => [f.file, f.code]), [
    ['GEMINI.md', 'gemini-no-import'],
    ['GEMINI.md', 'gemini-too-long'],
  ])
  assert.match(treeCheck.findingText(findings[0], { spanish: false }), /GEMINI\.md does not import AGENTS\.md: add the line @AGENTS\.md/)
  assert.match(treeCheck.findingText(findings[0], { spanish: true }), /GEMINI\.md no importa a AGENTS\.md: agrega la línea @AGENTS\.md/)
  assert.match(treeCheck.findingText(findings[1], { spanish: false }), /GEMINI\.md has \d+ lines/)
  assert.match(treeCheck.findingText(findings[1], { spanish: true }), /GEMINI\.md tiene \d+ líneas/)

  const dataDir = tempDir(t, 'data-check-')
  const warn = treeCheck.posttool(
    { cwd: repo.dir, tool_name: 'Edit', tool_input: { file_path: gemini } },
    { dataDir, env: { LANG: 'en_US.UTF-8' } },
  )
  assert.equal(typeof warn, 'string')
  assert.match(warn, /GEMINI\.md does not import AGENTS\.md: add the line @AGENTS\.md/)

  fs.writeFileSync(gemini, '@AGENTS.md\nGemini notes.\n')
  assert.deepEqual(treeCheck.checkProjectFiles(repo.dir), [])
})
