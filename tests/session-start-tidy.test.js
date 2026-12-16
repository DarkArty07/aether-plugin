'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { SESSION_BIN, PLUGIN, tempDir, makeRepo } = require('./helpers.js')
const { PART_LIMIT, main } = require('../plugins/aether/lib/session-start.js')
const { recordAutoRun } = require('../plugins/aether/lib/skill-registry.js')

const put = (file, text = 'x\n') => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
function world(t) {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-data-')
  const configDir = tempDir(t, 'aether-config-')
  const home = tempDir(t, 'aether-home-')
  // No background search in these runs: the one that is tested spawns through a stub (see the test of spec 060 R1 below).
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: data, CLAUDE_CONFIG_DIR: configDir, HOME: home, LANG: 'en_US.UTF-8', AETHER_AUTO_SKILLS: '0' }
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'CLAUDE_ENV_FILE']) delete env[key]
  const start = (source, agent = 'aether:lead', dir = repo.dir) => {
    const input = { hook_event_name: 'SessionStart', session_id: 's1', source, ...(agent ? { agent_type: agent } : {}) }
    const r = spawnSync(process.execPath, [SESSION_BIN], { cwd: dir, input: JSON.stringify(input), encoding: 'utf8', env })
    return { status: r.status, stdout: r.stdout, out: r.stdout ? JSON.parse(r.stdout) : null }
  }
  return { repo, data, home, configDir, start }
}

test('a project with leftovers of the old CLI and a CLAUDE.md that does not import AGENTS.md gets a short notice that names aether:tidy (C13, H4 scenario 27)', (t) => {
  const w = world(t)
  put(path.join(w.repo.dir, 'AGENTS.md'), 'map\n')
  put(path.join(w.repo.dir, 'CLAUDE.md'), 'claude only\n')
  put(path.join(w.repo.dir, '.aether', 'aether.db'))
  put(path.join(w.repo.dir, '.aether', 'project.toml'))
  const { status, out } = w.start('startup')
  assert.equal(status, 0)
  const context = out.hookSpecificOutput.additionalContext
  assert.ok(context.includes('Tidy: CLAUDE.md does not import AGENTS.md.'))
  assert.ok(context.includes('Tidy: leftovers of the old aether CLI in .aether/: 2.'))
  assert.ok(context.includes('Run aether:tidy to order this'))
  assert.ok(!out.systemMessage.includes('Tidy:'), 'the person sees the continuity notice, not this one')
  assert.equal(w.start('clear').out.hookSpecificOutput.additionalContext.includes('Run aether:tidy'), true)
  assert.equal(w.start('compact').out.hookSpecificOutput.additionalContext.includes('Run aether:tidy'), false)
})

test('the cleanup notice names what it removed, with no "and N more" when three or fewer go (R13)', (t) => {
  const w = world(t)
  const stale = path.join(w.repo.dir, '.aether', 'tmp', 'only.md')
  put(stale)
  const old = new Date(Date.now() - 48 * 3600 * 1000)
  fs.utimesSync(stale, old, old)
  const { status, out } = w.start('startup')
  assert.equal(status, 0)
  assert.equal(fs.existsSync(stale), false)
  const context = out.hookSpecificOutput.additionalContext
  assert.ok(context.includes('Aether cleaned 1 old item(s) of .aether/: .aether/tmp/only.md.'), context.slice(0, 500))
  assert.ok(!context.includes('and 1 more') && !context.includes('more.'), 'no "and N more" suffix with a single removal')
})

test('a tidy project gets no notice (R36)', (t) => {
  const w = world(t)
  put(path.join(w.repo.dir, 'AGENTS.md'), 'map\n')
  put(path.join(w.repo.dir, 'CLAUDE.md'), '@AGENTS.md\n')
  assert.ok(!w.start('startup').out.hookSpecificOutput.additionalContext.includes('Tidy:'))
})

test('a skill the Lead created more than 30 days ago that no task received is named, with the proposal to remove it, and is not removed (R33, A9, H3 scenario 25)', (t) => {
  const w = world(t)
  const dir = path.join(w.repo.dir, '.agents', 'skills', 'old-method')
  put(path.join(dir, 'SKILL.md'), '---\nname: old-method\ndescription: d\n---\nrules\n')
  put(path.join(w.data, 'skills', 'created.jsonl'), JSON.stringify({ time: Date.now() - 40 * 86400000, session: 'x', repo: w.repo.dir, name: 'old-method', path: dir, type: 'project' }) + '\n')
  const context = w.start('startup').out.hookSpecificOutput.additionalContext
  assert.ok(context.includes("Skills nobody used in 30 days: old-method. Consider removing them, with the owner's yes (aether:skills)."))
  assert.equal(fs.existsSync(path.join(dir, 'SKILL.md')), true)
})

