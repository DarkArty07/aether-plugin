// Installs the `aeth-ext` stub: a small POSIX sh script that starts the launcher of the newest installed aether-ext
// release. The stub looks for the launcher each time it runs, so it never goes stale. It carries a marker line, which is
// how this module knows a file is its own: it replaces its own stub and refuses anything else of the same name.
// It writes only inside the directory it is given, and never edits a shell file.

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const MARKER = '# aether-ext-setup stub'
export const STUB_NAME = 'aeth-ext'
const EXIT_USAGE = 2
const EXIT_TAKEN = 3
const STUB_MODE = 0o755
// A stub is a few lines; a file larger than this is not one, and is not read.
const MAX_STUB_BYTES = 64 * 1024
// A version directory of the plugin cache: 0.12.3, not a commit hash. The stub's glob applies the same rule.
const RELEASE_DIRECTORY = /^\d+\.\d+\.\d+$/

// A failure with the exit code the bin gives: 2 for a usage mistake, 3 for a file that is taken.
export class SetupError extends Error {
  constructor(message, exitCode) {
    super(message)
    this.name = 'SetupError'
    this.exitCode = exitCode
  }
}

// The stub is POSIX sh. It lists the launchers of the installed releases as `<version> <path>` lines, takes the highest
// version by `sort -V` and runs it with every argument. On a tie of versions the lower path wins: the lines are sorted
// by path first, and the stable sort by version keeps that order. The rule is the one newestLauncher applies in
// JavaScript, and the two have to change together.
export function renderStub() {
  return `#!/bin/sh
${MARKER}
# Starts the aeth-ext session with the launcher of the newest installed aether-ext release. aether-ext-setup wrote it and
# replaces it when it runs again; a file without the marker line above is never touched.
config="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
newest=$(
  for launcher in "$config"/plugins/cache/*/aether-ext/[0-9]*.[0-9]*.[0-9]*/launcher/aeth-ext; do
    [ -f "$launcher" ] && [ -x "$launcher" ] || continue
    version=\${launcher%/launcher/aeth-ext}
    version=\${version##*/}
    case "$version" in
      *[!0-9.]*|'') continue ;;
    esac
    printf '%s %s\\n' "$version" "$launcher"
  done | LC_ALL=C sort -t' ' -k2 | LC_ALL=C sort -s -t' ' -k1,1Vr | head -n 1
)
if [ -z "$newest" ]; then
  echo "aeth-ext: the aether-ext plugin is not installed. Install it with /plugin install aether-ext and run /aether-ext:setup." >&2
  exit 1
fi
exec "\${newest#* }" "$@"
`
}

const homeOf = (env) => env.HOME || os.homedir()
const configDirOf = (env) => env.CLAUDE_CONFIG_DIR || path.join(homeOf(env), '.claude')

// A `--dir` that starts with ~ is in HOME: a shell expands it, but a quoted one (or fish's) reaches here as it is.
function expandHome(dir, home) {
  if (dir === '~') return home
  return dir.startsWith('~/') ? path.join(home, dir.slice(2)) : dir
}

function statOrNull(file, follow = true) {
  try {
    return follow ? fs.statSync(file) : fs.lstatSync(file)
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
    throw err
  }
}

function isExecutableFile(file) {
  try {
    const stat = fs.statSync(file)
    return stat.isFile() && (stat.mode & 0o111) !== 0
  } catch {
    return false
  }
}

// Whether the file, followed through links, has the marker as a line of its own.
function hasMarker(file) {
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > MAX_STUB_BYTES) return false
    return fs.readFileSync(file, 'utf8').split('\n').includes(MARKER)
  } catch {
    return false
  }
}

// What a path holds: nothing ('free'), a stub of this command ('own') or something else ('foreign': another file, a
// link, a directory). A link is never its own, even when it leads to a stub.
function classify(file) {
  const stat = statOrNull(file, false)
  if (!stat) return 'free'
  return stat.isFile() && hasMarker(file) ? 'own' : 'foreign'
}

function pathEntries(env) {
  return (env.PATH || '').split(path.delimiter).filter(Boolean).map((entry) => path.resolve(entry))
}

// The first executable of that name on the PATH that is not a stub of this command, or null.
function foreignOnPath(name, env) {
  for (const entry of pathEntries(env)) {
    const candidate = path.join(entry, name)
    if (isExecutableFile(candidate) && !hasMarker(candidate)) return candidate
  }
  return null
}

// The path with its links resolved as far as it exists, so that a directory not made yet compares like one that is.
function canonical(target) {
  const rest = []
  let current = path.resolve(target)
  for (;;) {
    try {
      return path.join(fs.realpathSync(current), ...rest)
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return path.resolve(target)
      rest.unshift(path.basename(current))
      current = parent
    }
  }
}

function isOnPath(dir, env) {
  const wanted = canonical(dir)
  return pathEntries(env).some((entry) => canonical(entry) === wanted)
}

// The directories of a directory, without the hidden ones, as the stub's glob has them. A directory that cannot be listed
// has none, and an entry that cannot be read is left out by itself.
function subdirectories(dir) {
  let entries
  try {
    entries = fs.readdirSync(dir)
  } catch {
    return []
  }
  return entries.filter((entry) => {
    if (entry.startsWith('.')) return false
    try {
      return fs.statSync(path.join(dir, entry)).isDirectory()
    } catch {
      return false
    }
  })
}

