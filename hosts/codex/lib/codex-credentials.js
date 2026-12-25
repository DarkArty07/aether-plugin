'use strict'

// The only thing Codex's guard adds to what may be read: credential files. It judges the files a command would read,
// resolved (cd, ~, links, globs), and never the text of a search pattern: a search that names `.env` or `.claude/`
// reads neither. It replaces lib/private-paths.js of aether-codex 7d189a8.
// Family: host.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const guard = require('./guard.js')

// These never put a file's content in front of the model.
const NO_CONTENT = new Set(['echo', 'printf', 'ls', 'stat', 'test', '[', '[[', 'touch', 'rm', 'mkdir', 'rmdir', 'chmod', 'chown', 'which', 'type', 'basename', 'dirname', 'realpath', 'readlink', 'true', 'false'])
const GIT_NO_CONTENT = new Set(['ls-files', 'ls-tree', 'status', 'check-ignore', 'add', 'rm', 'branch', 'rev-parse'])
// The flags that take the next word as their value, by search tool.
const SEARCH = {
  grep: { short: 'efABCmdD', long: ['regexp', 'file', 'context', 'after-context', 'before-context', 'max-count', 'include', 'exclude', 'exclude-dir', 'label', 'directories', 'devices', 'binary-files'] },
  rg: { short: 'efABCmgtTMEjdr', long: ['regexp', 'file', 'context', 'after-context', 'before-context', 'max-count', 'glob', 'iglob', 'type', 'type-not', 'type-add', 'max-depth', 'max-columns', 'encoding', 'sort', 'sortr', 'replace', 'colors', 'color', 'threads', 'max-filesize', 'pre', 'pre-glob', 'ignore-file', 'engine', 'context-separator', 'path-separator'] },
  gitgrep: { short: 'efABCm', long: ['max-depth', 'threads', 'context', 'after-context', 'before-context', 'max-count'] },
}
// The first operand of these is a program, not a file.
const PROGRAM = new Set(['sed', 'awk', 'gawk', 'mawk', 'jq', 'yq'])
const INTERPRETER = /^(python[0-9.]*|node|ruby|perl)$/

function isCredential(file, env) {
  const base = path.basename(file)
  if (/^\.env(\.(?!example$|sample$|template$|dist$)[\w.-]+)?$/.test(base)) return true
  const parent = path.basename(path.dirname(file))
  const codexHome = env.CODEX_HOME || path.join(env.HOME || os.homedir(), '.codex')
  if (base === 'auth.json' && (parent === '.codex' || file === path.join(codexHome, 'auth.json'))) return true
  if (base === '.credentials.json' && parent === '.claude') return true
  if (base === '.netrc' || base === 'oauth_creds.json') return true
  return parent === '.ssh' && base.startsWith('id_') && !base.endsWith('.pub')
}

const escaped = (text) => text.replace(/[.+^${}()|\\]/g, '\\$&')