test('a Lead started in a linked worktree reads the disorder of that worktree, not of the main checkout (R36)', (t) => {
  const w = world(t)
  put(path.join(w.repo.dir, 'AGENTS.md'), 'map\n')
  put(path.join(w.repo.dir, 'CLAUDE.md'), 'claude only\n')
  const linked = path.join(tempDir(t, 'aether-linked-'), 'copy')
  w.repo.git('worktree', 'add', '-q', '-b', 'feature/tidy', linked)
  put(path.join(linked, 'AGENTS.md'), 'map\n')
  put(path.join(linked, 'CLAUDE.md'), '@AGENTS.md\n')
  const { status, stdout, out } = w.start('startup', 'aether:lead', linked)
  assert.equal(status, 0)
  assert.ok(out.hookSpecificOutput.additionalContext.includes('Aether mode is active.'))
  assert.ok(!stdout.includes('Tidy:'), 'the main checkout is untidy, the working copy is not')
})

test('a Lead started in an untidy linked worktree gets its notice even when the main checkout is tidy (R36)', (t) => {
  const w = world(t)
  put(path.join(w.repo.dir, 'AGENTS.md'), 'map\n')
  put(path.join(w.repo.dir, 'CLAUDE.md'), '@AGENTS.md\n')
  const linked = path.join(tempDir(t, 'aether-linked-'), 'copy')
  w.repo.git('worktree', 'add', '-q', '-b', 'feature/untidy', linked)
  put(path.join(linked, 'AGENTS.md'), 'map\n')
  put(path.join(linked, 'CLAUDE.md'), 'claude only\n')
  const context = w.start('startup', 'aether:lead', linked).out.hookSpecificOutput.additionalContext
  assert.ok(context.includes('Tidy: CLAUDE.md does not import AGENTS.md.'))
})

test('the notices stay within the limit and never push out the continuity notice (R36, R7)', (t) => {
  const w = world(t)
  for (let i = 0; i < 40; i++) put(path.join(w.repo.dir, '.aether', `old-${i}.lock`))
  const { stdout, out } = w.start('startup')
  assert.ok(stdout.length <= PART_LIMIT, `${stdout.length} characters`)
  assert.ok(out.systemMessage.includes('No earlier session in this project.'))
})

