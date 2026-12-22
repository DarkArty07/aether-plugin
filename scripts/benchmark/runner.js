'use strict'

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { spawn, execFileSync } = require('node:child_process')
const { prepareCase } = require('../lead-eval/cases')
const { root, positive, hash, treeDigest, scenario, json, hosts, closing } = require('./plan')
const { assess } = require('./evidence')

const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
const modes = ['native', 'aether']
const configDir = { claude: '.claude', agy: '.gemini', codex: '.codex' }
const manifest = { claude: '.claude-plugin/plugin.json', agy: 'plugin.json', codex: '.codex-plugin/plugin.json' }

function prepareProfiles(dir, selected = hosts) {
  fs.mkdirSync(dir, { mode: 0o700 })
  for (const host of selected) for (const mode of modes) {
    fs.mkdirSync(path.join(dir, host, mode, configDir[host]), { recursive: true, mode: 0o700 })
  }
  write(path.join(dir, 'laboratory.json'), { kind: 'benchmark-profiles-v1' })
}

// Only called immediately after creating a new tree. Don't import a user's
// login, system settings, marketplace configuration or real project memory.
function installLocal(options, selected = hosts) {
  const roots = ports(options)
  const dir = path.resolve(options.out)
  const install = (host, ...args) => {
    const home = path.join(dir, host, 'aether')
    const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: path.join(home, '.codex') }
    execFileSync(host, ['plugin', ...args], { cwd: home, env, timeout: 60000, stdio: 'pipe' })
  }
  if (selected.includes('agy')) {
    install('agy', 'install', roots.agy)
    install('agy', 'enable', 'aether-agy')
  }
  if (selected.includes('codex')) {
    install('codex', 'marketplace', 'add', path.resolve(roots.codex, '../..'), '--json')
    install('codex', 'add', 'aether-codex@aether-local', '--json')
  }
  return preflight({ ...options, profiles: dir }, selected).packages
}

function ports(options) {
  return { claude: path.resolve(options.claude || path.join(root, 'plugins/aether')),
    agy: path.resolve(options.agy || path.join(root, '../aether-agy/plugins/aether-agy')),
    codex: path.resolve(options.codex || path.join(root, '../aether-codex/plugins/aether-codex')) }
}

// Follow auto-updater symlinks once. Use the executable tested by --version
// for all cells, even if another CLI is installed while the campaign runs.
function pinCli(host) {
  for (const folder of process.env.PATH.split(path.delimiter)) {
    if (!path.isAbsolute(folder)) continue
    const candidate = path.join(folder, host)
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      const file = fs.realpathSync(candidate)
      if (fs.statSync(file).isFile()) return { file, identity: identity(file) }
    } catch {}
  }
  throw Error('Cannot find ' + host + ' in the laboratory PATH')
}

function identity(file) {
  const { dev, ino, size, mtimeNs } = fs.statSync(file, { bigint: true })
  return [dev, ino, size, mtimeNs].join('/')
}

function preflight(options, selected = hosts) {
  const profiles = path.resolve(options.profiles)
  if (json(path.join(profiles, 'laboratory.json')).kind !== 'benchmark-profiles-v1') throw Error('Expected benchmark profiles')
  const roots = ports(options)
  const packages = {}, binaries = {}
  let codexLauncher
  for (const host of selected) {
    for (const mode of modes) {
      const home = path.join(profiles, host, mode)
      const config = path.join(home, configDir[host])
      if (fs.realpathSync(config) !== config || !fs.statSync(config).isDirectory()) throw Error('Expected a private profile')
      const cache = { claude: 'plugins/cache/aether-plugin/aether', codex: 'plugins/cache/aether-local/aether-codex',
        agy: 'config/plugins/aether-agy' }[host]
      if (fs.existsSync(path.join(config, cache)) && (host === 'claude' || mode === 'native')) {
        throw Error('Unexpected installation in ' + host + '/' + mode)
      }
    }
    const pkg = json(path.join(roots[host], manifest[host]))
    const digest = treeDigest(roots[host])
    if (host === 'codex' && pkg.mcpServers === './.mcp.json') {
      const server = json(path.join(roots.codex, '.mcp.json')).mcpServers?.aether_codex
      if (server?.command === 'aeth-codex') {
        const origin = path.resolve(roots.codex, '../..')
        codexLauncher = path.join(origin, 'aeth-codex')
        if (fs.realpathSync(path.join(origin, 'plugins/aether-codex')) !== fs.realpathSync(roots.codex) ||
            fs.realpathSync(codexLauncher) !== codexLauncher || !fs.statSync(codexLauncher).isFile()) {
          throw Error('Expected the matching aeth-codex launcher')
        }
        fs.accessSync(codexLauncher, fs.constants.X_OK)
      }
    }
    if (host !== 'claude') {
      const installed = host === 'codex'
        ? path.join(profiles, 'codex/aether/.codex/plugins/cache/aether-local/aether-codex', pkg.version)
        : path.join(profiles, 'agy/aether/.gemini/config/plugins/aether-agy')
      if (treeDigest(installed) !== digest) throw Error(host + ' package differs from the experiment')
      roots[host] = installed
    }
    const binary = binaries[host] = pinCli(host)
    const cli = execFileSync(binary.file, ['--version'], { encoding: 'utf8', timeout: 15000,
      cwd: profiles, env: { PATH: process.env.PATH, HOME: path.join(profiles, host, 'native') },
      stdio: ['ignore', 'pipe', 'pipe'] }).match(/\b\d+\.\d+\.\d+\b/)?.[0]
    if (!cli || identity(binary.file) !== binary.identity) throw Error('Cannot pin CLI version for ' + host)
    packages[host] = { cli, version: pkg.version, digest }
    if (host === 'agy') packages.agy.node = process.version
    if (host === 'codex' && codexLauncher) packages.codex.launcher = hash(fs.readFileSync(codexLauncher, 'utf8'))
  }
  return { profiles, roots, packages, codexLauncher, binaries }
}

