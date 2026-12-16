'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { tempDir, makeRepo } = require('./helpers.js')
const reg = require('../plugins/aether/lib/skill-registry.js')

const put = (file, text = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
const bash = (repo, command, session = 's1') => ({ session_id: session, cwd: repo.dir, tool_name: 'Bash', tool_input: { command } })

test('computedHash is SHA-256 over the files sorted by relative path, the path and then the bytes, without .git, node_modules or links (R26)', (t) => {
  const dir = tempDir(t)
  put(path.join(dir, 'b.md'), 'bee')
  put(path.join(dir, 'a', 'x.txt'), 'ex')
  put(path.join(dir, '.git', 'config'), 'ignored')
  put(path.join(dir, 'node_modules', 'm', 'i.js'), 'ignored')
  fs.symlinkSync(path.join(dir, 'b.md'), path.join(dir, 'link.md'))
  const expected = crypto.createHash('sha256')
  expected.update('a/x.txt')
  expected.update(Buffer.from('ex'))
  expected.update('b.md')
  expected.update(Buffer.from('bee'))
  const digest = expected.digest('hex')
  assert.equal(reg.computedHash(dir), digest)
  put(path.join(dir, 'b.md'), 'changed')
  assert.notEqual(reg.computedHash(dir), digest)
})

test('recordInstall only appends, one line per installation, with the fields of R26', (t) => {
  const data = tempDir(t, 'aether-data-')
  assert.equal(reg.recordInstall(data, { time: 1, session: 's1', source: 'a/b', scope: 'project', repo: '/r', name: 'pdf', path: '/r/.agents/skills/pdf', hash: 'h1' }), true)
  assert.equal(reg.recordInstall(data, { time: 2, session: 's1', source: 'a/c', scope: 'global', repo: null, name: 'x', path: '/h/.agents/skills/x', hash: 'h2' }), true)
  assert.deepEqual(reg.readInstalls(data).map((e) => [e.time, e.scope, e.name, e.hash]), [[1, 'project', 'pdf', 'h1'], [2, 'global', 'x', 'h2']])
  assert.equal(fs.readFileSync(reg.installsFile(data), 'utf8').split('\n').filter(Boolean).length, 2)
})

function project(t, { lockHash = 'same', lockName = 'pdf' } = {}) {
  const repo = makeRepo(t)
  const home = tempDir(t, 'aether-home-')
  const data = tempDir(t, 'aether-data-')
  put(path.join(repo.dir, '.agents', 'skills', 'pdf', 'SKILL.md'), '---\nname: pdf\ndescription: Use for pdf.\n---\nBody\n')
  const hash = reg.computedHash(path.join(repo.dir, '.agents', 'skills', 'pdf'))
  put(path.join(repo.dir, 'skills-lock.json'), JSON.stringify({ version: 1, skills: { [lockName]: { source: 'anthropics/skills', sourceType: 'github', computedHash: lockHash === 'same' ? hash : lockHash } } }))
  return { repo, home, data, hash, ctx: { env: {}, home, now: 5000, dataDir: data } }
}

test('after a project install the skill is recorded once with its source and its fingerprint, and a matching lock says nothing (C9, H3 scenario 19)', (t) => {
  const w = project(t)
  assert.equal(reg.posttool(bash(w.repo, 'npx skills add anthropics/skills@pdf'), w.ctx), null)
  const [entry, ...rest] = reg.readInstalls(w.data)
  assert.deepEqual(rest, [])
  assert.deepEqual([entry.session, entry.source, entry.scope, entry.repo, entry.name, entry.path, entry.hash], ['s1', 'anthropics/skills', 'project', w.repo.dir, 'pdf', path.join(w.repo.dir, '.agents', 'skills', 'pdf'), w.hash])
  assert.equal(entry.time, 5000)
  assert.equal(reg.posttool(bash(w.repo, 'npx skills add anthropics/skills@pdf'), w.ctx), null)
  assert.equal(reg.readInstalls(w.data).length, 1, 'the same skill is not recorded twice')
})

test('a lock entry that is missing or has another fingerprint is reported (R26)', (t) => {
  const different = project(t, { lockHash: 'f'.repeat(64) })
  const message = reg.posttool(bash(different.repo, 'npx skills add anthropics/skills@pdf'), different.ctx)
  assert.ok(message.includes('The fingerprint of the skill "pdf" differs from skills-lock.json'), message)
  const missing = project(t, { lockName: 'other' })
  fs.rmSync(path.join(missing.repo.dir, '.agents', 'skills', 'pdf'), { recursive: true })
  const text = reg.posttool(bash(missing.repo, 'npx skills add anthropics/skills@pdf'), missing.ctx)
  assert.ok(text.includes('The skill "pdf" is not in skills-lock.json after the install.'), text)
})

test('a global install is recorded from the owner lock file, with our own fingerprint and no comparison (R26)', (t) => {
  const repo = makeRepo(t)
  const home = tempDir(t, 'aether-home-')
  const data = tempDir(t, 'aether-data-')
  put(path.join(home, '.agents', 'skills', 'globalpdf', 'SKILL.md'), '---\nname: globalpdf\ndescription: d\n---\n')
  put(path.join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: { globalpdf: { source: 'anthropics/skills', skillFolderHash: 'tree-sha' } } }))
  assert.equal(reg.posttool(bash(repo, 'npx skills add -g anthropics/skills@globalpdf'), { env: {}, home, now: 9, dataDir: data }), null)
  const [entry] = reg.readInstalls(data)
  assert.deepEqual([entry.scope, entry.repo, entry.name, entry.hash], ['global', null, 'globalpdf', reg.computedHash(path.join(home, '.agents', 'skills', 'globalpdf'))])
})

