'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8')

test('R22: both guides document the preview, the validation, the cases, restore and recurrences', () => {
  for (const [rel, words] of [
    [['docs', 'guide', 'project-files-and-skills.md'], ['ingest', '--keep', '`record`', 'case merge', 'case link', 'case close', 'restore', 'recurrences', 'preview']],
    [['docs', 'es', 'guias', 'archivos-skills-y-continuidad.md'], ['ingest', '--keep', '`record`', 'case merge', 'case link', 'case close', 'restore', 'recurrences', 'previsualiza']],
  ]) {
    const text = read(...rel)
    for (const w of words) assert.ok(text.includes(w), `${rel.join('/')} has ${w}`)
  }
})

test('R22: the closing instruction names the new verbs and says silence is not success', () => {
  const skill = read('plugins', 'aether', 'skills', 'using-aether', 'SKILL.md')
  for (const w of ['aether-lessons ingest', 'case merge', 'case link', 'case close', 'aether-lessons recurrences', 'silence is not success', 'aether-lessons candidates']) assert.ok(skill.includes(w), w)
})

test('R22: components.md names the verbs and the three members of the lessons family', () => {
  const text = read('docs', 'reference', 'components.md')
  for (const w of ['case', 'restore', 'recurrences', 'lessons-cases.js', 'lessons-delivery.js']) assert.ok(text.includes(w), w)
})

test('closing checks recurrences before settling findings', () => {
  const skill = read('plugins', 'aether', 'skills', 'using-aether', 'SKILL.md')
  assert.ok(skill.indexOf('aether-lessons recurrences') < skill.indexOf('ingest --keep'))
})

test('rewording preserves the case and job in the skill and both guides', () => {
  for (const rel of [
    ['plugins', 'aether', 'skills', 'using-aether', 'SKILL.md'],
    ['docs', 'guide', 'project-files-and-skills.md'],
    ['docs', 'es', 'guias', 'archivos-skills-y-continuidad.md'],
  ]) {
    const text = read(...rel)
    assert.ok(text.includes("record --rule '<rule>' --case <cas-id> --job <job>"), rel.join('/'))
  }
})
