'use strict'

// Spec 013 (R10, R22): the components page, the README, the getting-started page and AGENTS.md describe the delegate ladder
// and name nothing of the retired router. The counts they give (options, commands) are read from the tree, not repeated here.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8')
const manifest = () => JSON.parse(read('plugins', 'aether', '.claude-plugin', 'plugin.json'))
const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

// The identifiers of the retired router, as the search of C7 reads them.
// The names of the retired command and mark are built from parts, so that a search for them does not find this test.
const OLD_BIN = 'aether-' + 'route'
const RETIRED = [
  new RegExp('\\b' + OLD_BIN + '\\b'),
  new RegExp('ROUTER-' + 'OVERRIDE'),
  /CLAUDE_PLUGIN_OPTION_(ROUTER|DECIDER|FALLBACK)/,
  /--config (router|decider|fallback)=/,
  /`(router|decider|fallback)`/,
  /\b(record|advise)\b.*\b(router|decider)\b|\b(router|decider)\b.*\b(record|advise)\b/,
]

test('the components page names aether-delegate and no retired decider command (R10)', () => {
  const components = read('docs', 'reference', 'components.md')
  assert.ok(components.includes('`aether-delegate`'))
  assert.equal(components.includes('`' + OLD_BIN + '`'), false)
})

test('the components page and AGENTS.md name the skill scout of spec 046', () => {
  assert.ok(read('docs', 'reference', 'components.md').includes('`skill-scout`'))
  assert.ok(read('AGENTS.md').includes('skill-scout'))
})

test('the README and the AGENTS.md name no retired decider command and point to the delegates guide (R10)', () => {
  for (const file of ['README.md', 'AGENTS.md']) assert.equal(read(file).includes(OLD_BIN), false, file)
  assert.ok(read('AGENTS.md').includes('aether-delegate'))
})

test('the README, the getting-started page and AGENTS.md link the delegates guide (R10)', () => {
  for (const [file, link] of [['README.md', 'docs/guide/delegates.md'], ['docs/getting-started.md', 'guide/delegates.md'], ['AGENTS.md', 'docs/guide/delegates.md']]) {
    assert.ok(read(...file.split('/')).includes(`](${link}`), `${file} links ${link}`)
  }
})

test('the four documents name none of the identifiers of the retired router (R10)', () => {
  for (const file of ['README.md', 'AGENTS.md', 'docs/getting-started.md', 'docs/reference/components.md']) {
    read(...file.split('/')).split('\n').forEach((line, i) => {
      for (const pattern of RETIRED) assert.doesNotMatch(line, pattern, `${file}:${i + 1} still says ${pattern}`)
    })
  }
})

test('the README and the getting-started page count the options of the manifest (R22)', () => {
  const options = Object.entries(manifest().userConfig).filter(([, option]) => !/\(legacy\)$/.test(option.title)).map(([name]) => name)
  assert.equal(options.length, 8)
  assert.equal(manifest().userConfig.observedev?.type, 'boolean')
  assert.equal(manifest().userConfig.observedev?.default, false)
  assert.ok(read('README.md').includes(`the plugin's ${NUMBERS[options.length]} options`), 'the README gives the count')
  const started = read('docs', 'getting-started.md')
  assert.ok(started.includes(`the plugin's ${NUMBERS[options.length]} options`), 'getting-started gives the count')
  for (const name of options) assert.ok(started.includes(`\`${name}\``), `getting-started names ${name}`)
})

test('the Config line of AGENTS.md names the options of the manifest and none that is gone (R22)', () => {
  const claude = read('AGENTS.md')
  const config = claude.split('\n').find((line) => line.startsWith('- **Config.**'))
  assert.ok(config, 'AGENTS.md has a Config line')
  const options = Object.entries(manifest().userConfig).filter(([, option]) => !/\(legacy\)$/.test(option.title)).map(([name]) => name)
  for (const name of options) assert.ok(config.includes(name), `the Config line names ${name}`)
  assert.doesNotMatch(config, /\b(router|decider|fallback)\b/, 'the Config line names none of the options that are gone')
  assert.ok(config.includes('config/ladder.json'), 'the Config line lists the ladder data')
})