test('other commands, other tools and a failed lookup record nothing and never throw', (t) => {
  const w = project(t)
  for (const input of [bash(w.repo, 'npx skills find pdf'), bash(w.repo, 'ls'), { ...bash(w.repo, 'npx skills add a/b'), tool_name: 'Write' }, null, {}]) assert.equal(reg.posttool(input, w.ctx), null)
  assert.deepEqual(reg.readInstalls(w.data), [])
  assert.deepEqual(reg.readInstalls(path.join(w.data, 'missing')), [])
})

test('readCreatedDeduplicated groups worktree entries by main repo and discards skills already committed in git before entry.time (R5, R6, R7, C3, C8)', (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-skills-reg-')
  const preDir = path.join(repo.dir, '.agents', 'skills', 'artificial-analysis')
  fs.mkdirSync(preDir, { recursive: true })
  fs.writeFileSync(path.join(preDir, 'SKILL.md'), '---\nname: artificial-analysis\ndescription: AA\n---\nbody\n')
  repo.git('add', '.agents/skills/artificial-analysis/SKILL.md')
  repo.git('commit', '-m', 'pre-existing skill')
  const commitSec = Number.parseInt(repo.git('log', '-n', '1', '--format=%ct'), 10)
  const afterCommitMs = (commitSec + 10) * 1000

  for (const wt of ['wt-1', 'wt-2', 'wt-3']) {
    reg.recordCreated(data, {
      time: afterCommitMs + 100,
      session: 's1',
      repo: path.join(repo.dir, '.aether', 'work', 'delegates', wt, 'wt'),
      name: 'artificial-analysis',
      path: path.join(repo.dir, '.aether', 'work', 'delegates', wt, 'wt', '.agents', 'skills', 'artificial-analysis'),
      type: 'project',
    })
  }
  reg.recordCreated(data, { time: afterCommitMs + 200, session: 's1', repo: repo.dir, name: 'artificial-analysis', path: preDir, type: 'project' })
  for (const p of [
    path.join(repo.dir, '.aether', 'work', 'delegates', 'd1', 'wt', '.agents', 'skills', 'diseno-de-juego'),
    path.join(repo.dir, '.agents', 'skills', 'diseno-de-juego'),
  ]) {
    reg.recordCreated(data, { time: afterCommitMs + 300, session: 's2', repo: path.dirname(path.dirname(path.dirname(p))), name: 'diseno-de-juego', path: p, type: 'project' })
  }
  reg.recordCreated(data, { time: afterCommitMs + 400, session: 's3', repo: '/gone/project-a', name: 'criterio-del-dueno', path: '/gone/project-a/.claude/skills/criterio-del-dueno', type: 'project' })
  reg.recordCreated(data, { time: afterCommitMs + 500, session: 's4', repo: '/gone/project-b', name: 'direccion-de-arte', path: '/gone/project-b/.claude/skills/direccion-de-arte', type: 'project' })

  assert.equal(reg.readCreated(data).length, 8)
  const deduped = reg.readCreatedDeduplicated(data)
  assert.deepEqual(deduped.map((e) => e.name), ['diseno-de-juego', 'criterio-del-dueno', 'direccion-de-arte'])
  const game = deduped[0]
  assert.equal(game.path.endsWith(path.join('.agents', 'skills', 'diseno-de-juego')), true)
  assert.equal(game.path.includes('.aether'), false, 'the worktree path is rewritten to the main repo')
  assert.equal(reg.shouldRecordCreated(data, { repo: repo.dir, name: 'artificial-analysis', dir: preDir }), false)
  assert.equal(reg.shouldRecordCreated(data, { repo: repo.dir, name: 'diseno-de-juego', dir: path.join(repo.dir, '.agents', 'skills', 'diseno-de-juego') }), false)
  assert.equal(reg.shouldRecordCreated(data, { repo: repo.dir, name: 'brand-new', dir: path.join(repo.dir, '.agents', 'skills', 'brand-new') }), true)

  const rep = reg.skillsReport(data)
  assert.equal(rep.totals.createdRaw, 8)
  assert.equal(rep.totals.created, 3)
  assert.equal(rep.totals.downloaded, 0)
  assert.equal(rep.totals.agentUses, 0)
})

