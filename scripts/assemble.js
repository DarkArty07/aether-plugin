#!/usr/bin/env node
'use strict'

// Assemble the plugin of another host (spec 074, plan §4): the core of plugins/aether, as hosts/core.json lists it,
// plus the adapter in hosts/<id>/, plus core.lock.json. Code is copied byte for byte; only the texts the adapter
// declares are rewritten. The same tree always gives the same artifact.
//
//   node scripts/assemble.js <host> [--out <dir>]     (default: dist/<host>)
//
// hosts/<id>/host.json: { id, version, manifest: { path, allowedKeys?, marketplace? }, files: [globs],
//   overrides?: [core paths, data only], text?: { terms?: {from: to}, sections?: [{ file, heading, sha256, with }] },
//   rootVariables?: [names], hookCwd?: 'json' | 'root', exceptions?: [{ path, term, reason }] }

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { matchesAny } = require('../plugins/aether/lib/globs.js')

const ROOT = path.join(__dirname, '..')
const LOCK = 'core.lock.json'
const HOST_ID = /^[a-z][a-z0-9-]*$/
// A replacement of a core file is data only (plan §4, V2): code and texts have one source.
const DATA_REPLACEMENT = ['config/**']
const IGNORED = new Set(['__pycache__', '.DS_Store'])

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const isText = (file) => file.endsWith('.md')

class RuleError extends Error {
  constructor(rule, file, message) {
    super(`${rule} ${file}: ${message}`)
    Object.assign(this, { rule, path: file, detail: message })
  }
}

// Every file under dir, as sorted paths with forward slashes. A symbolic link is refused: installers are not proven
// to follow them.
function walk(dir, prefix = '') {
  if (!fs.existsSync(dir)) return []
  const files = []
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    if (IGNORED.has(entry.name)) continue
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isSymbolicLink()) throw new RuleError('V5', rel, 'a symbolic link cannot be shipped')
    if (entry.isDirectory()) files.push(...walk(dir, rel))
    else files.push(rel)
  }
  return files.sort()
}

function loadSources(hostId, root = ROOT) {
  if (!HOST_ID.test(hostId || '')) throw new Error(`not a host id: ${JSON.stringify(hostId)}`)
  const core = readJson(path.join(root, 'hosts', 'core.json'))
  const hostDir = path.join(root, 'hosts', hostId)
  const host = readJson(path.join(hostDir, 'host.json'))
  if (host.id !== hostId) throw new RuleError('V6', 'host.json', `"id" is ${JSON.stringify(host.id)}, its folder is ${hostId}`)
  if (typeof host.version !== 'string' || !host.version) throw new RuleError('V8', 'host.json', 'it declares no "version"')
  const coreDir = path.join(root, core.source)
  const coreFiles = walk(coreDir).filter((file) => matchesAny(file, core.include))
  return { root, core, coreDir, coreFiles, host, hostDir }
}

// What the adapter's folder holds beside host.json: the files it ships and the texts its sections come from. A file
// that is neither is reported, so nothing is shipped or left out by accident. The installer is the clone's tool
// (it assembles the artifact), so it is not part of it.
function adapterFiles({ host, hostDir }) {
  const sources = new Set(((host.text && host.text.sections) || []).map((s) => s.with))
  const shipped = []
  const undeclared = []
  for (const file of walk(hostDir)) {
    if (file === 'host.json' || file === 'install.sh' || sources.has(file)) continue
    if (matchesAny(file, host.files || [])) shipped.push(file)
    else undeclared.push(file)
  }
  return { shipped, undeclared }
}