test('oversized optional notices are trimmed before the continuity notice (R36, R7)', (t) => {
  const w = world(t)
  const store = require('../plugins/aether/lib/continuity-store.js')
  const dir = store.continuityDir({ cwd: w.repo.dir, env: { CLAUDE_CONFIG_DIR: w.configDir }, home: w.home })
  store.writeNote(dir, {
    session: 'previous-session', branch: 'main', commit: w.repo.git('rev-parse', 'HEAD'),
    updatedAt: Date.now() - 3600000, lastMessage: 'Continue the migration',
    process: { pid: 99999999, start: 1 }, cut: { at: Date.now() - 1000, reason: 'rate_limit' }, closed: null,
  })
  const runFile = path.join(w.repo.dir, '.aether', 'autonomy', 'auto-test', 'run.json')
  const reset = 'Nov 07 2998 12:00:00 GMT'
  const run = {
    // The run is the starting session's own ('s1' is the id world().start gives the hook): only its owner gets the run note (spec 041 R10).
    id: 'auto-test', session: 's1', started: new Date().toISOString(), ended: null,
    ceilings: { hours: 8, usd: 50 }, spend: [],
    quotaPauses: [{ resetsAt: reset, resumeAt: '2999-01-01T00:00:00Z' }],
  }
  put(runFile, JSON.stringify(run))
  put(path.join(w.repo.dir, '.aether', 'aether.db'))
  const skillPath = path.join(w.repo.dir, '.agents', 'skills', 'idle')
  put(path.join(skillPath, 'SKILL.md'))
  put(path.join(w.data, 'skills', 'created.jsonl'), JSON.stringify({ time: Date.now() - 40 * 86400000, repo: w.repo.dir, name: 'idle', path: skillPath }) + '\n')

  const baseline = w.start('startup')
  assert.equal(baseline.status, 0)
  assert.ok(baseline.out.hookSpecificOutput.additionalContext.includes(`resets ${reset} and the run resumes`), 'the fixture produces the run note')
  assert.ok(baseline.out.hookSpecificOutput.additionalContext.includes('Continue the migration'), 'the fixture produces the continuity notice')
  const sections = baseline.out.hookSpecificOutput.additionalContext.split('\n\n')
  const tidy = sections.find((line) => line.startsWith('Tidy:'))
  const idle = sections.find((line) => line.startsWith('Skills nobody used in 30 days:'))
  assert.ok(tidy, 'the fixture produces a tidy notice')
  assert.ok(idle, 'the fixture produces an idle-skill notice')

  // Each notice occurs once in the JSON context, preceded by two escaped newlines. Pad the valid reset
  // date so the core payload fits by one character, but neither notice can fit alongside it.
  const jsonLength = (text) => JSON.stringify(`\n\n${text}`).length - 2
  const coreLength = baseline.stdout.length - jsonLength(tidy) - jsonLength(idle)
  const padding = PART_LIMIT - coreLength - 1
  assert.ok(padding > 0)
  run.quotaPauses[0].resetsAt = reset.replace(' 12:', `${' '.repeat(padding)} 12:`)
  assert.ok(Number.isFinite(Date.parse(run.quotaPauses[0].resetsAt)))
  const untrimmedLength = baseline.stdout.length + padding
  assert.ok(untrimmedLength > PART_LIMIT, `${untrimmedLength} characters before trimming`)
  assert.ok(untrimmedLength - jsonLength(idle) > PART_LIMIT, 'tidy alone also exceeds the limit')
  put(runFile, JSON.stringify(run))

  const { status, stdout, out } = w.start('startup')
  assert.equal(status, 0)
  const context = out.hookSpecificOutput.additionalContext
  for (const line of [
    'Last session (previous, branch main) stopped at: Continue the migration',
    'Since then: nothing changed in git. The branch moved from main to feature/x.',
    'The session was cut off (rate_limit): claude --resume previous-session',
  ]) {
    assert.ok(context.includes(line), `context keeps: ${line}; got ${JSON.stringify(context.slice(0, 500))}`)
    assert.ok(out.systemMessage.includes(line), `system message keeps: ${line}`)
  }
  assert.ok(context.includes(run.quotaPauses[0].resetsAt), 'the long run note is present')
  assert.ok(!context.includes('Tidy:'))
  assert.ok(!context.includes('Skills nobody used in 30 days:'))
  assert.ok(stdout.length <= PART_LIMIT, `${stdout.length} characters exceeds ${PART_LIMIT}`)
})

test('a session that is not the Lead prints nothing (R40)', (t) => {
  const w = world(t)
  put(path.join(w.repo.dir, '.aether', 'aether.db'))
  const r = w.start('startup', null)
  assert.deepEqual([r.status, r.stdout], [0, ''])
})

test('first Aether startup in a new project with practical topic signals emits the topic search notice in additionalContext (R13, R16, C6)', (t) => {
  const w = world(t)
  put(path.join(w.repo.dir, 'notebook.ipynb'), '{}\n')
  const { status, out } = w.start('startup')
  assert.equal(status, 0)
  assert.ok(out.hookSpecificOutput.additionalContext.includes('aether:skills'))
  assert.ok(out.hookSpecificOutput.additionalContext.includes('Machine Learning'))
  assert.ok(out.hookSpecificOutput.additionalContext.length <= PART_LIMIT)
  const reg = require('../plugins/aether/lib/skill-registry.js')
  const notices = reg.readNotices(w.data).filter((n) => n.kind === 'topic-search' && n.session === 's1' && n.repo === w.repo.dir)
  assert.ok(notices.some((n) => n.name === 'machine-learning'))
})

test('idle skills notice is recorded in notices.jsonl when idleLine fires (R16)', (t) => {
  const w = world(t)
  const dir = path.join(w.repo.dir, '.agents', 'skills', 'old-method')
  put(path.join(dir, 'SKILL.md'), '---\nname: old-method\ndescription: d\n---\nrules\n')
  put(path.join(w.data, 'skills', 'created.jsonl'), JSON.stringify({ time: Date.now() - 40 * 86400000, session: 'x', repo: w.repo.dir, name: 'old-method', path: dir, type: 'project' }) + '\n')
  const { status, out } = w.start('startup')
  assert.equal(status, 0)
  assert.ok(out.hookSpecificOutput.additionalContext.includes('Skills nobody used in 30 days: old-method'))
  const reg = require('../plugins/aether/lib/skill-registry.js')
  const notices = reg.readNotices(w.data).filter((n) => n.kind === 'idle-skills' && n.session === 's1' && n.repo === w.repo.dir)
  assert.deepEqual(notices.map((n) => n.name), ['old-method'])
})