test('loadSkillsConfig reads repeat and topics, and notices store only metadata (R2, R12, R16)', (t) => {
  const cfg = reg.loadSkillsConfig()
  assert.equal(cfg.repeat.minWordLength, 3)
  assert.equal(cfg.repeat.similarityThreshold, 0.55)
  assert.ok(cfg.repeat.stopwords.includes('falta'))
  assert.deepEqual(cfg.topics.slice(0, 6).map((topic) => topic.id), [
    'machine-learning', 'google-colab', 'godot', 'containers', 'browser-automation', 'shaders',
  ])
  const data = tempDir(t, 'aether-skills-notice-')
  const saved = reg.recordNotice(data, {
    time: 9,
    session: 's1',
    repo: '/r',
    kind: 'topic-search',
    name: 'machine-learning',
    detail: 'do not store this',
  })
  assert.deepEqual(saved, { time: 9, session: 's1', repo: '/r', kind: 'topic-search', name: 'machine-learning' })
  assert.deepEqual(reg.readNotices(data), [saved])
  reg.recordUse(data, { time: 9, session: 's1', kind: 'lead', skills: ['skills'], repo: '/r' })
  reg.recordUse(data, { time: 10, session: 's1', kind: 'delegate', task: 't1', skills: ['pdf'], repo: '/r' })
  reg.recordUse(data, { time: 11, session: 's2', kind: 'run', run: 'run-1', skills: ['pdf'], repo: '/other' })
  const rep = reg.skillsReport(data, { repo: '/r', since: 9, until: 10 })
  assert.equal(rep.mode, 'skills')
  assert.deepEqual(rep.period, { since: 9, until: 10 })
  assert.equal(rep.totals.leadLoads, 1)
  assert.equal(rep.totals.delegateUses, 1)
  assert.equal(rep.totals.swarmUses, 0)
  assert.equal(rep.totals.agentUses, 1)
  assert.equal(rep.totals.notices, 1)
  assert.deepEqual(rep.leadLoadsBySkill, { skills: 1 })
  assert.deepEqual(rep.agentUsesBySkill, { pdf: 1 })
  assert.equal(rep.totals.noticesByKind['topic-search'], 1)
})