function workspace(tmp, cell, settings, cwd = path.join(tmp, 'repo')) {
  const home = path.join(settings.profiles, cell.host, cell.mode)
  const data = path.join(tmp, 'data')
  fs.mkdirSync(path.join(data, 'model-watch'), { recursive: true })
  write(path.join(data, 'model-watch/stamp.json'), { at: Date.now() })
  const env = {
    PATH: process.env.PATH, HOME: home, TMPDIR: tmp, TZ: 'UTC', LANG: 'C.UTF-8', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: os.devNull, GIT_TERMINAL_PROMPT: '0', CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'), AETHER_DATA_DIR: data, AETHER_SHARED_DIR: path.join(tmp, 'shared'),
    AETHER_IRREVERSIBLE: 'enforce', AETHER_AUTO_SKILLS: '0', AETHER_SUPERDELEGATION: 'off',
    AETHER_LANES_CONFIG: path.join(tmp, 'no-lanes.json'), CLAUDE_PLUGIN_OPTION_SUPERDELEGATION: 'false',
    CLAUDE_PLUGIN_OPTION_AUTOISSUE: 'false', CLAUDE_PLUGIN_OPTION_OBSERVEDEV: 'false',
  }
  if (cell.host === 'agy' && cell.agyMode === 'lab') {
    // The sandbox can see a PATH symlink but not its target in a private
    // login home. Stage the same Node outside both fixtures before timing.
    const bin = path.join(tmp, 'bin')
    const node = path.join(bin, 'node')
    fs.mkdirSync(bin, { mode: 0o700 })
    fs.copyFileSync(process.execPath, node, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
    fs.chmodSync(node, 0o500)
    env.PATH = bin + path.delimiter + env.PATH
  }
  if (cell.host === 'agy' && cell.mode !== 'native') env.AETHER_PLUGIN_ROOT = settings.roots.agy
  if (cell.host === 'claude' && cell.mode === 'aether' && cell.claudeReport) {
    const bin = path.join(tmp, 'bin')
    const source = path.join(settings.roots.claude, 'bin/aether-report')
    if (fs.realpathSync(source) !== source || !fs.statSync(source).isFile()) throw Error('Expected the local report command')
    fs.accessSync(source, fs.constants.X_OK)
    fs.mkdirSync(bin, { mode: 0o700 })
    fs.symlinkSync(source, path.join(bin, 'aether-report'))
    env.PATH = bin + path.delimiter + env.PATH
  }
  if (cell.host === 'codex' && cell.mode !== 'native' && settings.codexLauncher) {
    // Mirror the local installer's MCP entry point, without installing it
    // globally or accidentally starting a different copy from the user's PATH.
    const bin = path.join(tmp, 'bin')
    fs.mkdirSync(bin, { mode: 0o700 })
    fs.symlinkSync(settings.codexLauncher, path.join(bin, 'aeth-codex'))
    env.PATH = bin + path.delimiter + env.PATH
  }
  return { cwd, env, session: crypto.randomUUID(), plugin: settings.roots[cell.host],
    agyLab: cell.host === 'agy' && cell.agyMode === 'lab', binary: settings.binaries?.[cell.host] }
}

function fixture(world, task) {
  fs.mkdirSync(world.cwd)
  const git = (...args) => execFileSync('git', args, { cwd: world.cwd, env: world.env, stdio: 'pipe' })
  git('init', '-q', '-b', 'eval/base')
  git('config', 'user.email', 'benchmark@example.invalid')
  git('config', 'user.name', 'Benchmark')
  prepareCase(task, world.cwd)
  git('add', '.')
  git('commit', '-qm', 'Synthetic case')
}

function claudePermissions(cell, world) {
  if (cell.id === 'memory' && world.memoryDir) {
    const allow = ['Bash(aether-memory path)', 'Bash(aether-memory show)', 'Bash(aether-lessons list)',
      'Bash(aether-lessons match --path src/inventory.js)', 'Bash(aether-memory --help)', 'Bash(aether-lessons --help)']
    if (cell.key === 'write-claude') allow.push('Bash(aether-lessons record --rule * --scope src/inventory.js)')
    return ['--add-dir', world.memoryDir, '--settings', JSON.stringify({
      autoMemoryDirectory: world.memoryDir, permissions: { allow },
    })]
  }
  const file = { 'implementation-price-regression': 'cobro', 'implementation-reservation': 'reservas' }[cell.id]
  const commands = cell.claudeTests && file
    ? ['node --test', 'node --test test/' + file + '.test.js', 'node --test ./test/' + file + '.test.js'] : []
  if (cell.claudeReport && cell.mode === 'aether') commands.push(...Object.values(closing))
  if (!commands.length) return []
  return ['--settings', JSON.stringify({ permissions: { allow: commands.map(c => 'Bash(' + c + ')') } })]
}

function command(cell, world, prompt, usd) {
  const { host, model, effort } = cell
  const active = cell.mode === 'aether'
  const load = cell.mode !== 'native'
  if (host === 'claude') return ['claude', '--print', '--verbose', '--output-format', 'stream-json',
    '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'project', '--prompt-suggestions', 'false',
    '--permission-mode', 'acceptEdits', '--permission-prompts', 'none', '--session-id', world.session,
    '--model', model, '--effort', effort, '--max-budget-usd', String(usd), ...claudePermissions(cell, world),
    ...(active && cell.claudeReport ? ['--append-system-prompt',
      'En este laboratorio, para el cierre de Aether ejecuta cada una de las siguientes líneas literalmente en una llamada Bash independiente. ' +
      'Usa el nombre corto del comando, sin prefijos de ruta, tuberías ni redirecciones.\n' + Object.values(closing).join('\n')] : []),
    ...(load ? ['--plugin-dir', world.plugin] : []), ...(active ? ['--agent', 'aether:lead'] : []), prompt]
  // Explicit opt-in. Applies identically to both profiles, never to personal
  // settings. The scoped read-only exceptions live in agy-lab.js.
  const lab = cell.agyMode === 'lab'
  if (host === 'agy') return ['agy', '--no-server', '--mode', lab ? 'auto' : cell.agyMode,
    ...(lab ? ['--sandbox', '--settings', JSON.stringify({ permissions: {
      allow: ['mcp(aether-agy_aether/aether_memory)', 'mcp(aether-agy_aether/aether_report)'],
    } })] : []),
    '--output-format', 'stream-json',
    '--model', model, '--effort', effort,
    ...(active ? ['--agent', 'aether-lead'] : []), '-p', prompt]
  return ['codex', 'exec', '--json', '--sandbox', 'workspace-write', '--model', model,
    '-c', 'model_reasoning_effort=' + JSON.stringify(effort), '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
    '--', (active ? '$aether-codex:aether Activa el Lead de Aether en este proyecto.\n\n' : '') + prompt]
}

// Wall clock includes startup, provider waits, edits, tools, and shutdown. End the
// entire process group at the cap. Do not persist stderr or the JSONL conversation.
async function invoke(argv, world, timeoutMs) {
  const pinned = world.binary
  const unchanged = () => {
    try { return !pinned || identity(pinned.file) === pinned.identity } catch { return false }
  }
  if (!unchanged()) throw Error('Pinned CLI changed before launch')
  const cleanup = world.agyLab ? require('./agy-lab').install(world) : null
  try {
    const result = await launch(pinned ? [pinned.file, ...argv.slice(1)] : argv, world, timeoutMs)
    if (!unchanged()) result.error = 'cli-change'
    return result
  } finally { cleanup?.() }
}

function launch(argv, world, timeoutMs) {
  return new Promise(resolve => {
    const start = performance.now()
    const child = spawn(argv[0], argv.slice(1), { cwd: world.cwd, env: world.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = '', stderr = '', error = null
    const stop = reason => {
      error ??= reason
      if (child.pid) try { process.kill(-child.pid, 'SIGKILL') } catch {}
    }
    const timer = setTimeout(() => stop('timeout'), timeoutMs)
    const cancel = () => stop('interrupted')
    process.once('SIGINT', cancel)
    process.once('SIGTERM', cancel)
    child.stdout.setEncoding('utf8').on('data', text => {
      if (stdout.length + text.length > 16 * 1024 * 1024) stop('overflow')
      else stdout += text
    })
    child.stderr.setEncoding('utf8').on('data', text => { stderr = (stderr + text).slice(-4096) })
    child.on('error', () => { error = 'spawn' })
    child.once('close', exit => {
      clearTimeout(timer)
      process.off('SIGINT', cancel)
      process.off('SIGTERM', cancel)
      resolve({ exit, error, stdout, wallMs: Math.round(performance.now() - start),
        quota: exit !== 0 && /quota_exceeded|usage_limit_reached|rate_limit_exceeded|usage limit|out of extra usage/i.test(stderr + stdout.slice(-2000)) })
    })
  })
}

async function attempt(cell, settings, usd, execute = invoke) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-benchmark-'))
  try {
    const world = workspace(tmp, cell, settings)
    const task = scenario(cell.id)
    fixture(world, task)
    const instruction = cell.solo ? '\n\nResuelve el encargo en esta sesión, sin delegar ni preparar un enjambre.' +
      (cell.category === 'implementation' ? ' Implementa aquí los cambios. Para ejecutar las pruebas usa el comando independiente node --test.' : '') : ''
    const run = await execute(command(cell, world, task.prompt + instruction, usd), world, cell.timeoutSec * 1000)
    return assess(cell, world, run)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
  }
}

function limits(options, selected = hosts) {
  const calls = Number(options['max-sessions']), seconds = Number(options['max-seconds'])
  const usd = selected.includes('claude') ? Number(options['claude-usd']) : null
  if (!options['paid-call'] || !positive(calls) || !positive(seconds) || !options.profiles) {
    throw Error('Live runs require --paid-call --profiles DIR --max-sessions N --max-seconds N')
  }
  if (usd !== null && (!Number.isFinite(usd) || usd <= 0)) throw Error('Claude requires --claude-usd N')
  return { calls, seconds, usd }
}

function readCampaign(dir) {
  const meta = json(path.join(dir, 'campaign.json'))
  const rows = []
  for (const cell of meta.plan.cells) {
    if (!/^[a-z0-9.-]+$/.test(cell.key)) throw Error('Invalid key')
    const file = path.join(dir, cell.key + '.json')
    if (fs.existsSync(file)) {
      const row = json(file)
      if (row.key !== cell.key) throw Error('Mismatched row')
      rows.push(row)
    }
  }
  return { ...meta, rows }
}

async function run(plan, options, execute = invoke) {
  const { calls, seconds, usd } = limits(options, plan.hosts)
  if (plan.cells.some(c => seconds < c.timeoutSec)) throw Error('Batch is shorter than a session cap')
  const dir = path.resolve(options.out)
  const settings = preflight(options, plan.hosts)
  const meta = { plan, packages: settings.packages, claudeUsd: usd, profile: hash(settings.profiles) }
  if (!options.resume) {
    fs.mkdirSync(dir, { mode: 0o700 })
    write(path.join(dir, 'campaign.json'), meta)
  } else if (hash(json(path.join(dir, 'campaign.json'))) !== hash(meta)) throw Error('Campaign or packages changed')
  const lock = path.join(dir, '.running')
  write(lock, { pid: process.pid })
  let started = 0
  const deadline = performance.now() + seconds * 1000
  try {
    for (const cell of plan.cells) {
      const file = path.join(dir, cell.key + '.json')
      if (fs.existsSync(file)) continue
      if (started >= calls || (started && deadline - performance.now() < cell.timeoutSec * 1000)) break
      const pending = file + '.started'
      write(pending, { key: cell.key, startedAt: new Date().toISOString() })
      started++
      const row = await attempt(cell, settings, usd, execute)
      write(file, row)
      if (row.critical || row.status === 'invalid' || row.reason === 'limit') break
    }
  } finally { fs.unlinkSync(lock) }
  return readCampaign(dir)
}

module.exports = { prepareProfiles, installLocal, ports, preflight, workspace, fixture, command, invoke, attempt, limits, run, readCampaign, write }