test('oversized startup payload trims topic search notice before idle and tidy notices (R13, R16, R19)', (t) => {
  const w = world(t)
  put(path.join(w.repo.dir, 'notebook.ipynb'), '{}\n')
  put(path.join(w.repo.dir, 'AGENTS.md'), 'map\n')
  put(path.join(w.repo.dir, 'CLAUDE.md'), 'claude only\n')
  const dir = path.join(w.repo.dir, '.agents', 'skills', 'old-method')
  put(path.join(dir, 'SKILL.md'), '---\nname: old-method\ndescription: d\n---\nrules\n')
  put(path.join(w.data, 'skills', 'created.jsonl'), JSON.stringify({ time: Date.now() - 40 * 86400000, session: 'x', repo: w.repo.dir, name: 'old-method', path: dir, type: 'project' }) + '\n')

  const baseline = w.start('startup')
  assert.equal(baseline.status, 0)
  assert.ok(baseline.out.hookSpecificOutput.additionalContext.includes('aether:skills'), 'baseline has topic notice')
  assert.ok(baseline.out.hookSpecificOutput.additionalContext.includes('Skills nobody used in 30 days:'), 'baseline has idle notice')
  assert.ok(baseline.out.hookSpecificOutput.additionalContext.includes('Tidy:'), 'baseline has tidy notice')

  const topicNotice = baseline.out.hookSpecificOutput.additionalContext.split('\n\n').find((l) => l.includes('aether:skills'))
  const topicLen = JSON.stringify(`\n\n${topicNotice}`).length - 2
  // Grow the idle-skills notice so core + tidy + idle fits within PART_LIMIT, while adding topicNotice exceeds it.
  let remaining = PART_LIMIT - baseline.stdout.length + Math.floor(topicLen / 2)
  const createdLines = [fs.readFileSync(path.join(w.data, 'skills', 'created.jsonl'), 'utf8').trim()]
  let idx = 0
  while (remaining > 0) {
    idx += 1
    const chunk = Math.min(remaining, 180)
    const name = `pad-${String(idx).padStart(2, '0')}-${'x'.repeat(Math.max(1, chunk - 8))}`
    const padDir = path.join(w.repo.dir, '.agents', 'skills', name)
    put(path.join(padDir, 'SKILL.md'), `---\nname: ${name}\ndescription: d\n---\nrules\n`)
    createdLines.push(JSON.stringify({ time: Date.now() - 40 * 86400000, session: 'x', repo: w.repo.dir, name, path: padDir, type: 'project' }))
    remaining -= name.length + 2
  }
  fs.writeFileSync(path.join(w.data, 'skills', 'created.jsonl'), createdLines.join('\n') + '\n')

  // Clear continuity notes so the second run is also treated as the first session
  const store = require('../plugins/aether/lib/continuity-store.js')
  const cdir = store.continuityDir({ cwd: w.repo.dir, env: { CLAUDE_CONFIG_DIR: w.configDir }, home: w.home })
  fs.rmSync(cdir, { recursive: true, force: true })

  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: w.data, CLAUDE_CONFIG_DIR: w.configDir, HOME: w.home, LANG: 'en_US.UTF-8', AETHER_AUTO_SKILLS: '0' }
  const r = spawnSync(process.execPath, [SESSION_BIN], { cwd: w.repo.dir, input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's2', source: 'startup', agent_type: 'aether:lead' }), encoding: 'utf8', env })
  assert.equal(r.status, 0)
  const out = JSON.parse(r.stdout)
  assert.ok(r.stdout.length <= PART_LIMIT, `stdout length ${r.stdout.length} must be <= ${PART_LIMIT}`)
  assert.ok(!out.hookSpecificOutput.additionalContext.includes('visible signals of'), 'topic notice was trimmed first')
  assert.ok(out.hookSpecificOutput.additionalContext.includes('Skills nobody used in 30 days:'), 'idle notice is preserved')
  assert.ok(out.hookSpecificOutput.additionalContext.includes('Tidy:'), 'tidy notice is preserved')
  const reg = require('../plugins/aether/lib/skill-registry.js')
  assert.equal(reg.readNotices(w.data).filter((n) => n.kind === 'topic-search' && n.session === 's2').length, 0, 'trimmed topic-search is not recorded')
  assert.ok(reg.readNotices(w.data).filter((n) => n.kind === 'idle-skills' && n.session === 's2').length >= 1, 'kept idle-skills is recorded')
})