test('loadSkillsConfig reads AETHER_SKILLS_CONFIG when no path is passed (R2)', (t) => {
  const dir = tempDir(t, 'aether-skills-cfg-')
  const file = path.join(dir, 'skills.json')
  fs.writeFileSync(file, JSON.stringify({
    repeat: { minWordLength: 4, similarityThreshold: 0.5, stopwords: ['zz'] },
    topics: [{ id: 'from-env' }],
  }))
  const previous = process.env.AETHER_SKILLS_CONFIG
  process.env.AETHER_SKILLS_CONFIG = file
  t.after(() => {
    if (previous === undefined) delete process.env.AETHER_SKILLS_CONFIG
    else process.env.AETHER_SKILLS_CONFIG = previous
  })
  const fromEnv = reg.loadSkillsConfig()
  assert.equal(fromEnv.repeat.minWordLength, 4)
  assert.equal(fromEnv.repeat.similarityThreshold, 0.5)
  assert.deepEqual(fromEnv.topics.map((topic) => topic.id), ['from-env'])
  const bundled = reg.loadSkillsConfig(reg.CONFIG_FILE)
  assert.equal(bundled.repeat.similarityThreshold, 0.55)
})

test('skill paths include nested files and committed skills are detected from a vanished worktree', (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-skills-reg-')
  const dir = path.join(repo.dir, '.claude', 'skills', 'existing')
  put(path.join(dir, 'SKILL.md'))
  repo.git('add', '.claude/skills/existing/SKILL.md')
  repo.git('commit', '-m', 'existing skill')
  const worktree = path.join(repo.dir, '.aether', 'worktrees', 'gone')
  assert.equal(reg.skillRelPath(path.join(dir, 'references', 'guide.md')), path.join('.claude', 'skills', 'existing'))
  assert.equal(reg.shouldRecordCreated(data, { repo: worktree, name: 'existing', dir: path.join(worktree, '.claude', 'skills', 'existing') }), false)
})

test('report filters the deduplicated created records, not later duplicates', (t) => {
  const data = tempDir(t, 'aether-skills-reg-')
  reg.recordCreated(data, { time: 10, session: 'first', repo: '/gone/project', name: 'demo', path: '/gone/project/.agents/skills/demo' })
  reg.recordCreated(data, { time: 20, session: 'second', repo: '/gone/project', name: 'demo', path: '/gone/project/.agents/skills/demo' })
  const report = reg.skillsReport(data, { session: 'second' })
  assert.equal(report.totals.createdRaw, 1)
  assert.equal(report.totals.created, 0)
})

test('skillsReport resolves the repository once per distinct path, not once per log line', (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-skills-perf-')
  const gitLib = require('../plugins/aether/lib/git.js')
  const realRepoPaths = gitLib.repoPaths
  const resolved = []
  gitLib.repoPaths = (cwd, ...rest) => {
    resolved.push(cwd)
    return realRepoPaths(cwd, ...rest)
  }
  t.after(() => { gitLib.repoPaths = realRepoPaths })
  for (let i = 0; i < 200; i++) reg.recordUse(data, { time: i, session: 's1', kind: 'lead', skills: ['skills'], repo: repo.dir })
  for (let i = 0; i < 50; i++) reg.recordNotice(data, { time: i, session: 's1', repo: repo.dir, kind: 'topic-search', name: 'godot' })

  const report = reg.skillsReport(data, { repo: repo.dir })
  assert.equal(report.totals.leadLoads, 200)
  assert.equal(report.totals.notices, 50)
  assert.equal(report.projects[repo.dir].leadLoads, 200)
  assert.deepEqual(resolved, [repo.dir], 'one resolution for the one path, the filter included')
})

test('skills committed on another branch or in a worktree count as committed', (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-skills-branch-')
  const wt = path.join(repo.dir, '.aether', 'worktrees', 'feat')
  repo.git('worktree', 'add', '-qb', 'feat', wt)
  const wtSkill = path.join(wt, '.agents', 'skills', 'branch-skill')
  put(path.join(wtSkill, 'SKILL.md'), '---\nname: branch-skill\ndescription: Branch skill\n---\nbody\n')
  repo.git('-C', wt, 'add', '.agents/skills/branch-skill/SKILL.md')
  repo.git('-C', wt, 'commit', '-qm', 'skill on branch')
  const commitSec = Number.parseInt(repo.git('-C', wt, 'log', '-n', '1', '--format=%ct'), 10)
  const afterCommitMs = (commitSec + 10) * 1000

  assert.equal(reg.shouldRecordCreated(data, { repo: repo.dir, name: 'branch-skill', dir: path.join(repo.dir, '.agents', 'skills', 'branch-skill') }), false)

  reg.recordCreated(data, { time: afterCommitMs, session: 's1', repo: repo.dir, name: 'branch-skill', path: path.join(repo.dir, '.agents', 'skills', 'branch-skill'), type: 'project' })
  assert.deepEqual(reg.readCreatedDeduplicated(data), [])
})

