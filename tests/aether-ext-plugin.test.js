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

test('R18, C4: ningún archivo del plugin nombra el servicio, salvo la línea del dueño del destino en responses.mjs', () => {
  const hits = ALL.filter((f) => /router/i.test(rel(f)) || /router/i.test(fs.readFileSync(f, 'utf8'))).map(rel)
  assert.deepEqual(hits, ['plugins/aether-ext/hooks/responses.mjs'])
  const lines = fs.readFileSync(path.join(PLUGIN, 'hooks', 'responses.mjs'), 'utf8').split('\n').filter((l) => /router/i.test(l))
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^const TARGET_OWNER = 'aether-router'/)
})

// Every module specifier of a source: a static import, a side-effect import, a dynamic import() and a require().
function specifiersOf(text) {
  return [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]([^'"\n]+)['"]/g)].map((m) => m[1])
}

// The specifiers of `file` that reach outside the plugin: a relative path that leaves it, an absolute path, a file: URL.
function escapingSpecifiers(file, text) {
  return specifiersOf(text).filter((spec) => {
    if (spec.startsWith('node:')) return false
    if (spec.startsWith('file:') || path.isAbsolute(spec)) return true
    if (!spec.startsWith('.')) return false
    const target = path.resolve(path.dirname(file), spec)
    return target !== PLUGIN && !target.startsWith(PLUGIN + path.sep)
  })
}

test('R18: nothing of the plugin imports or names the reference copy, or a file outside the plugin', () => {
  for (const file of SOURCES) {
    const text = read(file)
    assert.ok(!text.includes('specs/047-lead-other-model/reference'), rel(file))
    assert.deepEqual(escapingSpecifiers(file, text), [], rel(file))
  }
})

test('R18: the import scan sees a side-effect import, an absolute path and a file: URL, not only relative from-imports', () => {
  const fixture = path.join(ROOT, 'tests', 'fixture.mjs')
  const text = "import './side.mjs'\nimport '/abs/x.mjs'\nimport 'file:///x.mjs'\n"
  assert.deepEqual(escapingSpecifiers(fixture, text), ['./side.mjs', '/abs/x.mjs', 'file:///x.mjs'])
  assert.deepEqual(escapingSpecifiers(path.join(PLUGIN, 'hooks', 'x.mjs'), "import './plugin-local.mjs'\nimport 'node:fs'\n"), [])
})

// R21 (no fetch and no https.get outside scripts/aa-pages.js): tests/aa-single-reader.test.js only walks .js/.mjs/.ts/.tsx,
// so this scan covers plugins/aether-ext's extensionless Node bin (bin/aeth-ext-setup) as well.
test('R21: no source of the plugin calls fetch or https.get', () => {
  assert.deepEqual(SOURCES.filter((file) => /\bfetch\s*\(|globalThis\.fetch|https?\.get\(/.test(read(file))).map(rel), [])
})

test('R1: the plugin ships the pieces the plan lists', () => {
  for (const piece of [
    '.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/register.mjs', 'hooks/stream.mjs', 'hooks/protocol.mjs', 'hooks/schemas.mjs', 'hooks/mcp.mjs', 'hooks/responses.mjs', 'hooks/tool-input.mjs', 'hooks/continuity.mjs',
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