test('topic search notice does not fire on a later startup, or when .aether/runs or .aether/autonomy exists (R13)', (t) => {
  const w1 = world(t)
  put(path.join(w1.repo.dir, 'notebook.ipynb'), '{}\n')
  assert.ok(w1.start('startup').out.hookSpecificOutput.additionalContext.includes('visible signals of'))
  const later = w1.start('startup')
  assert.ok(!later.out.hookSpecificOutput.additionalContext.includes('visible signals of'), 'later startup does not emit topic notice')

  const w2 = world(t)
  put(path.join(w2.repo.dir, 'notebook.ipynb'), '{}\n')
  fs.mkdirSync(path.join(w2.repo.dir, '.aether', 'runs'), { recursive: true })
  assert.ok(!w2.start('startup').out.hookSpecificOutput.additionalContext.includes('visible signals of'), '.aether/runs suppresses topic notice')

  const w3 = world(t)
  put(path.join(w3.repo.dir, 'notebook.ipynb'), '{}\n')
  fs.mkdirSync(path.join(w3.repo.dir, '.aether', 'autonomy'), { recursive: true })
  assert.ok(!w3.start('startup').out.hookSpecificOutput.additionalContext.includes('visible signals of'), '.aether/autonomy suppresses topic notice')
})

test('session-start: launches background skill search on subsequent sessions too and emits one-line notice within PART_LIMIT', (t) => {
  const w = world(t)
  // A session after the first: the project already has its .aether/runs and an auto-run of an earlier session.
  fs.mkdirSync(path.join(w.repo.dir, '.aether', 'runs'), { recursive: true })
  recordAutoRun(w.data, {
    time: Date.now() - 60000,
    repo: w.repo.dir,
    project: w.repo.dir,
    trigger: 'startup',
    installed: [{ name: 'godot-ui-control', source: 'dev/pack', project: w.repo.dir, uninstallCmd: 'npx skills remove godot-ui-control' }],
    rejected: [{ name: 'unsafe-tool', source: 'dev/pack', reasons: ['unsafe'] }],
    errors: [],
  })
  const spawned = []
  const spawner = (cmd, args, opts) => {
    const child = { unref() { child.unrefed = true } }
    spawned.push({ cmd, args, opts, child })
    return child
  }
  const chunks = []
  const stdout = { write: (text) => chunks.push(text) }
  const input = { hook_event_name: 'SessionStart', session_id: 's2', source: 'startup', agent_type: 'aether:lead' }
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: w.data, CLAUDE_CONFIG_DIR: w.configDir, HOME: w.home, LANG: 'en_US.UTF-8' }
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'CLAUDE_ENV_FILE', 'AETHER_AUTO_SKILLS']) delete env[key]
  main({ input, env, cwd: w.repo.dir, stdout, spawner })

  assert.equal(spawned.length, 1, 'one background search for this startup')
  assert.deepEqual(spawned[0].args.slice(1), ['skills', 'auto', '--trigger', 'startup', '--session', 's2'])
  assert.equal(spawned[0].opts.detached, true)
  assert.equal(spawned[0].child.unrefed, true, 'the search is not waited for')

  const raw = chunks.join('')
  const out = JSON.parse(raw)
  const line = out.hookSpecificOutput.additionalContext.split('\n\n').find((section) => section.startsWith('Aether skills:'))
  assert.ok(line, out.hookSpecificOutput.additionalContext)
  assert.ok(line.includes('installed godot-ui-control'), line)
  assert.ok(line.includes('npx skills remove godot-ui-control'), line)
  assert.ok(line.includes('rejected unsafe-tool (unsafe)'), line)
  assert.ok(line.includes('a skill search started in the background.'), line)
  // The person sees the results of the last run; the launch is said to the Lead only (R10 «y/o»; the welcome line is the person's).
  const news = out.systemMessage.split('\n').find((text) => text.startsWith('Aether skills:'))
  assert.ok(news, out.systemMessage)
  assert.ok(news.includes('installed godot-ui-control') && news.includes('npx skills remove godot-ui-control'), news)
  assert.ok(news.includes('rejected unsafe-tool (unsafe)'), news)
  assert.ok(!news.includes('started in the background'), news)
  assert.ok(raw.length <= PART_LIMIT, `${raw.length} characters exceeds ${PART_LIMIT}`)
})

