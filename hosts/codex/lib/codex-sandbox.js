'use strict'

// Test commands on Codex run in Bubblewrap: no network, no environment, and a throwaway layer over the tree, so a
// test can write without changing the reviewed commit. From aether-codex 7d189a8, plugins/aether-codex/lib/sandbox.js
// (runTest); Linux and WSL2 only.
// Family: host.

const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

// The git folder of a linked worktree lives outside its tree: it is mounted read-only so that git still answers.
function gitCommonDir(cwd) {
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const dir = r.status === 0 ? r.stdout.trim() : ''
  return dir && !dir.startsWith(`${cwd}${path.sep}`) ? dir : null
}

function argvOf(command, cwd, env = process.env) {
  const tree = fs.realpathSync(cwd)
  const args = [
    '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
    '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64',
    '--ro-bind-try', '/etc/passwd', '/etc/passwd', '--ro-bind-try', '/etc/group', '/etc/group',
    '--ro-bind', process.execPath, '/tools/node',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/tmp/home',
    '--setenv', 'HOME', '/tmp/home', '--setenv', 'TMPDIR', '/tmp', '--setenv', 'LANG', 'C.UTF-8',
    '--setenv', 'PATH', '/tools:/work/node_modules/.bin:/usr/local/bin:/usr/bin:/bin',
    '--setenv', 'CI', '1', '--setenv', 'PYTHONDONTWRITEBYTECODE', '1',
    '--overlay-src', tree, '--tmp-overlay', '/work', '--chdir', '/work',
  ]
  const common = gitCommonDir(tree)
  if (common) args.push('--ro-bind', common, common)
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue
    const file = path.join(dir, 'npm')
    if (!fs.existsSync(file) || !fs.realpathSync(file).endsWith('/npm/bin/npm-cli.js')) continue
    args.push('--ro-bind', path.resolve(fs.realpathSync(file), '../..'), '/tools/npm-lib',
      '--symlink', 'npm-lib/bin/npm-cli.js', '/tools/npm', '--symlink', 'npm-lib/bin/npx-cli.js', '/tools/npx')
    break
  }
  return [...args, '--', '/bin/sh', '-c', command]
}

// The shape of spawnSync, as the port asks. Without bwrap nothing runs: the answer carries the error.
function runShell(command, options = {}) {
  const { env, shell, ...rest } = options
  const result = spawnSync('bwrap', argvOf(command, options.cwd || process.cwd(), env || process.env), { ...rest, env: { PATH: (env || process.env).PATH || '/usr/bin:/bin', LANG: 'C.UTF-8' } })
  if (result.error && result.error.code === 'ENOENT') {
    result.error = Object.assign(new Error('Bubblewrap (bwrap) is missing: the tests cannot run isolated'), { code: 'ENOENT' })
  }
  return result
}

module.exports = { runShell, argvOf }