// The files a word names from `base`: the word, its braces and, for a glob, what it matches. As the shell, a `*` does
// not match a hidden file.
function filesOf(word, base, env) {
  const brace = /^(.*)\{([^{}]*,[^{}]*)\}(.*)$/.exec(word)
  if (brace) return brace[2].split(',').flatMap((part) => filesOf(brace[1] + part + brace[3], base, env))
  const home = env.HOME || os.homedir()
  const expanded = word.replace(/^~(?=\/|$)/, home).replace(/\$\{?HOME\}?/g, home).replace(/\$\{?CODEX_HOME\}?/g, env.CODEX_HOME || path.join(home, '.codex'))
  const full = path.resolve(base, expanded)
  if (!/[*?[]/.test(path.basename(full))) return [full]
  const name = path.basename(full)
  try {
    const match = new RegExp(`^${escaped(name).replace(/\*/g, '.*').replace(/\?/g, '.')}$`)
    return fs.readdirSync(path.dirname(full)).filter((entry) => (name.startsWith('.') || !entry.startsWith('.')) && match.test(entry)).map((entry) => path.join(path.dirname(full), entry))
  } catch {
    return [full]
  }
}

function resolved(file) {
  try {
    return fs.realpathSync(file)
  } catch {
    return file
  }
}

// The files a search reads: its file operands, and the pattern file of -f. The pattern itself is no file.
function searched(args, flags) {
  const files = []
  const operands = []
  let patterned = false
  for (let i = 0; i < args.length; i++) {
    const word = args[i]
    if (word === '--') {
      operands.push(...args.slice(i + 1))
      break
    }
    if (word.startsWith('--')) {
      const [name, value] = word.slice(2).split(/=(.*)/s)
      if (name === 'files') patterned = true
      if (!flags.long.includes(name)) continue
      const given = value ?? args[++i]
      if (name === 'regexp' || name === 'file') patterned = true
      if (name === 'file' && given) files.push(given)
      continue
    }
    if (word.length > 1 && word.startsWith('-')) {
      const at = [...word.slice(1)].findIndex((letter) => flags.short.includes(letter))
      if (at === -1) continue
      const letter = word[at + 1]
      const given = word.slice(at + 2) || args[++i]
      if (letter === 'e' || letter === 'f') patterned = true
      if (letter === 'f' && given) files.push(given)
      continue
    }
    operands.push(word)
  }
  // git grep takes its pattern before `--`: an operand list that starts after it has none to drop.
  return [...files, ...(patterned ? operands : operands.slice(1))]
}

function programOperands(args) {
  const given = args.some((word) => /^-(e|f)$|^--(expression|file|from-file)/.test(word))
  const operands = args.filter((word) => !word.startsWith('-'))
  return given ? operands : operands.slice(1)
}

// The words of one command that name files it reads.
function reads(words) {
  const tool = path.basename(words[0])
  const args = words.slice(1)
  if (NO_CONTENT.has(tool)) return []
  if (tool === 'git') {
    let i = 0
    while (i < args.length && args[i].startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree'].includes(args[i]) ? 2 : 1
    const [sub, ...rest] = args.slice(i)
    if (GIT_NO_CONTENT.has(sub)) return []
    // A commit message and what `git log` searches for are text, not files.
    const files = sub === 'grep' ? searched(rest, SEARCH.gitgrep) : rest.filter((word, at) => !word.startsWith('-') && !['-m', '--message', '--grep', '--author', '-S', '-G'].includes(rest[at - 1]))
    return files.map((word) => word.slice(word.lastIndexOf(':') + 1))
  }
  if (['grep', 'egrep', 'fgrep'].includes(tool)) return searched(args, SEARCH.grep)
  if (tool === 'rg') return searched(args, SEARCH.rg)
  if (PROGRAM.has(tool)) return programOperands(args)
  if (INTERPRETER.test(tool)) {
    const at = args.findIndex((word) => word === '-c' || word === '-e')
    if (at !== -1) return [...String(args[at + 1] || '').matchAll(/['"`]([^'"`\n]+)['"`]/g)].map((m) => m[1])
  }
  if (tool === 'find') {
    if (!args.some((word) => word === '-exec' || word === '-execdir')) return []
    return args.filter((word, i) => args[i - 1] === '-name' || args[i - 1] === '-iname')
  }
  // A file can come inside its word: --flag=file, if=file, form=@file.
  return args.flatMap((word) => {
    const value = word.includes('=') ? [word.slice(word.indexOf('=') + 1)] : []
    return (word.startsWith('-') ? value : [word, ...value]).map((file) => file.replace(/^@/, ''))
  })
}

// The first credential file the command would read, or null.
function credentialRead(command, cwd, env = process.env) {
  let base = cwd
  for (const segment of guard.commandSegments(command)) {
    const words = guard.namedOf(segment)
    if (!words.length) continue
    if (words[0] === 'cd') {
      if (words[1]) base = filesOf(words[1], base, env)[0] || base
      continue
    }
    const at = words[0] === 'git' ? words.indexOf('-C') : -1
    const from = at === -1 ? base : path.resolve(base, words[at + 1] || '.')
    // Input redirections are read whatever the command is.
    const redirected = segment.flatMap((word, i) => (word === '<' ? [segment[i + 1]] : /^<[^<(]/.test(word) ? [word.slice(1)] : []))
    const plain = words.filter((word, i) => !/^</.test(word) && words[i - 1] !== '<')
    for (const word of [...redirected, ...(plain.length ? reads(plain) : [])]) {
      if (!word) continue
      const found = filesOf(word, from, env).find((file) => isCredential(file, env) || isCredential(resolved(file), env))
      if (found) return found
    }
  }
  return null
}

module.exports = { credentialRead, isCredential }