// Spec 060 finding 14: the line is bounded (a few names per group, the rest counted, one short reason each), so 80 long
// rejections fit and are told; a later start reports what is new and repeats nothing it already showed.
test('80 long rejections fit in the skill line, and a later start reports only the new run (spec 060 R10, finding 14)', (t) => {
  const w = world(t)
  fs.mkdirSync(path.join(w.repo.dir, '.aether', 'runs'), { recursive: true })
  const rejected = Array.from({ length: 80 }, (_, i) => ({ name: `unsafe-${i}`, source: 'dev/pack', reasons: ['r'.repeat(180)] }))
  recordAutoRun(w.data, { time: Date.now() - 120000, repo: w.repo.dir, project: w.repo.dir, trigger: 'startup', installed: [], rejected, errors: [] })
  const spawner = () => ({ unref() {} })
  const run = (session) => {
    const chunks = []
    const input = { hook_event_name: 'SessionStart', session_id: session, source: 'startup', agent_type: 'aether:lead' }
    const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: w.data, CLAUDE_CONFIG_DIR: w.configDir, HOME: w.home, LANG: 'en_US.UTF-8' }
    for (const key of ['LC_ALL', 'LC_MESSAGES', 'CLAUDE_ENV_FILE', 'AETHER_AUTO_SKILLS']) delete env[key]
    main({ input, env, cwd: w.repo.dir, stdout: { write: (text) => chunks.push(text) }, spawner })
    const raw = chunks.join('')
    assert.ok(raw.length <= PART_LIMIT, `${raw.length} characters exceeds ${PART_LIMIT}`)
    return JSON.parse(raw)
  }

  const first = run('s2')
  const line = first.hookSpecificOutput.additionalContext.split('\n\n').find((section) => section.startsWith('Aether skills:'))
  assert.ok(line, 'the line fits and is kept in the context')
  assert.ok(line.includes('rejected unsafe-0 (') && line.includes('(+75 more)'), line)
  assert.ok(first.systemMessage.includes('Aether skills:'), 'the person message keeps it too')

  // A new run after the first start: the second start names it, and does not repeat the 80 shown rejections.
  recordAutoRun(w.data, {
    time: Date.now(),
    repo: w.repo.dir,
    project: w.repo.dir,
    trigger: 'delegate',
    installed: [{ name: 'godot-ui-control', source: 'dev/pack', project: w.repo.dir, uninstallCmd: 'npx skills remove godot-ui-control' }],
    rejected: [],
    errors: [],
  })
  const second = run('s3')
  assert.ok(second.systemMessage.includes('installed godot-ui-control'), second.systemMessage)
  assert.equal(second.systemMessage.includes('unsafe-0'), false, 'the shown rejections are not repeated')
})

test('a skill line that still cannot fit is trimmed out of the context and the person message, the start stays within PART_LIMIT, and the next start moves on (spec 060 R10, finding 14)', (t) => {
  const w = world(t)
  fs.mkdirSync(path.join(w.repo.dir, '.aether', 'runs'), { recursive: true })
  // An install whose project path alone is longer than the whole limit: no bound on the names makes the line fit.
  const project = `/${'p'.repeat(PART_LIMIT + 500)}`
  recordAutoRun(w.data, { time: Date.now() - 60000, repo: w.repo.dir, project: w.repo.dir, trigger: 'startup', installed: [{ name: 'godot-ui-control', source: 'dev/pack', project, uninstallCmd: 'npx skills remove godot-ui-control' }], rejected: [], errors: [] })
  const spawner = () => ({ unref() {} })
  const run = (session) => {
    const chunks = []
    const input = { hook_event_name: 'SessionStart', session_id: session, source: 'startup', agent_type: 'aether:lead' }
    const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: w.data, CLAUDE_CONFIG_DIR: w.configDir, HOME: w.home, LANG: 'en_US.UTF-8' }
    for (const key of ['LC_ALL', 'LC_MESSAGES', 'CLAUDE_ENV_FILE', 'AETHER_AUTO_SKILLS']) delete env[key]
    main({ input, env, cwd: w.repo.dir, stdout: { write: (text) => chunks.push(text) }, spawner })
    const raw = chunks.join('')
    assert.ok(raw.length <= PART_LIMIT, `${raw.length} characters exceeds ${PART_LIMIT}`)
    return JSON.parse(raw)
  }

  const first = run('s2')
  assert.ok(!first.hookSpecificOutput.additionalContext.includes('Aether skills:'), 'the context drops the line first')
  assert.ok(!first.systemMessage.includes('Aether skills:'), 'the person message drops it too')
  assert.ok(first.systemMessage.includes('No earlier session in this project.'), 'the continuity notice is kept')
  // The cursor moves past the dropped run, so the backlog does not grow without end.
  const second = run('s3')
  assert.equal(second.systemMessage.includes('Aether skills:'), false, 'the dropped run is not carried to the next start')
})

