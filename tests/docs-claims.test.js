'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { hits } = require('./retired-patterns.js')

const ROOT = path.join(__dirname, '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const { CLASSES } = require('../plugins/aether/lib/autonomy.js')

test('AGENTS.md lists exactly the irreversible classes the guard and the grants know', () => {
  const line = read('AGENTS.md').split('\n').find((l) => l.includes('aether-guard') && l.includes('irreversible'))
  assert.ok(line)
  for (const cls of CLASSES) assert.ok(line.includes(`\`${cls}\``), cls)
})

test('every bin of plugins/aether/bin is named by docs/reference/components.md', () => {
  const text = read('docs/reference/components.md')
  for (const bin of fs.readdirSync(path.join(ROOT, 'plugins/aether/bin'))) assert.ok(text.includes(bin), bin)
})

test('AGENTS.md no longer says the old options stay as legacy keys, and names the modules the layers added', () => {
  const text = read('AGENTS.md')
  assert.doesNotMatch(text, /legacy keys/)
  for (const name of ['common.js', 'lane-process.js', 'plan-compile.js']) assert.ok(text.includes(name) || read('docs/reference/components.md').includes(name), name)
})

test('the lanes guide says cursor is not tested with a real account, and that a model only takes the roles of its list', () => {
  const guide = read('docs/guide/lanes.md')
  assert.ok(guide.includes('Cursor is not tested with a real account.'))
  assert.equal(/Codex and Cursor are not tested/.test(guide), false)
  assert.match(guide, /roles/)
  assert.match(guide, /native/)
})

test('lanes.md does not say the session start or aether-report reports old option values', () => {
  const guide = read('docs/guide/lanes.md')
  const options = read('docs/guide/options.md')
  assert.doesNotMatch(guide, /tell you which old value was read or ignored/)
  assert.doesNotMatch(guide, /old option values were ignored or reinterpreted/)
  assert.match(guide, /Earlier releases read the old options: If `superdelegation` is not set and `lanes` is on/)
  assert.match(guide, /This release reads only `superdelegation`/)
  const present = [
    'turns it on only when the value is `true`',
    'a saved `lanes` or `seats` value is not read',
  ]
  for (const phrase of present) {
    assert.ok(options.includes(phrase), `options.md: ${phrase}`)
    assert.ok(guide.includes(phrase), `lanes.md: ${phrase}`)
  }
})

test('the README, AGENTS.md, the guides and the reference name no retired option, journal or legacy variable', () => {
  const files = ['README.md', 'AGENTS.md', 'docs/reference/components.md', ...fs.readdirSync(path.join(ROOT, 'docs/guide')).map((f) => `docs/guide/${f}`)]
  assert.deepEqual(hits(['options', 'journal'], { docs: true }).filter((hit) => files.includes(hit.file)), [])
})

test('autonomy.md says what the guard lets through and what the worktree cleanup is (spec 054 C1, C2)', () => {
  const guide = read('docs/guide/autonomy.md')
  assert.match(guide, /pass the guard, and so do commands that only name those paths inside a text/)
  assert.match(guide, /a write to them stays refused/)
  assert.match(guide, /through a shell variable is allowed as with Write/)
  assert.match(guide, /inside a worktree of Aether \(a linked copy under `\.aether\/worktrees\/` or the worktree of a delegate task on Claude under `\.claude\/worktrees\/agent-<hex>`\) are neither `delete` nor `merge-main`/)
})

test('autonomy.md says how the run takes the quota pause, the relative quotes and the final review', () => {
  const guide = read('docs/guide/autonomy.md')
  assert.match(guide, /the wait between the reset and the wake-up does not count against the hours/)
  assert.match(guide, /checked again an hour later/)
  assert.match(guide, /Aviso al dueño: en pantalla/)
  assert.match(guide, /adds to the current ceiling/)
  assert.match(guide, /same quote is applied once/)
  assert.match(guide, /aether-report finding --run <id> --finding <n> --fate fixed\|deferred\|discarded/)
  assert.match(guide, /finalReviewPending/)
})

test('autonomy.md says the dollar ceiling counts the Lead\'s measured spend, and no longer says it does not', () => {
  const guide = read('docs/guide/autonomy.md')
  assert.match(guide, /covers the swarm, the lanes, and the Lead's own turns measured in the run's window/)
  assert.doesNotMatch(guide, /does not add the Lead's own turns/)
})

test('lanes.md says an account refusal ends the call with status account and marks the pair for 24 hours', () => {
  const guide = read('docs/guide/lanes.md')
  assert.match(guide, /ends the call with status `account`/)
  assert.match(guide, /marked for 24 hours/)
})

test('design-seats.md says aether-exam store adds unless --replace, and keeps the previous exam in <feature>.prev/', () => {
  const guide = read('docs/guide/design-seats.md')
  assert.match(guide, /`aether-exam store` adds the tests it is given to the stored exam unless `--replace` is given/)
  assert.ok(guide.includes('`<feature>.prev/`'), '<feature>.prev/')
})

test('observe.md says the calibration counts only ok calls and the success texts are not failures (spec 054 R25-R28)', () => {
  const guide = read('docs/guide/observe.md')
  assert.match(guide, /divides the spend by the distinct tasks of those calls/)
  assert.match(guide, /makes no cost or slowness proposal/)
  assert.ok(guide.includes('Async agent launched successfully'), 'success texts')
})

test('troubleshooting.md says an interrupted run is recorded paused by the sweep, never abandoned', () => {
  const guide = read('docs/guide/troubleshooting.md')
  assert.match(guide, /recorded once as `paused`, never `abandoned`/)
})

test('project-files-and-skills.md says the Unmerged work note compares with the remote default branch', () => {
  const guide = read('docs/guide/project-files-and-skills.md')
  assert.match(guide, /Unmerged work/)
  assert.match(guide, /`origin\/HEAD`, `origin\/main`, `origin\/master`/)
})

test('maintenance.md says git-ignored files do not count as changes and go with the worktree (#321 minor 5)', () => {
  const guide = read('docs/guide/maintenance.md')
  assert.ok(guide.includes('Git-ignored files do not count as changes and are removed with the worktree.'))
})

test('autonomy.md says the guard refuses the Bash writes to the registry and run states, and that reads and mentions pass (spec 054 C1)', () => {
  const guide = read('docs/guide/autonomy.md')
  assert.match(guide, /aether-guard refuses the Bash commands that write to them; reads and mentions pass\./)
  assert.doesNotMatch(guide, /aether-guard rejects Bash commands that touch them/)
})

test('troubleshooting.md keeps the worktree cleanup of Aether out of delete and merge-main, and lets reads and mentions pass (spec 054 C1, C2)', () => {
  const guide = read('docs/guide/troubleshooting.md')
  assert.match(guide, /`git reset --hard` \(except inside a worktree of Aether, a linked copy under `\.aether\/worktrees\/` or the worktree of a delegate task on Claude under `\.claude\/worktrees\/agent-<hex>`\)/)
  assert.match(guide, /a `git merge --ff-only` inside a worktree of Aether \(a linked copy under `\.aether\/worktrees\/` or the worktree of a delegate task on Claude under `\.claude\/worktrees\/agent-<hex>`\) is not `merge-main`/)
  assert.match(guide, /Commands that only read the registry, the run states or Claude Code's settings and hooks, or only name them in a text, pass the guard; writes stay refused\./)
})

test('lanes.md says the dollar ceiling counts the Lead\'s own turns, and no longer says it leaves them out', () => {
  const lanes = read('docs/guide/lanes.md')
  assert.match(lanes, /counts the Lead's own turns measured in the run's window/)
  assert.doesNotMatch(lanes, /still leaves out the Lead's own turns/)
})

test('tutorials, getting-started and Spanish twins say the dollar ceiling counts the Lead\'s own turns (spec 054 R48)', () => {
  const enPages = [
    'docs/tutorials/read-the-brief.md',
    'docs/tutorials/work-for-hours.md',
    'docs/tutorials/see-the-spend.md',
    'docs/getting-started.md',
  ]
  for (const rel of enPages) {
    const text = read(rel)
    assert.match(text, /the Lead's own turns measured from the usage meter in the run's window/, rel)
    assert.doesNotMatch(text, /not the Lead's own turns/, rel)
    assert.doesNotMatch(text, /does not add up the Lead's own turns/, rel)
    assert.doesNotMatch(text, /leaves out the Lead's own turns/, rel)
    assert.doesNotMatch(text, /the Lead's own turns are not added up/, rel)
  }

  const esPages = [
    'docs/es/guias/leer-el-brief.md',
    'docs/es/guias/ver-el-gasto.md',
    'docs/es/guias/trabajar-horas.md',
  ]
  for (const rel of esPages) {
    const text = read(rel)
    assert.match(text, /los turnos del propio Lead medidos desde el medidor de uso en la ventana de la corrida/, rel)
    assert.doesNotMatch(text, /no los turnos del propio Lead/, rel)
    assert.doesNotMatch(text, /deja fuera los turnos del propio Lead/, rel)
    assert.doesNotMatch(text, /No suma los turnos del propio Lead/, rel)
  }
})
