'use strict'
// R18, R19, R21: automatic project-skill delivery to delegates and plan units (spec 045, task 10).
// A matching project skill reaches the delegate by itself and is recorded; a manual
// AETHER-SKILLS name keeps priority and stays strict; a skill installed without a commit
// in a linked worktree reaches a compile in another worktree.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { tempDir, makeRepo, writePlan, NO_LANES_CONFIG } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const delegate = require('../plugins/aether/lib/delegate-task.js')
const log = require('../plugins/aether/lib/delegate-log.js')
const reg = require('../plugins/aether/lib/skill-registry.js')
const { compile } = require('../plugins/aether/lib/plan-compile.js')
const sb = require('../plugins/aether/lib/skill-brief.js')
const { skillsLine } = require('../plugins/aether/lib/report.js')

const REPORT_BIN = path.join(__dirname, '..', 'plugins', 'aether', 'bin', 'aether-report')

const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const EXTERNAL = { lanes: true, harnesses: ['grok'], deadlines: { quotaMs: 1 } }
const GROK = { id: 'grok/grok-4.7@high', harness: 'grok', model: 'grok-4.7', effort: 'high', group: 'grok' }
const PXL_DESC = 'Use when working with pxl: writing or editing a .px.js animation or a GIF.'

function writeSkill(root, name, description, body = 3) {
  const dir = path.join(root, '.agents', 'skills', name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, 'SKILL.md'),
    ['---', `name: ${name}`, `description: ${description}`, '---', ...Array.from({ length: body }, (_, i) => `rule ${i + 1} of ${name}`)].join('\n') + '\n',
  )
  return dir
}

function world(t, { settings = NATIVE, pick = null } = {}) {
  const dataDir = tempDir(t, 'aether-data-')
  const cwd = tempDir(t, 'aether-cwd-')
  const home = tempDir(t, 'aether-home-')
  let n = 0
  const deps = { dataDir, cwd, home, now: () => 1000 + (n += 1), settings, newId: () => `gen-${n}`, pickPair: async () => ({ pick, quota: [] }) }
  return { dataDir, cwd, deps }
}