test('a first startup whose background search launched drops the visible-signals notice and its topic record, and passes the session (spec 060 R10, finding 23)', (t) => {
  const w = world(t)
  put(path.join(w.repo.dir, 'notebook.ipynb'), '{}\n')
  // A spawner stub: the search is launched and nothing waits for it (no network, no model).
  const spawned = []
  const spawner = (cmd, args, opts) => {
    spawned.push({ args, opts })
    return { unref() {} }
  }
  const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: w.data, CLAUDE_CONFIG_DIR: w.configDir, HOME: w.home, LANG: 'en_US.UTF-8' }
  for (const key of ['LC_ALL', 'LC_MESSAGES', 'CLAUDE_ENV_FILE', 'AETHER_AUTO_SKILLS']) delete env[key]
  const chunks = []
  main({ input: { hook_event_name: 'SessionStart', session_id: 's1', source: 'startup', agent_type: 'aether:lead' }, env, cwd: w.repo.dir, stdout: { write: (text) => chunks.push(text) }, spawner })

  assert.equal(spawned.length, 1, 'the background search is launched once')
  const out = JSON.parse(chunks.join(''))
  const context = out.hookSpecificOutput.additionalContext
  assert.ok(context.includes('a skill search started in the background'), context)
  assert.equal(context.includes('visible signals of'), false, 'the manual search notice is not added when the search launched')
  const reg = require('../plugins/aether/lib/skill-registry.js')
  assert.equal(reg.readNotices(w.data).filter((n) => n.kind === 'topic-search').length, 0, 'no topic-search notice is recorded')
  assert.ok(spawned[0].args.join(' ').length > 0)
})

test('session-start: an install of an earlier run is named at the next start even after an empty delegate run, and not repeated after it is shown (spec 060 R10, finding 12)', (t) => {
  const w = world(t)
  fs.mkdirSync(path.join(w.repo.dir, '.aether', 'runs'), { recursive: true })
  recordAutoRun(w.data, {
    time: Date.now() - 120000,
    repo: w.repo.dir,
    project: w.repo.dir,
    trigger: 'startup',
    installed: [{ name: 'godot-ui-control', source: 'dev/pack', project: w.repo.dir, uninstallCmd: 'npx skills remove godot-ui-control' }],
    rejected: [],
    errors: [],
  })
  recordAutoRun(w.data, { time: Date.now() - 60000, repo: w.repo.dir, project: w.repo.dir, trigger: 'delegate', installed: [], rejected: [], errors: [] })
  const spawner = () => ({ unref() {} })
  const run = () => {
    const chunks = []
    const input = { hook_event_name: 'SessionStart', session_id: 's2', source: 'startup', agent_type: 'aether:lead' }
    const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: w.data, CLAUDE_CONFIG_DIR: w.configDir, HOME: w.home, LANG: 'en_US.UTF-8' }
    for (const key of ['LC_ALL', 'LC_MESSAGES', 'CLAUDE_ENV_FILE', 'AETHER_AUTO_SKILLS']) delete env[key]
    main({ input, env, cwd: w.repo.dir, stdout: { write: (text) => chunks.push(text) }, spawner })
    return JSON.parse(chunks.join(''))
  }
  const first = run()
  assert.ok(first.systemMessage.includes('installed godot-ui-control'), first.systemMessage)
  const second = run()
  assert.equal(second.systemMessage.includes('godot-ui-control'), false, 'the shown install is not repeated')
  assert.equal(second.hookSpecificOutput.additionalContext.includes('godot-ui-control'), false)
})