// V2 and V3 on the adapter's own files: none takes the path of a core file unless it is declared data that
// replaces it, and none orchestrates (a workflow or a Python script).
function adapterProblems(sources) {
  const { coreFiles, host } = sources
  const core = new Set(coreFiles)
  const overrides = new Set(host.overrides || [])
  const { shipped, undeclared } = adapterFiles(sources)
  const problems = []
  const add = (rule, file, message) => problems.push({ rule, path: file, message })
  for (const file of [...shipped, ...undeclared]) {
    if (file.endsWith('.py') || file.endsWith('.workflow.js') || file.split('/').includes('workflows')) add('V3', file, 'an adapter holds no workflow and no orchestration script')
    if (core.has(file) && !overrides.has(file)) add('V2', file, 'it takes the path of a core file without being declared in "overrides"')
  }
  for (const file of undeclared) add('V2', file, 'it is neither in "files" nor the source of a section')
  for (const file of overrides) {
    if (!matchesAny(file, DATA_REPLACEMENT) || !file.endsWith('.json')) add('V2', file, 'only data under config/ can be overridden')
    else if (!core.has(file) || !shipped.includes(file)) add('V2', file, 'declared in "overrides", but the core or the adapter does not have it')
  }
  return problems
}

// The section of a heading: from its line to the next heading of its level or above, outside code fences. Two other
// names reach what a heading cannot: "---" is the YAML front matter (a role's name, tools and hooks are the host's),
// and any other text is the one line that starts with it.
function findSection(text, heading) {
  const lines = text.split(/(?<=\n)/)
  if (heading === '---') {
    const front = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(text)
    return front ? { from: 0, to: front[0].length, text: front[0] } : null
  }
  const level = /^(#+) /.exec(heading)
  if (!level) {
    const found = lines.flatMap((line, i) => (line.startsWith(heading) ? [i] : []))
    if (found.length !== 1) return null
    const from = lines.slice(0, found[0]).join('').length
    return { from, to: from + lines[found[0]].length, text: lines[found[0]] }
  }
  let fenced = false
  let start = -1
  let end = lines.length
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r?\n$/, '')
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    if (fenced) continue
    if (start === -1) {
      if (line === heading) start = i
      continue
    }
    const next = /^(#+) /.exec(line)
    if (next && next[1].length <= level[1].length) {
      end = i
      break
    }
  }
  if (start === -1) return null
  return { from: lines.slice(0, start).join('').length, to: lines.slice(0, end).join('').length, text: lines.slice(start, end).join('') }
}

// V4: every replaced section exists in the original and still has the hash it was written against.
function sectionProblems({ coreDir, coreFiles, host }) {
  const problems = []
  for (const section of (host.text && host.text.sections) || []) {
    const add = (message) => problems.push({ rule: 'V4', path: section.file, message })
    if (!coreFiles.includes(section.file) || !isText(section.file)) {
      add('no text of the core has that path')
      continue
    }
    const found = findSection(fs.readFileSync(path.join(coreDir, section.file), 'utf8'), section.heading)
    if (!found) add(`no section "${section.heading}"`)
    else if (sha256(found.text) !== section.sha256) add(`the section "${section.heading}" changed (sha256 ${sha256(found.text)}): review its replacement`)
  }
  return problems
}