const call = (prompt) => ({ session: 's1', event: { subagent_type: 'general-purpose', description: 'd', prompt } })
const entries = (dataDir, id) => log.readEntries(dataDir, { task: id })
const uses = (dataDir) => {
  const file = path.join(dataDir, 'skills', 'uses.jsonl')
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

function runCompile(repoDir, markdown, { dataDir, home, session = 'sess-1' }) {
  let out = ''
  compile(writePlan(repoDir, markdown), ['--no-lanes'], {
    cwd: repoDir,
    stdout: { write(chunk) { out += chunk } },
    env: { HOME: home, AETHER_DATA_DIR: dataDir, CLAUDE_CODE_SESSION_ID: session, AETHER_LANES_CONFIG: NO_LANES_CONFIG },
  })
  return JSON.parse(out.trim().split('\n').pop())
}

test('R18: begin hands a matching project skill to the delegate by itself and records it', async (t) => {
  const w = world(t)
  writeSkill(w.cwd, 'pxl', PXL_DESC)
  const launched = await delegate.begin(call('AETHER-TASK: p1\nAETHER-OWNS: assets/brand/gifs/walk.px.js\nAdjust the walk cycle.'), w.deps)
  assert.ok(launched.args.prompt.includes('## Skills for this task') && launched.args.prompt.includes('### pxl'))
  assert.deepEqual(entries(w.dataDir, 'p1').find((e) => e.kind === 'launch').skills, ['pxl'])
  assert.deepEqual(uses(w.dataDir).map((u) => [u.kind, u.task, u.skills]), [['delegate', 'p1', ['pxl']]])
  assert.deepEqual(reg.readNotices(w.dataDir), [], 'no delegate-skill notice for a skill that was delivered')
})

test('R18: an unrelated task gets no skill and its call is unchanged', async (t) => {
  const w = world(t)
  writeSkill(w.cwd, 'pxl', PXL_DESC)
  const launched = await delegate.begin(call('Update the parser of JSON in src/json.js.'), w.deps)
  assert.equal(launched.args.prompt, undefined)
  assert.equal(entries(w.dataDir, 'gen-0').find((e) => e.kind === 'launch').skills, undefined)
  assert.deepEqual(uses(w.dataDir), [])
})

test('R18: more than 3 matches attach 3, in the deterministic order of the matcher', async (t) => {
  const w = world(t)
  for (const name of ['skill-a', 'skill-b', 'skill-c', 'skill-d']) writeSkill(w.cwd, name, 'Handle the economy and combat load')
  const launched = await delegate.begin(call('AETHER-TASK: p3\nReview the economy and combat report.'), w.deps)
  assert.deepEqual(entries(w.dataDir, 'p3').find((e) => e.kind === 'launch').skills, ['skill-a', 'skill-b', 'skill-c'])
  assert.ok(launched.args.prompt.includes('### skill-a') && launched.args.prompt.includes('### skill-c'))
  assert.equal(launched.args.prompt.includes('### skill-d'), false)
})

test('R18: the content reaches an external harness prompt too', async (t) => {
  const w = world(t, { settings: EXTERNAL, pick: GROK })
  writeSkill(w.cwd, 'pxl', PXL_DESC)
  const launched = await delegate.begin(call('AETHER-TASK: p4\nAETHER-OWNS: assets/brand/gifs/walk.px.js\nAdjust the walk cycle.'), w.deps)
  assert.ok(launched.external)
  const briefs = path.join(w.dataDir, 'delegates', 'briefs')
  const text = fs.readFileSync(path.join(briefs, fs.readdirSync(briefs)[0]), 'utf8')
  assert.ok(text.includes('## Skills for this task') && text.includes('### pxl'))
})

test('R21: an automatic skill with a corrupt SKILL.md or more than 500 lines is skipped and the launch goes on', async (t) => {
  const w = world(t)
  writeSkill(w.cwd, 'pxl', PXL_DESC)
  const corruptDir = path.join(w.cwd, '.agents', 'skills', 'walk-cycle')
  fs.mkdirSync(corruptDir, { recursive: true })
  fs.writeFileSync(path.join(corruptDir, 'SKILL.md'), '---\nname: walk-cycle\n---\nbody line\n')
  writeSkill(w.cwd, 'big-px', 'Files like .px.js are covered here.', 600)
  const launched = await delegate.begin(call('AETHER-TASK: p5\nAETHER-OWNS: assets/brand/gifs/walk.px.js\nAdjust the walk cycle.'), w.deps)
  assert.equal(launched.kind, 'first')
  assert.deepEqual(entries(w.dataDir, 'p5').find((e) => e.kind === 'launch').skills, ['pxl'])
  assert.ok(launched.args.prompt.includes('### pxl'))
  assert.equal(launched.args.prompt.includes('### walk-cycle'), false)
  assert.equal(launched.args.prompt.includes('### big-px'), false)
  assert.deepEqual(uses(w.dataDir).map((u) => [u.kind, u.task, u.skills]), [['delegate', 'p5', ['pxl']]])
})

test('R21: the 1,500-line total drops the skill that would exceed it, never aborts', async (t) => {
  const w = world(t)
  for (const name of ['big-a', 'big-b', 'big-c']) writeSkill(w.cwd, name, 'Handle the economy and combat load', 495)
  const launched = await delegate.begin(call('AETHER-TASK: p6\nReview the economy and combat report.'), w.deps)
  assert.equal(launched.kind, 'first')
  assert.deepEqual(entries(w.dataDir, 'p6').find((e) => e.kind === 'launch').skills, ['big-a', 'big-b'])
  assert.ok(launched.args.prompt.includes('### big-a') && launched.args.prompt.includes('### big-b'))
  assert.equal(launched.args.prompt.includes('### big-c'), false)
})

test('R21: a manual AETHER-SKILLS name keeps priority and automatic matches fill the free places', async (t) => {
  const w = world(t)
  writeSkill(w.cwd, 'erebus-ui', 'Use for the work.')
  writeSkill(w.cwd, 'pxl', PXL_DESC)
  const launched = await delegate.begin(call('AETHER-TASK: p7\nAETHER-SKILLS: erebus-ui\nAETHER-OWNS: assets/brand/gifs/walk.px.js\nAdjust the walk cycle.'), w.deps)
  assert.deepEqual(entries(w.dataDir, 'p7').find((e) => e.kind === 'launch').skills, ['erebus-ui', 'pxl'])
  assert.ok(launched.args.prompt.indexOf('### erebus-ui') < launched.args.prompt.indexOf('### pxl'))
})

test('R21: a manual skill that does not exist or is invalid is still rejected as today', async (t) => {
  const w = world(t)
  writeSkill(w.cwd, 'erebus-ui', 'Use for the work.')
  const badDir = path.join(w.cwd, '.agents', 'skills', 'bad-one')
  fs.mkdirSync(badDir, { recursive: true })
  fs.writeFileSync(path.join(badDir, 'SKILL.md'), '---\nname: other-name\n---\nbody\n')
  for (const name of ['a', 'b', 'c', 'd']) writeSkill(w.cwd, name, 'Use for the work.')
  const cases = [
    ['g1', 'ghost', 'skill "ghost" does not exist'],
    ['g2', 'bad-one', 'is invalid'],
    ['g3', 'a, b, c, d', 'too many skills: 4 (at most 3)'],
  ]
  for (const [id, skills, text] of cases) {
    const refused = await delegate.begin(call(`AETHER-TASK: ${id}\nAETHER-SKILLS: ${skills}\nDo the work.`), w.deps)
    assert.equal(refused.kind, 'refused', id)
    assert.ok(refused.args.prompt.startsWith(`Aether delegate task ${id} was not launched: `) && refused.args.prompt.includes(text) && refused.args.prompt.endsWith('Fix the AETHER-SKILLS line and call again.'), refused.args.prompt)
  }
  assert.deepEqual(uses(w.dataDir), [])
})

test("R19: compile hands the skills to a unit with no Skills: line and records the use", async (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-data-')
  const home = tempDir(t, 'aether-home-')
  writeSkill(repo.dir, 'pxl', PXL_DESC)
  const args = runCompile(repo.dir, plan([task(1, { owns: 'assets/brand/gifs/walk.px.js' }), task(2)]), { dataDir: data, home })
  const brief = fs.readFileSync(args.tasks['task-1'].brief, 'utf8')
  assert.ok(brief.includes('## Skills for this task') && brief.includes('### pxl'), brief.slice(0, 400))
  const plain = fs.readFileSync(args.tasks['task-2'].brief, 'utf8')
  assert.equal(plain.includes('## Skills for this task'), false)
  const lines = uses(data).filter((u) => u.kind === 'run')
  assert.equal(lines.length, 1)
  assert.deepEqual([lines[0].task, lines[0].skills], ['task-1', ['pxl']])
})

test('R21: compile skips a corrupt automatic skill that also matches, and records the use under the main root (minors 36, 38)', async (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-data-')
  const home = tempDir(t, 'aether-home-')
  writeSkill(repo.dir, 'pxl', PXL_DESC)
  const corrupt = writeSkill(repo.dir, 'px-long', `Files like .px.js are covered here. ${'padding '.repeat(200)}`)
  assert.ok(sb.checkSkillFile(corrupt).length > 0)
  const owns = ['assets/brand/gifs/walk.px.js']
  assert.deepEqual(sb.matchDelegateSkills(repo.dir, { owns }, { dataDir: data, home }), ['px-long', 'pxl'])
  const args = runCompile(repo.dir, plan([task(1, { owns: owns[0] }), task(2)]), { dataDir: data, home })
  const brief = fs.readFileSync(args.tasks['task-1'].brief, 'utf8')
  assert.ok(brief.includes('### pxl'), brief.slice(0, 400))
  assert.equal(brief.includes('### px-long'), false)
  const lines = uses(data).filter((u) => u.kind === 'run')
  assert.deepEqual(lines.map((u) => [u.task, u.skills, u.repo]), [['task-1', ['pxl'], fs.realpathSync(repo.dir)]])
})

test('R19: a skill installed without a commit in linked worktree A reaches a compile in integration worktree B, by match and by a Skills: line', async (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-data-')
  const home = tempDir(t, 'aether-home-')
  const base = tempDir(t, 'aether-wts-')
  const dirA = path.join(base, 'A')
  const dirB = path.join(base, 'B')
  repo.git('worktree', 'add', '-b', 'wt-a', dirA)
  repo.git('worktree', 'add', '-b', 'wt-b', dirB)
  const installed = writeSkill(dirA, 'gdscript-helper', 'Use for .gd files of the game: GDScript helpers')
  reg.recordInstall(data, {
    time: 1, session: 's1', source: 'vercel-labs/agent-skills', scope: 'project',
    repo: repo.dir, name: 'gdscript-helper', path: installed, hash: reg.computedHash(installed),
  })
  const withSkills = (n, names) => task(n, { owns: 'src/other.js' }).replace(/- Depends on: none\n/, `- Depends on: none\n- Skills: ${names}\n`)
  const args = runCompile(dirB, plan([task(1, { owns: 'game/player.gd' }), withSkills(2, 'gdscript-helper')]), { dataDir: data, home })
  for (const id of ['task-1', 'task-2']) {
    const brief = fs.readFileSync(args.tasks[id].brief, 'utf8')
    assert.ok(brief.includes('### gdscript-helper'), `${id} brief carries the skill`)
  }
})

test('R19: an install record whose folder is gone is ignored', async (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-data-')
  const home = tempDir(t, 'aether-home-')
  const elsewhere = tempDir(t, 'aether-elsewhere-')
  const gone = path.join(elsewhere, '.agents', 'skills', 'gone-skill')
  reg.recordInstall(data, {
    time: 1, session: 's1', source: 'vercel-labs/agent-skills', scope: 'project',
    repo: repo.dir, name: 'gone-skill', path: gone, hash: 'abc',
  })
  const sb = require('../plugins/aether/lib/skill-brief.js')
  assert.equal(sb.projectSkillRoots(repo.dir, { dataDir: data }).includes(path.resolve(elsewhere)), false)
  const args = runCompile(repo.dir, plan([task(1)]), { dataDir: data, home })
  const brief = fs.readFileSync(args.tasks['task-1'].brief, 'utf8')
  assert.equal(brief.includes('## Skills for this task'), false)
  assert.deepEqual(uses(data), [])
})

test('skillsLine: returns empty string when there is no auto-run activity', (t) => {
  const dataDir = tempDir(t)
  assert.equal(skillsLine({ dataDir, repo: '/tmp/my-app' }), '')
  reg.recordAutoRun(dataDir, {
    time: 100,
    repo: '/tmp/my-app',
    project: 'my-app',
    trigger: 'startup',
    installed: [],
    rejected: [],
    errors: [],
  })
  assert.equal(skillsLine({ dataDir, repo: '/tmp/my-app' }), '')
})

test('skillsLine: formats installed with project and uninstall command, rejected with reason, and errors in one line', (t) => {
  const dataDir = tempDir(t)
  reg.recordAutoRun(dataDir, {
    time: 100,
    repo: '/tmp/my-app',
    project: 'my-app',
    trigger: 'startup',
    installed: [{ name: 'godot-ui', source: 'g/r', uninstallCmd: 'rm -rf .agents/skills/godot-ui' }],
    rejected: [{ name: 'bad-skill', source: 'x/y', reasons: ['touches settings.json'] }],
    errors: [],
  })
  const line = skillsLine({ dataDir, repo: '/tmp/my-app' })
  assert.ok(!line.includes('\n'))
  assert.ok(line.includes('godot-ui'))
  assert.ok(line.includes('my-app'))
  assert.ok(line.includes('rm -rf .agents/skills/godot-ui'))
  assert.ok(line.includes('bad-skill'))
  assert.ok(line.includes('touches settings.json'))
})

test('skillsLine: includes network/CLI errors and handles multiple runs or string items in one line', (t) => {
  const dataDir = tempDir(t)
  reg.recordAutoRun(dataDir, {
    time: 100,
    repo: '/tmp/my-app',
    project: 'my-app',
    trigger: 'design',
    installed: ['pxl'],
    rejected: [{ name: 'unsafe-one', reasons: ['line1\nline2'] }],
    errors: ['network timeout', { topic: 'shaders', error: 'npx skills failed' }],
  })
  const line = skillsLine({ dataDir, repo: '/tmp/my-app' })
  assert.ok(!line.includes('\n'))
  assert.ok(line.includes('pxl'))
  assert.ok(line.includes('my-app'))
  assert.ok(line.includes('rm -rf .agents/skills/pxl'))
  assert.ok(line.includes('unsafe-one'))
  assert.ok(line.includes('line1'))
  // Several different failures show the most recent one and how many more there were (finding 10).
  assert.ok(line.includes('shaders: npx skills failed (+1 more)'), line)
  assert.equal(line.includes('network timeout'), false, line)
})

test('aether-report --skills --line [--repo <path>] prints skillsLine output', (t) => {
  const repo = makeRepo(t)
  const other = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  reg.recordAutoRun(dataDir, {
    time: 100,
    repo: repo.dir,
    project: 'repo-one',
    trigger: 'startup',
    installed: [{ name: 'godot-ui', source: 'g/r', uninstallCmd: 'rm -rf .agents/skills/godot-ui' }],
    rejected: [],
    errors: [],
  })
  reg.recordAutoRun(dataDir, {
    time: 200,
    repo: other.dir,
    project: 'repo-two',
    trigger: 'delegate',
    installed: [],
    rejected: [],
    errors: ['CLI missing'],
  })
  const out = execFileSync('node', [REPORT_BIN, '--skills', '--line', '--repo', repo.dir], {
    cwd: repo.dir,
    env: REPORT_ENV(dataDir),
    encoding: 'utf8',
  })
  const trimmed = out.trim()
  assert.ok(!trimmed.includes('\n'))
  assert.ok(trimmed.includes('godot-ui'))
  assert.ok(trimmed.includes('repo-one'))
  assert.ok(trimmed.includes('rm -rf .agents/skills/godot-ui'))
  assert.equal(trimmed.includes('CLI missing'), false)

  // Without --repo the line is the working directory's project only (spec 060 R10, finding 11).
  const ownOut = execFileSync('node', [REPORT_BIN, '--skills', '--line'], {
    cwd: repo.dir,
    env: REPORT_ENV(dataDir),
    encoding: 'utf8',
  })
  assert.ok(ownOut.includes('godot-ui'))
  assert.equal(ownOut.includes('CLI missing'), false)
})

// Spec 060 R10, findings 11, 14 and 15 of the final review: the brief's line is scoped to the session and the project,
// names each skill's own project, and gives the full uninstall command. The runs are written as lines here, so the
// session field does not depend on recordAutoRun.
const autoRunsFile = (dataDir) => path.join(dataDir, 'skills', 'auto-runs.jsonl')
function writeRun(dataDir, entry) {
  fs.mkdirSync(path.dirname(autoRunsFile(dataDir)), { recursive: true })
  fs.appendFileSync(autoRunsFile(dataDir), JSON.stringify({ time: 100, installed: [], rejected: [], errors: [], ...entry }) + '\n')
}
const REPORT_ENV = (dataDir, extra = {}) => ({ ...process.env, AETHER_DATA_DIR: dataDir, CLAUDE_CODE_SESSION_ID: '', ...extra })

test('skillsLine keeps only the runs of the given session; a run without a session shows only with no session filter (finding 11)', (t) => {
  const dataDir = tempDir(t)
  writeRun(dataDir, { time: 100, repo: '/tmp/my-app', project: 'my-app', trigger: 'startup', session: 's1', installed: [{ name: 'alpha', source: 'a/b' }] })
  writeRun(dataDir, { time: 200, repo: '/tmp/my-app', project: 'my-app', trigger: 'startup', session: 's2', installed: [{ name: 'beta', source: 'a/b' }] })
  writeRun(dataDir, { time: 300, repo: '/tmp/my-app', project: 'my-app', trigger: 'startup', installed: [{ name: 'gamma', source: 'a/b' }] })
  const one = skillsLine({ dataDir, repo: '/tmp/my-app', session: 's1' })
  assert.ok(one.includes('alpha'), one)
  assert.equal(one.includes('beta') || one.includes('gamma'), false, one)
  const all = skillsLine({ dataDir, repo: '/tmp/my-app' })
  assert.ok(all.includes('alpha') && all.includes('beta') && all.includes('gamma'), all)
})

test('skillsLine names the project of each installed skill from the item before the run (finding 14)', (t) => {
  const dataDir = tempDir(t)
  writeRun(dataDir, { repo: '/tmp/my-app', project: 'entry-project', trigger: 'startup', installed: [{ name: 'pxl', source: 'a/b', project: '/work/item-project' }] })
  const line = skillsLine({ dataDir, repo: '/tmp/my-app' })
  assert.ok(line.includes('(/work/item-project: '), line)
  assert.equal(line.includes('entry-project'), false, line)
})

test('skillsLine gives the full uninstall command, project and skills folders alike (finding 15)', (t) => {
  const dataDir = tempDir(t)
  writeRun(dataDir, { repo: '/tmp/my-app', project: 'my-app', trigger: 'startup', installed: [{ name: 'pxl', source: 'a/b', uninstallCmd: 'rm -rf .agents/skills/pxl' }, { name: 'bare', source: 'a/b' }] })
  const line = skillsLine({ dataDir, repo: '/tmp/my-app' })
  assert.ok(line.includes('(my-app: rm -rf .agents/skills/pxl .claude/skills/pxl)'), line)
  assert.ok(line.includes('(my-app: rm -rf .agents/skills/bare .claude/skills/bare)'), line)
})

test('aether-report --skills --line defaults to the repo of the working directory and to the session of CLAUDE_CODE_SESSION_ID (findings 11, 14)', (t) => {
  const repo = makeRepo(t)
  const other = makeRepo(t)
  const dataDir = tempDir(t, 'aether-data-')
  writeRun(dataDir, { repo: repo.dir, project: 'repo-one', trigger: 'startup', session: 's1', installed: [{ name: 'alpha', source: 'a/b' }] })
  writeRun(dataDir, { repo: repo.dir, project: 'repo-one', trigger: 'startup', session: 's2', installed: [{ name: 'beta', source: 'a/b' }] })
  writeRun(dataDir, { repo: other.dir, project: 'repo-two', trigger: 'delegate', session: 's1', errors: ['CLI missing'] })
  const run = (args, env = {}) => execFileSync('node', [REPORT_BIN, '--skills', '--line', ...args], { cwd: repo.dir, env: REPORT_ENV(dataDir, env), encoding: 'utf8' }).trim()
  const byDefault = run([])
  assert.equal(byDefault.includes('CLI missing'), false, 'the other repo is not in the line')
  assert.ok(byDefault.includes('alpha') && byDefault.includes('beta'), byDefault)
  const bySession = run(['--session', 's2'])
  assert.ok(bySession.includes('beta') && !bySession.includes('alpha'), bySession)
  const byEnv = run([], { CLAUDE_CODE_SESSION_ID: 's1' })
  assert.ok(byEnv.includes('alpha') && !byEnv.includes('beta'), byEnv)
  const otherRepo = run(['--repo', other.dir])
  assert.ok(otherRepo.includes('CLI missing') && !otherRepo.includes('alpha'), otherRepo)
})

// Spec 060 R10, finding 10 of the fourth review: the runs of one session repeat the same install, rejection and failure
// when a topic is retried, so the line lists each one once; several different failures show the latest and how many more.
test('skillsLine lists each installed skill, rejection and failure once across the runs of a session (finding 10)', (t) => {
  const dataDir = tempDir(t)
  const base = { repo: '/tmp/my-app', project: 'my-app', trigger: 'delegate', session: 's1' }
  writeRun(dataDir, { ...base, time: 100, installed: [{ name: 'pxl', source: 'a/b', project: '/work/my-app' }], rejected: [{ name: 'bad-skill', reasons: ['touches settings.json'] }], errors: ['network timeout'] })
  writeRun(dataDir, { ...base, time: 200, installed: [{ name: 'pxl', source: 'a/b', project: '/work/my-app' }], rejected: [{ name: 'bad-skill', reasons: ['touches settings.json'] }], errors: ['network timeout'] })
  writeRun(dataDir, { ...base, time: 300, installed: [{ name: 'pxl', source: 'a/b', project: '/work/my-app' }, { name: 'pxl', source: 'a/b', project: '/work/other' }], rejected: [{ name: 'bad-skill', reasons: ['touches settings.json'] }], errors: ['network timeout', 'CLI missing'] })
  const line = skillsLine({ dataDir, repo: '/tmp/my-app', session: 's1' })
  const count = (text) => line.split(text).length - 1
  assert.equal(count('pxl (/work/my-app: '), 1, line)
  assert.equal(count('pxl (/work/other: '), 1, line)
  assert.equal(count('bad-skill'), 1, line)
  assert.equal(count('network timeout'), 0, line)
  assert.equal(count('CLI missing'), 1, line)
  assert.ok(line.includes('Fallos: CLI missing (+1 more)'), line)
})

// Seventh review, finding 9: a drain message is pending, never a failure. The search's failure is what `Fallos` shows.
test('skillsLine shows a drain message as Pendientes and the search failure as Fallos, never a drain message as Fallos (seventh review, finding 9)', (t) => {
  const drainText = "skill-install entry without a source: kept in the owner's list"
  const failed = tempDir(t)
  writeRun(failed, { repo: '/tmp/my-app', project: 'my-app', trigger: 'startup', errors: ['topic godot: search failed: ENOTFOUND registry'], drainErrors: [drainText] })
  const withFailure = skillsLine({ dataDir: failed, repo: '/tmp/my-app' })
  assert.ok(withFailure.includes('Fallos: topic godot: search failed: ENOTFOUND registry'), withFailure)
  assert.ok(withFailure.includes('Pendientes: skill-install entry without a source'), withFailure)
  const pendingOnly = tempDir(t)
  writeRun(pendingOnly, { repo: '/tmp/my-app', project: 'my-app', trigger: 'startup', drainErrors: [drainText] })
  const line = skillsLine({ dataDir: pendingOnly, repo: '/tmp/my-app' })
  assert.ok(line.includes('Pendientes: skill-install entry without a source'), line)
  assert.equal(line.includes('Fallos'), false, line)
  assert.equal(line.includes('the search failed'), false, line)
})