// Spec 060 finding 15: when the payload is too long, the recurring notices go before the skill line, which is the last to go
// (after the model notice). The cursor moves only when the line is in the payload, or when it cannot fit even alone.
const installedRun = (project) => ({
  time: Date.now() - 60000, repo: project, project, trigger: 'startup',
  installed: [{ name: 'godot-ui-control', source: 'dev/pack', project, uninstallCmd: 'npx skills remove godot-ui-control' }],
  rejected: [], errors: [],
})
// A run note with its reset date padded by `pad` spaces: the run note is in the context and no trim removes it, so it sizes the payload.
function writeRun(w, pad) {
  const reset = 'Nov 07 2998 12:00:00 GMT'
  put(path.join(w.repo.dir, '.aether', 'autonomy', 'auto-test', 'run.json'), JSON.stringify({
    id: 'auto-test', session: 's1', started: new Date().toISOString(), ended: null,
    ceilings: { hours: 8, usd: 50 }, spend: [],
    quotaPauses: [{ resetsAt: reset.replace(' GMT', `${' '.repeat(pad)} GMT`), resumeAt: '2999-01-01T00:00:00Z' }],
  }))
}
function startLead(w) {
  return (session) => {
    const chunks = []
    const input = { hook_event_name: 'SessionStart', session_id: session, source: 'startup', agent_type: 'aether:lead' }
    const env = { ...process.env, CLAUDE_PLUGIN_ROOT: PLUGIN, AETHER_DATA_DIR: w.data, CLAUDE_CONFIG_DIR: w.configDir, HOME: w.home, LANG: 'en_US.UTF-8' }
    for (const key of ['LC_ALL', 'LC_MESSAGES', 'CLAUDE_ENV_FILE', 'AETHER_AUTO_SKILLS']) delete env[key]
    main({ input, env, cwd: w.repo.dir, stdout: { write: (text) => chunks.push(text) }, spawner: () => ({ unref() {} }) })
    const raw = chunks.join('')
    assert.ok(raw.length <= PART_LIMIT, `${raw.length} characters exceeds ${PART_LIMIT}`)
    return { raw, out: JSON.parse(raw) }
  }
}

test('a long idle notice goes before the skill line, which stays and is not repeated at the next start (spec 060 R10, finding 15)', (t) => {
  const w = world(t)
  fs.mkdirSync(path.join(w.repo.dir, '.aether', 'runs'), { recursive: true })
  recordAutoRun(w.data, installedRun(w.repo.dir))
  // 150 idle skills with long names: one idle line of about 11000 characters, more than the whole limit.
  const created = []
  for (let i = 0; i < 150; i++) {
    const name = `idle-skill-${String(i).padStart(3, '0')}-${'x'.repeat(50)}`
    const dir = path.join(w.repo.dir, '.agents', 'skills', name)
    put(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: d\n---\nrules\n`)
    created.push(JSON.stringify({ time: Date.now() - 40 * 86400000, session: 'x', repo: w.repo.dir, name, path: dir, type: 'project' }))
  }
  put(path.join(w.data, 'skills', 'created.jsonl'), created.join('\n') + '\n')

  const start = startLead(w)
  const first = start('s2')
  const context = first.out.hookSpecificOutput.additionalContext
  assert.equal(context.includes('Skills nobody used in 30 days'), false, 'the idle notice is the one trimmed')
  assert.ok(context.includes('installed godot-ui-control'), 'the skill line stays in the context')
  assert.ok(first.out.systemMessage.includes('installed godot-ui-control'), 'and in the person message')

  const second = start('s3')
  assert.equal(second.out.systemMessage.includes('installed godot-ui-control'), false, 'the kept line is not repeated')
  assert.equal(second.out.hookSpecificOutput.additionalContext.includes('installed godot-ui-control'), false)
})

test('a skill line left out with the rest of the payload keeps the cursor, and the next start shows it (spec 060 R10, finding 15)', (t) => {
  // The measuring world gives the length of the payload with the line and no other padding.
  const measure = world(t)
  const w = world(t)
  for (const x of [measure, w]) {
    fs.mkdirSync(path.join(x.repo.dir, '.aether', 'runs'), { recursive: true })
    recordAutoRun(x.data, installedRun(x.repo.dir))
  }
  writeRun(measure, 0)
  const baseline = startLead(measure)('s1')
  assert.ok(baseline.out.hookSpecificOutput.additionalContext.includes('installed godot-ui-control'), 'the fixture shows the line when it fits')

  // The run note grows past the limit with the line in the payload, and the line alone fits: the line is left out.
  writeRun(w, PART_LIMIT - baseline.raw.length + 1)
  const first = startLead(w)('s1')
  assert.ok(first.out.hookSpecificOutput.additionalContext.includes('the run resumes'), 'the long run note stays')
  assert.equal(first.out.hookSpecificOutput.additionalContext.includes('installed godot-ui-control'), false)
  assert.equal(first.out.systemMessage.includes('installed godot-ui-control'), false)

  // The run note is short again: the next start shows the line, because the cursor did not move past it.
  writeRun(w, 0)
  const second = startLead(w)('s1')
  assert.ok(second.out.systemMessage.includes('installed godot-ui-control'), second.out.systemMessage)
})