test('created entry with no numeric time is kept rather than treated as committed before creation', (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-skills-notime-')
  const dir = path.join(repo.dir, '.agents', 'skills', 'timeless')
  put(path.join(dir, 'SKILL.md'), '---\nname: timeless\ndescription: Timeless\n---\nbody\n')
  repo.git('add', '.agents/skills/timeless/SKILL.md')
  repo.git('commit', '-qm', 'commit skill')
  reg.recordCreated(data, { session: 's1', repo: repo.dir, name: 'timeless', path: dir, type: 'project' })
  const deduped = reg.readCreatedDeduplicated(data)
  assert.deepEqual(deduped.map((e) => e.name), ['timeless'])
})

test('a skill committed after its creation record is kept in readCreatedDeduplicated', (t) => {
  const repo = makeRepo(t)
  const data = tempDir(t, 'aether-skills-after-')
  const dir = path.join(repo.dir, '.agents', 'skills', 'later-committed')
  put(path.join(dir, 'SKILL.md'), '---\nname: later-committed\ndescription: Later\n---\nbody\n')
  repo.git('add', '.agents/skills/later-committed/SKILL.md')
  repo.git('commit', '-qm', 'commit skill later')
  const commitSec = Number.parseInt(repo.git('log', '-n', '1', '--format=%ct'), 10)
  const beforeCommitMs = (commitSec - 10) * 1000
  reg.recordCreated(data, { time: beforeCommitMs, session: 's1', repo: repo.dir, name: 'later-committed', path: dir, type: 'project' })
  const deduped = reg.readCreatedDeduplicated(data)
  assert.deepEqual(deduped.map((e) => e.name), ['later-committed'])
})

test('recordUse returns false and does not throw when uses.jsonl cannot be written', (t) => {
  const data = tempDir(t, 'aether-skills-uses-fail-')
  fs.mkdirSync(reg.usesFile(data), { recursive: true })
  assert.equal(reg.recordUse(data, { session: 's1', kind: 'run', run: 'r1', task: 't1', skills: ['pxl'] }), false)
})

test('skill-registry: records and matches rejected skill hashes', (t) => {
  const dataDir = tempDir(t)
  assert.equal(reg.isHashRejected(dataDir, 'sha256-abc'), null)
  assert.equal(
    reg.recordRejection(dataDir, {
      hash: 'sha256-abc',
      name: 'bad-skill',
      source: 'x/y',
      topic: 'godot',
      repo: '/repo',
      reasons: ['unsafe'],
      time: 1,
    }),
    true
  )
  const hit = reg.isHashRejected(dataDir, 'sha256-abc')
  assert.equal(hit.name, 'bad-skill')
  assert.deepEqual(hit.reasons, ['unsafe'])
  assert.equal(hit.source, 'x/y')
  assert.equal(hit.hash, 'sha256-abc')
  assert.equal(reg.isHashRejected(dataDir, 'sha256-changed'), null)
  const all = reg.readRejections(dataDir)
  assert.equal(all.length, 1)
  assert.equal(all[0].topic, 'godot')
  assert.equal(all[0].repo, '/repo')
  assert.equal(all[0].time, 1)
})

test('skill-registry: records and reads auto-runs with optional repo filter', (t) => {
  const dataDir = tempDir(t)
  assert.deepEqual(reg.readAutoRuns(dataDir), [])
  assert.equal(
    reg.recordAutoRun(dataDir, {
      time: 100,
      repo: '/repo-a',
      project: 'proj-a',
      trigger: 'session-start',
      installed: ['godot'],
      rejected: [],
      errors: [],
    }),
    true
  )
  assert.equal(
    reg.recordAutoRun(dataDir, {
      time: 200,
      repo: '/repo-b',
      project: 'proj-b',
      trigger: 'design',
      installed: [],
      rejected: ['bad-skill'],
      errors: ['timeout'],
    }),
    true
  )
  assert.equal(reg.readAutoRuns(dataDir).length, 2)
  const onlyA = reg.readAutoRuns(dataDir, { repo: '/repo-a' })
  assert.equal(onlyA.length, 1)
  assert.equal(onlyA[0].trigger, 'session-start')
  assert.deepEqual(onlyA[0].installed, ['godot'])
})