test('AGENTS.md describes aether-delegate, the ladder, its data and its log (R22)', () => {
  const claude = read('AGENTS.md')
  for (const text of ['`aether-delegate`', 'lib/ladder.js', 'config/ladder.json', 'delegates/log.jsonl', 'hooks/delegate.mjs']) {
    assert.ok(claude.includes(text), `AGENTS.md names ${text}`)
  }
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'plugins', 'aether', 'lib', 'ladder.js')))
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'plugins', 'aether', 'config', 'ladder.json')))
})

test('the components page lists every verb of aether-delegate, and the mod hands the delegates to it (R10)', () => {
  const components = read('docs', 'reference', 'components.md')
  const row = components.split('\n').find((line) => line.startsWith('| `aether-delegate` |'))
  assert.ok(row, 'the page has a row for aether-delegate')
  const verbs = [...read('plugins', 'aether', 'bin', 'aether-delegate').matchAll(/^\/\/ aether-delegate (\w+)/gm)].map((m) => m[1])
  assert.deepEqual(verbs.sort(), ['answer', 'approve', 'authorize', 'begin', 'renew', 'run', 'start', 'verdict', 'wait'])
  for (const verb of verbs) assert.ok(row.includes(`\`${verb}\``), `the row names ${verb}`)
  assert.ok(row.includes('guide/delegates.md'), 'the row links the delegates guide')
  const mod = components.split('\n').find((line) => line.startsWith('| Usage meter and ops |'))
  assert.ok(mod, 'the page has a row for the mod')
  assert.doesNotMatch(mod, /router/i)
  assert.ok(mod.includes('`aether-delegate`'), 'the mod row says it talks to aether-delegate')
})

test('the components page counts the commands of bin/ and says the ladder adds nothing to a plain session (R10)', () => {
  const components = read('docs', 'reference', 'components.md')
  // Spec 026 adds aether-audit: fourteen. Spec 030 adds aether-continuity: fifteen. Spec 058 adds aether-lessons: sixteen. Spec 059 adds aether-memory: seventeen.
  assert.ok(components.includes('the seventeen commands of `bin/`'))
  assert.equal(fs.readdirSync(path.join(__dirname, '..', 'plugins', 'aether', 'bin')).length, 17)
  assert.doesNotMatch(components, /Today, in \d/)
  assert.match(components, /delegate ladder[^\n]*adds nothing at the start of a plain session/)
})

test('the components page lists every verb of aether-wt (#256 9)', () => {
  const components = read('docs', 'reference', 'components.md')
  const row = components.split('\n').find((line) => line.startsWith('| `aether-wt` |'))
  assert.ok(row, 'the page has a row for aether-wt')
  const usage = read('plugins', 'aether', 'bin', 'aether-wt').match(/^const USAGE = '([^']+)'/m)
  assert.ok(usage, 'aether-wt bin defines USAGE')
  const verbs = [...new Set([...usage[1].matchAll(/aether-wt ([\w-|]+)/g)].flatMap((m) => m[1].split('|')))]
  assert.ok(verbs.includes('settle'), 'aether-wt bin declares settle')
  for (const verb of verbs) {
    assert.ok(row.includes(`\`${verb}\``), `the row names ${verb}`)
  }
})

test('components.md declares the library families, the orchestrator of each and the loose modules (R16)', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'docs', 'reference', 'components.md'), 'utf8')
  const section = text.split(/^## /m).find((part) => part.startsWith('Library families'))
  assert.ok(section, 'a section "Library families"')
  assert.match(section, /^\| Family \| Prefix \| Members \| Orchestrator or table \|$/m)
  for (const family of ['lane', 'router', 'delegate', 'observe', 'seat', 'spend', 'plan', 'session', 'harness', 'model', 'muse']) assert.match(section, new RegExp(`^\\| ${family} \\|`, 'm'), family)
  assert.match(section, /^\| model \| `model-` \|.*`model-listing\.js`.*`model-watch\.js`/m)
  assert.match(section, /^\| muse \| `muse-` \|.*`muse-models\.js`.*\| `none` \|/m)
  assert.match(section, /^\| router \| `router-` \|.*\| `none` \|/m)
  assert.match(section, /^Loose modules \(no family\):.*`common\.js`/m)
})

