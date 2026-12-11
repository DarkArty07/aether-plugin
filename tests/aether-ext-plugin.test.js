'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const PLUGIN = path.join(ROOT, 'plugins', 'aether-ext')
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8')

// Every file of the plugin, but what Claude Code generates when it loads the module.
function files(dir = PLUGIN, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['types', 'node_modules'].includes(entry.name) && dir.endsWith('.claude-plugin')) continue
    if (entry.name === 'node_modules' || entry.name === 'tsconfig.json') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files(full, out)
    else out.push(full)
  }
  return out
}
const ALL = files()
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/')
// A Node file: by extension, or a script whose first line is the Node shebang (the bin has none).
const isNodeScript = (f) => /^#!\/usr\/bin\/env node\s*$/.test(fs.readFileSync(f, 'utf8').split('\n', 1)[0])
const SOURCES = ALL.filter((f) => /\.(mjs|js|ts)$/.test(f) || isNodeScript(f))

test('the scan covers every Node file of the plugin, the bin without an extension included', () => {
  assert.ok(SOURCES.map(rel).includes('plugins/aether-ext/bin/aeth-ext-setup'))
})

test('C7, R19: hooks.json loads the module and the module hooks turn.step', () => {
  assert.deepEqual(JSON.parse(read(PLUGIN, 'hooks', 'hooks.json')), { modules: ['./register.mjs'] })
  const module = read(PLUGIN, 'hooks', 'register.mjs')
  assert.match(module, /on\(\s*['"]turn\.step['"]/)
  assert.match(module, /export function register\(/)
})

test('R18, C4: no file of the plugin names the router, in any case, in its text or in its path', () => {
  const hits = ALL.filter((f) => /router/i.test(rel(f)) || /router/i.test(fs.readFileSync(f, 'utf8'))).map(rel)
  assert.deepEqual(hits, [])
})

test('R18: nothing of the plugin imports or names the reference copy, or a file outside the plugin', () => {
  for (const file of SOURCES) {
    const text = fs.readFileSync(file, 'utf8')
    assert.ok(!text.includes('specs/047-lead-other-model/reference'), rel(file))
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](\.[^'"]*)['"]/g)) {
      const target = path.resolve(path.dirname(file), m[1])
      assert.ok(target === PLUGIN || target.startsWith(PLUGIN + path.sep), `${rel(file)} imports ${m[1]}`)
    }
  }
})

test('R21: no source of the plugin asks the network the way aa-single-reader forbids', () => {
  const asking = SOURCES.filter((f) => /\bfetch\s*\(|globalThis\.fetch|https?\.get\(/.test(fs.readFileSync(f, 'utf8'))).map(rel)
  assert.deepEqual(asking, [])
})

test('R1: the plugin ships the pieces the plan lists', () => {
  for (const piece of [
    '.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/register.mjs', 'hooks/stream.mjs', 'hooks/protocol.mjs', 'hooks/schemas.mjs', 'hooks/mcp.mjs',
    'hooks/register.test.ts', 'launcher/aeth-ext', 'bin/aeth-ext-setup', 'lib/setup.mjs', 'skills/setup/SKILL.md',
  ]) assert.ok(fs.existsSync(path.join(PLUGIN, piece)), piece)
})

test('R9: the real meteredStep of the aether mod still records only when the result carries a usage', () => {
  const source = read(ROOT, 'plugins', 'aether', 'hooks', 'register.js')
  const start = source.indexOf('async function* meteredStep(')
  assert.ok(start >= 0, 'meteredStep exists')
  const body = source.slice(start, start + 1200)
  assert.match(body, /const result = yield\* next\(e\)/)
  assert.match(body, /const usage = result && result\.usage/)
  assert.match(body, /if \(usage\) \{/)
  assert.match(body, /state\.entries\.push\(/)
  // The fake aether plugin of hooks/register.test.ts copies this rule: a change here must change it.
  const fake = read(PLUGIN, 'hooks', 'register.test.ts')
  assert.match(fake, /if \(result && result\.usage\)/)
})

test('R9: the module gives the engine usage null on every step it answers', () => {
  const module = read(PLUGIN, 'hooks', 'register.mjs')
  assert.match(module, /usage:\s*null/)
  assert.doesNotMatch(module, /usage:\s*(?:final|finalResult|result)\.usage/)
})