test('skill-registry: an unfound topic is remembered per repository for seven days, and a repository never shares it (spec 060 finding 2)', (t) => {
  const dataDir = tempDir(t, 'aether-unfound-')
  const day = 24 * 60 * 60 * 1000
  const now = Date.now()
  reg.recordUnfoundTopic(dataDir, { repo: '/repo/a', topic: 'godot', time: now })
  assert.ok(reg.unfoundTopics(dataDir, { repo: '/repo/a', now: now + 6 * day }).has('godot'))
  assert.equal(reg.unfoundTopics(dataDir, { repo: '/repo/b', now: now + day }).has('godot'), false)
  assert.equal(reg.unfoundTopics(dataDir, { repo: '/repo/a', now: now + 8 * day }).has('godot'), false, 'expired after seven days')
})

test('skill-registry: an auto-run records its session (spec 060 findings 11 and 25)', (t) => {
  const dataDir = tempDir(t, 'aether-session-reg-')
  reg.recordAutoRun(dataDir, { repo: '/repo/a', project: '/repo/a', trigger: 'delegate', session: 'sess-1' })
  assert.equal(reg.readAutoRuns(dataDir)[0].session, 'sess-1')
})

// Finding 15 of the fourth review (spec 060): the startup notice cursor must not grow on every start, and reading it must
// resolve each repository once, not once per line.
test('recordNoticeShown adds a line only when the notice cursor moves forward (spec 060, finding 15)', (t) => {
  const data = tempDir(t, 'aether-notice-cursor-')
  const repo = makeRepo(t)
  const file = path.join(reg.skillsDir(data), 'notice-shown.jsonl')
  const lines = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0)
  assert.equal(reg.recordNoticeShown(data, { repo: repo.dir, runs: 0 }), true)
  assert.equal(lines(), 0)
  assert.equal(reg.recordNoticeShown(data, { repo: repo.dir, runs: 3 }), true)
  assert.equal(lines(), 1)
  assert.equal(reg.recordNoticeShown(data, { repo: repo.dir, runs: 3 }), true)
  assert.equal(reg.recordNoticeShown(data, { repo: repo.dir, runs: 1 }), true)
  assert.equal(lines(), 1)
  assert.equal(reg.noticeShownRuns(data, { repo: repo.dir }), 3)
  assert.equal(reg.recordNoticeShown(data, { repo: repo.dir, runs: 5 }), true)
  assert.equal(lines(), 2)
  assert.equal(reg.noticeShownRuns(data, { repo: repo.dir }), 5)
})

test('noticeShownRuns reads many lines of one repository with one git resolution per path (spec 060, finding 15)', (t) => {
  const data = tempDir(t, 'aether-notice-memo-')
  const repo = makeRepo(t)
  const variant = path.join(repo.dir, '.aether', 'work', 'unit-1')
  const rows = []
  for (let i = 1; i <= 300; i++) {
    rows.push(JSON.stringify({ repo: i <= 150 ? repo.dir : variant, runs: i, time: i }))
  }
  fs.mkdirSync(reg.skillsDir(data), { recursive: true })
  fs.writeFileSync(path.join(reg.skillsDir(data), 'notice-shown.jsonl'), rows.join('\n') + '\n')
  const gitLib = require('../plugins/aether/lib/git.js')
  const original = gitLib.repoPaths
  let resolutions = 0
  gitLib.repoPaths = (...args) => {
    resolutions += 1
    return original(...args)
  }
  let covered
  try {
    covered = reg.noticeShownRuns(data, { repo: repo.dir })
  } finally {
    gitLib.repoPaths = original
  }
  assert.equal(covered, 300)
  assert.equal(resolutions, 2, 'one resolution for the wanted repo and one for the second raw path, not one per line')
})