test('components.md lists account-refusal.js among the loose modules, and the module is declared with none family (R39)', () => {
  const components = read('docs', 'reference', 'components.md')
  const loose = components.split('\n').find((line) => line.startsWith('Loose modules (no family):'))
  assert.ok(loose, 'the page lists the loose modules')
  assert.ok(loose.includes('`account-refusal.js`'), 'the loose list names account-refusal.js')
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'plugins', 'aether', 'lib', 'account-refusal.js')))
})

test('components.md declares the lessons family with lessons.js as its orchestrator and no longer lists lessons.js as loose (spec 066)', () => {
  const section = fs.readFileSync(path.join(__dirname, '..', 'docs', 'reference', 'components.md'), 'utf8').split(/^## /m).find((part) => part.startsWith('Library families'))
  assert.match(section, /^\| lessons \| `lessons-` \| `lessons-cases\.js`, `lessons-delivery\.js` \| `lessons\.js` \|$/m)
  const loose = section.split('\n').find((line) => line.startsWith('Loose modules (no family):'))
  assert.ok(loose, 'the page lists the loose modules')
  assert.ok(!loose.includes('`lessons.js`'), 'lessons.js is not loose')
})

test('components.md declares muse-models.js once, in the muse family row (minor 30 of #321)', () => {
  const section = fs.readFileSync(path.join(__dirname, '..', 'docs', 'reference', 'components.md'), 'utf8').split(/^## /m).find((part) => part.startsWith('Library families'))
  const rows = section.split('\n').filter((line) => line.includes('muse-models.js'))
  assert.equal(rows.length, 1)
  assert.match(rows[0], /^\| muse \| `muse-` \|/)
})

test('components.md maps plugins/aether-ext: its launcher, bin, hooks, lib and skill (R44)', () => {
  const components = read('docs', 'reference', 'components.md')
  assert.ok(components.includes('plugins/aether-ext'), 'the page names plugins/aether-ext')
  for (const folder of ['launcher/aeth-ext', 'bin/aeth-ext-setup', 'hooks/register.mjs', 'hooks/stream.mjs', 'lib/setup.mjs', 'skills/setup/SKILL.md']) {
    assert.ok(components.includes(`\`${folder}\``), `the map names ${folder}`)
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'plugins', 'aether-ext', folder)), `${folder} exists`)
  }
})

test('067 R21: components.md names the new modules of plugins/aether-ext and they exist', () => {
  const components = read('docs', 'reference', 'components.md')
  for (const file of ['hooks/responses.mjs', 'hooks/continuity.mjs', 'hooks/tool-input.mjs']) {
    assert.ok(components.includes(`\`${file}\``), file)
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'plugins', 'aether-ext', file)), file)
  }
})

test('components.md declares skill-auto.js in the skill family, with the background search and drain (spec 060, R15)', () => {
  const section = fs.readFileSync(path.join(__dirname, '..', 'docs', 'reference', 'components.md'), 'utf8').split(/^## /m).find((part) => part.startsWith('Library families'))
  const row = section.split('\n').find((line) => line.startsWith('| skill |'))
  assert.ok(row, 'the page has a skill family row')
  assert.ok(row.includes('`skill-auto.js`'), 'the skill family names skill-auto.js')
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'plugins', 'aether', 'lib', 'skill-auto.js')))
  const plan = fs.readFileSync(path.join(__dirname, '..', 'docs', 'reference', 'components.md'), 'utf8').split('\n').find((line) => line.startsWith('| `aether-plan` |'))
  for (const verb of ['skills topics', 'skills auto', 'skills drain']) assert.ok(plan.includes(verb), `the aether-plan row names ${verb}`)
})