// Compares two release numbers like 0.10.0 and 0.9.0 by their parts, as `sort -V` does in the stub.
function compareReleases(a, b) {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i]
  }
  return 0
}

// The launcher of the newest installed release, or null: { launcher, version }. On a tie of versions the launcher whose
// path sorts first wins, as the stub does. It never throws: an entry that cannot be read is skipped by itself, and the
// result says what the stub would run now.
export function newestLauncher(configDir) {
  const cache = path.join(configDir, 'plugins', 'cache')
  const found = []
  for (const market of subdirectories(cache)) {
    const plugin = path.join(cache, market, 'aether-ext')
    for (const version of subdirectories(plugin).filter((entry) => RELEASE_DIRECTORY.test(entry))) {
      const launcher = path.join(plugin, version, 'launcher', STUB_NAME)
      if (isExecutableFile(launcher)) found.push({ launcher, version })
    }
  }
  if (found.length === 0) return null
  found.sort((a, b) => compareReleases(b.version, a.version) || (a.launcher < b.launcher ? -1 : a.launcher > b.launcher ? 1 : 0))
  return found[0]
}

const SAFE_PATH = /^[A-Za-z0-9_./+~-]+$/
const singleQuoted = (text) => `'${text.replace(/'/g, `'\\''`)}'`

// The line that puts the directory on the PATH, for each shell. It is only printed; no shell file is edited.
function shellHint(dir) {
  const safe = SAFE_PATH.test(dir)
  const bash = safe ? `export PATH="${dir}:$PATH"` : `export PATH=${singleQuoted(dir)}":$PATH"`
  const fish = safe ? dir : singleQuoted(dir)
  return [
    `${dir} may not be on your PATH. Add it with one line:`,
    `  bash, in ~/.bashrc: ${bash}`,
    `  zsh, in ~/.zshrc: ${bash}`,
    `  fish, once: fish_add_path ${fish}`,
  ].join('\n')
}

function writeNew(file, text) {
  let fd
  try {
    fd = fs.openSync(file, 'wx', STUB_MODE)
  } catch (err) {
    if (err.code === 'EEXIST') throw taken(`${file} appeared while this ran, and it is not a stub of this command.`)
    throw err
  }
  try {
    fs.fchmodSync(fd, STUB_MODE)
    fs.writeFileSync(fd, text)
  } catch (err) {
    fs.closeSync(fd)
    fs.rmSync(file, { force: true })
    throw err
  }
  fs.closeSync(fd)
}

// A stub replaced in place: written whole to a temporary file of the same directory, then renamed over, so a reader of
// the old stub never sees half of the new one. The check is made once more before the rename.
function replaceOwn(file, text) {
  const temporary = path.join(path.dirname(file), `.${STUB_NAME}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`)
  writeNew(temporary, text)
  try {
    if (classify(file) !== 'own') throw taken(`${file} changed while this ran, and it is not a stub of this command.`)
    fs.renameSync(temporary, file)
  } catch (err) {
    fs.rmSync(temporary, { force: true })
    throw err
  }
}

function taken(message) {
  return new SetupError(`${message} Nothing was written.`, EXIT_TAKEN)
}

// Installs the stub in `dir` (default ~/.local/bin), or with `check` says what would happen and writes nothing. The
// result is the one JSON object of the bin. Throws SetupError: 2 for a usage mistake, 3 when the name is taken.
export function setup({ dir, check = false, env = process.env } = {}) {
  const home = homeOf(env)
  if (dir !== undefined && (typeof dir !== 'string' || dir === '')) {
    throw new SetupError('--dir needs a directory', EXIT_USAGE)
  }
  const target = path.resolve(dir === undefined ? path.join(home, '.local', 'bin') : expandHome(dir, home))
  const stat = statOrNull(target)
  if (stat && !stat.isDirectory()) throw new SetupError(`--dir ${target} is not a directory`, EXIT_USAGE)

  const file = path.join(target, STUB_NAME)
  const state = classify(file)
  if (state === 'foreign') throw taken(`${file} exists and is not a stub of this command.`)
  const other = foreignOnPath(STUB_NAME, env)
  if (other) throw taken(`${other} is already a command on your PATH, and it is not a stub of this command.`)

  if (!check) {
    try {
      fs.mkdirSync(target, { recursive: true })
    } catch (err) {
      if (err.code === 'EEXIST' || err.code === 'ENOTDIR') {
        throw new SetupError(`--dir ${target} is not a directory, and one cannot be made there`, EXIT_USAGE)
      }
      throw err
    }
    if (state === 'own') replaceOwn(file, renderStub())
    else writeNew(file, renderStub())
  }
  const release = newestLauncher(configDirOf(env))
  return {
    path: file,
    dir: target,
    onPath: isOnPath(target, env),
    shellHint: shellHint(target),
    replaced: state === 'own',
    written: !check,
    launcher: release ? release.launcher : null,
    launcherVersion: release ? release.version : null,
  }
}
