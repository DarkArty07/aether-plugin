'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')

test('R11: designing/SKILL.md says the workflow already relaunched the Examiner once', () => {
  const text = read('plugins/aether/skills/designing/SKILL.md')
  assert.ok(text.includes('the workflow already relaunched the Examiner once'))
  assert.equal(text.includes('start the Examiner once more with the criteria that have no test'), false)
})
test('R26: the skills pages describe the automatic delivery and the install in /aether:design', () => {
  for (const file of ['plugins/aether/skills/skills/SKILL.md', 'docs/guide/project-files-and-skills.md']) {
    const text = read(file)
    for (const t of ['up to 3', 'trusted', 'not committed']) assert.ok(text.includes(t), `${file}: ${t}`)
  }
  const guide = read('docs/guide/project-files-and-skills.md')
  assert.ok(guide.includes('reach delegates and the units of a plan by themselves'))
  assert.equal(guide.includes("leaving the delegate's brief unaltered"), false)
  assert.ok(read('plugins/aether/skills/designing/SKILL.md').includes('skill-install'))
  assert.ok(read('docs/guide/design-seats.md').includes('aether-plan skills'))
})

test('plugin skills and agents: reflect autonomous project-scoped skill search and no trust barrier', () => {
  const using = read('plugins/aether/skills/using-aether/SKILL.md')
  assert.match(using, /aether-report --skills --line/)
  for (const t of ['at session start', 'each design', 'delegate task', 'project', 'trusted.json', 'never']) {
    assert.ok(using.includes(t), `using-aether/SKILL.md mentions ${t}`)
  }
  assert.ok(using.includes('`~/.agents/skills/`'), 'the project scope names the permanent directory it never writes')
  assert.match(using, /priority only/, 'trusted.json is a priority, not a barrier')
  assert.match(using, /`skill-install` \| global or permanent installs/, 'the class row covers only global, permanent and manual installs')

  for (const file of ['plugins/aether/skills/designing/SKILL.md', 'plugins/aether/skills/skills/SKILL.md', 'plugins/aether/agents/skill-scout.md', 'plugins/aether/agents/skill-reviewer.md']) {
    const text = read(file)
    assert.match(text, /trusted\.json/, `${file} says what trusted.json does`)
    assert.match(text, /never block|does not block|not a barrier|never.*block/i, `${file} says trust does not block`)
  }
  const scout = read('plugins/aether/agents/skill-scout.md')
  assert.match(scout, /only adds|adds topics/, 'the scout only adds topics')
  assert.match(scout, /never remov|never veto|no veto|never.*remove/i, 'the scout never removes or vetoes rule topics')
  const reviewer = read('plugins/aether/agents/skill-reviewer.md')
  assert.match(reviewer, /only filter|sole filter|only gate/, 'the review and the fixed blocks are the only filter')
})

test('spec 060 finding 23: skills/SKILL.md says the system searches and the Lead searches by hand only when the search did not start', () => {
  const text = read('plugins/aether/skills/skills/SKILL.md')
  assert.match(text, /already searches/, 'the system searches by itself')
  assert.match(text, /did not start/, 'the Lead searches by hand only when the background search did not start')
  assert.match(text, /visible-signals notice/, 'the manual search still follows the visible-signals notice')
})