function mapTerms(text, terms) {
  const from = Object.keys(terms).sort((a, b) => b.length - a.length)
  if (from.length === 0) return text
  const pattern = new RegExp(from.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
  return text.replace(pattern, (match) => terms[match])
}

// The bytes of a core file in the artifact: its source, except for a text, whose declared sections are replaced by
// the adapter's and whose other parts go through the term map.
function coreContent({ coreDir, host, hostDir }, file) {
  const source = fs.readFileSync(path.join(coreDir, file))
  if (!isText(file) || !host.text) return source
  const text = source.toString('utf8')
  const sections = (host.text.sections || [])
    .filter((s) => s.file === file)
    .map((s) => ({ ...s, found: findSection(text, s.heading) }))
    .filter((s) => s.found)
    .sort((a, b) => a.found.from - b.found.from)
  const terms = host.text.terms || {}
  let out = ''
  let at = 0
  for (const section of sections) {
    const replacement = fs.readFileSync(path.join(hostDir, section.with), 'utf8')
    out += mapTerms(text.slice(at, section.found.from), terms) + (replacement.endsWith('\n') ? replacement : `${replacement}\n`)
    at = section.found.to
  }
  return Buffer.from(out + mapTerms(text.slice(at), terms))
}

function coreVersion({ coreDir }) {
  const manifest = path.join(coreDir, '.claude-plugin', 'plugin.json')
  return fs.existsSync(manifest) ? readJson(manifest).version : null
}

// The commit the core was taken from, and whether its folder had changes that the commit does not hold.
function coreCommit({ root, core }) {
  const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  const head = git('rev-parse', 'HEAD')
  if (head.status !== 0) return { commit: null, dirty: false }
  return { commit: head.stdout.trim(), dirty: git('status', '--porcelain', '--', core.source).stdout.trim() !== '' }
}

// Only an earlier artifact is emptied: any other folder with files in it is left alone.
function prepare(outDir) {
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length > 0) {
    if (!fs.existsSync(path.join(outDir, LOCK))) throw new Error(`${outDir} is not empty and is not an artifact (no ${LOCK}): nothing was written`)
    fs.rmSync(outDir, { recursive: true, force: true })
  }
  fs.mkdirSync(outDir, { recursive: true })
}

function assemble(hostId, outDir, { root = ROOT } = {}) {
  const sources = loadSources(hostId, root)
  const [problem] = [...adapterProblems(sources), ...sectionProblems(sources)]
  if (problem) throw new RuleError(problem.rule, problem.path, problem.message)
  const { coreDir, coreFiles, host, hostDir } = sources
  const replaced = new Set(host.overrides || [])
  prepare(outDir)

  const files = {}
  const put = (file, content, from) => {
    const target = path.join(outDir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const mode = from && fs.statSync(from).mode & 0o111 ? 0o755 : 0o644
    fs.writeFileSync(target, content, { mode })
    fs.chmodSync(target, mode)
    files[file] = sha256(content)
  }
  const coreHashes = {}
  for (const file of coreFiles) {
    if (replaced.has(file)) continue
    const from = path.join(coreDir, file)
    coreHashes[file] = sha256(fs.readFileSync(from))
    put(file, coreContent(sources, file), from)
  }
  for (const file of adapterFiles(sources).shipped) put(file, fs.readFileSync(path.join(hostDir, file)), path.join(hostDir, file))
  // The engine of the hosts without a workflow tool (plan §5): shared by their adapters, not core of the Claude plugin.
  const shared = path.join(sources.root, 'hosts', 'shared', 'flow')
  for (const file of walk(shared)) put(`flow/${file}`, fs.readFileSync(path.join(shared, file)), path.join(shared, file))
  // lib/host/index.js reads this one to load the adapter.
  put('host.json', fs.readFileSync(path.join(hostDir, 'host.json')))

  const sorted = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : 1)))
  const lock = { host: host.id, version: host.version, core: { version: coreVersion(sources), ...coreCommit(sources), files: coreHashes }, files: sorted(files) }
  fs.writeFileSync(path.join(outDir, LOCK), `${JSON.stringify(lock, null, 2)}\n`)
  return { files: Object.keys(lock.files), lock }
}

function main(argv) {
  const at = argv.indexOf('--out')
  const out = at === -1 ? null : argv[at + 1]
  const [hostId] = argv.filter((a, i) => a !== '--out' && (at === -1 || i !== at + 1))
  if (!hostId || (at !== -1 && !out)) {
    console.error('usage: node scripts/assemble.js <host> [--out <dir>]')
    return 2
  }
  try {
    const outDir = path.resolve(out || path.join(ROOT, 'dist', hostId))
    const { files, lock } = assemble(hostId, outDir)
    console.log(`assembled ${hostId} ${lock.version}: ${files.length} files in ${outDir}`)
    return 0
  } catch (err) {
    console.error(`assemble: ${err.message}`)
    return 1
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2))

module.exports = { assemble, loadSources, adapterFiles, adapterProblems, sectionProblems, coreContent, findSection, walk, sha256, ROOT, LOCK }
