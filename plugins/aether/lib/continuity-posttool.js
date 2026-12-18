'use strict'

// The PostToolUse handlers of the continuity system (spec 030 R9, R40): dispatches posttool handlers and reminds that state goes to continuity.
// Family: continuity.

const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { commandSegments, dropWrappers, nameOf, redirectTargets } = require('./bash-parse.js')
const { isAetherSession, LEAD_AGENT } = require('./session.js')
const treeCheck = require('./tree-check.js')
const skillRegistry = require('./skill-registry.js')
const skillReview = require('./skill-review.js')
const skillRepeat = require('./skill-repeat.js')
const { isSpanish, memoryDir, continuityDir, readNote } = require('./continuity-store.js')

const REMINDER_EN =
  "Claude's memory keeps only what lasts: preferences and lessons. The state of a version, a branch or a task goes to the continuity note, which Aether writes by itself; do not record it in the memory."
const REMINDER_ES =
  'La memoria de Claude guarda solo lo que dura: preferencias y lecciones. El estado de una versión, una rama o una tarea va a la nota de continuidad, que Aether escribe sola; no lo registres en la memoria.'

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit'])

function memoryReminder(input, ctx = {}) {
  if (!input || typeof input !== 'object') return null
  if (!WRITE_TOOLS.has(input.tool_name)) return null
  const filePath = input.tool_input?.file_path
  if (typeof filePath !== 'string' || filePath === '') return null

  const fullPath = path.resolve(input.cwd || '.', filePath)
  const memDir = path.resolve(memoryDir({ cwd: input.cwd, env: ctx.env, home: ctx.home }))
  const contDir = path.join(memDir, 'continuity')

  const relMem = path.relative(memDir, fullPath)
  if (relMem === '' || relMem.startsWith('..') || path.isAbsolute(relMem)) return null

  const relCont = path.relative(contDir, fullPath)
  if (relCont === '' || (!relCont.startsWith('..') && !path.isAbsolute(relCont))) return null

  return isSpanish(ctx.env) ? REMINDER_ES : REMINDER_EN
}

const DIRECT_EDIT_LIMIT = 3
const DIRECT_READ_LIMIT = 10
const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'jq', 'sed', 'awk', 'grep', 'egrep', 'fgrep'])
const SEARCHERS = new Set(['rg', 'find', 'fd'])

function under(dir, file) {
  const rel = path.relative(path.resolve(dir), file)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function isExemptPath(filePath, cwd, input, ctx) {
  const abs = path.resolve(cwd, filePath)
  const segments = (under(cwd, abs) ? path.relative(cwd, abs) : abs).split(path.sep)
  if (segments.some((part) => ['.aether', '.specify', 'specs', 'docs'].includes(part))) return true
  if (['README.md', 'CLAUDE.md', 'AGENTS.md'].includes(path.basename(abs)) || abs === '/dev/null') return true
  const config = ctx.env?.CLAUDE_CONFIG_DIR || path.join(ctx.home || os.homedir(), '.claude')
  return under(config, abs) || under(memoryDir({ cwd, env: ctx.env, home: ctx.home }), abs) ||
    (typeof input.scratchpad_dir === 'string' && input.scratchpad_dir !== '' && under(path.dirname(input.scratchpad_dir), abs))
}

// A word that is NAME=value, read as a shell assignment (issue 376).
const SHELL_ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/
// The patch files that a Bash command reads are small: a bigger one is not read at all.
const MAX_PATCH_BYTES = 1024 * 1024

// Expands the $NAME and ${NAME} of a shell word from the literal values that this command assigned, and from TMPDIR.
// A variable with no known value makes the word unknown (null), so a target through it is not counted (issue 376).
function expandWord(word, vars) {
  if (typeof word !== 'string') return null
  let known = true
  const out = word.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (whole, braced, bare) => {
    const value = vars.get(braced || bare)
    if (value === undefined) known = false
    return value ?? ''
  })
  return known && !/[$`]/.test(out) ? out : null
}

// Walks the simple commands of a Bash line in order, with the base directory each one runs in (after cd) and the
// shell variables that the earlier lines of the command set. A line of NAME=value words only sets variables.
function eachSegment(command, cwd, visit, vars = new Map()) {
  let base = cwd
  for (const segment of commandSegments(typeof command === 'string' ? command : '')) {
    if (segment.length && segment.every((word) => SHELL_ASSIGN.test(word))) {
      for (const word of segment) {
        const [, name, value] = SHELL_ASSIGN.exec(word)
        const expanded = expandWord(value, vars)
        if (expanded === null) vars.delete(name)
        else vars.set(name, expanded)
      }
      continue
    }
    const words = dropWrappers(segment)
    if (!words.length) continue
    const name = nameOf(words[0])
    visit(segment, words, name, base, vars)
    if (name === 'cd') {
      const dir = words.slice(1).find((word) => !word.startsWith('-'))
      if (dir) base = path.resolve(base, dir)
    }
  }
}

const PYTHON = /^python(\d+(\.\d+)?)?$/
const JS_WRITE_CALLS = new Set(['writeFileSync', 'appendFileSync'])
// open(path, mode) and Path(path).write_text / write_bytes, with a literal path or a name (groups 2-3 and 5).
const PY_OPEN = /\bopen\(\s*(?:(['"])(.*?)\1|([A-Za-z_]\w*))\s*,\s*(?:mode\s*=\s*)?(['"])([^'"]*)\4/g
const PY_PATH = /\bPath\(\s*(?:(['"])(.*?)\1|([A-Za-z_]\w*))\s*\)\s*\.\s*write_(?:text|bytes)\s*\(/g
// Perl switches whose letters after them are their argument, so a cluster stops there.
const PERL_ARG = new Set(['I', 'M', 'm', 'x', 'C', 'd', 'F', 'D'])

// The paths of the file-writing calls of a JavaScript snippet (node -e): writeFileSync or appendFileSync called with a
// string literal as first argument. Strings, comments and identifiers inside them are text, not calls (issue 376).
function jsWriteLiterals(code) {
  const out = []
  const n = code.length
  const isIdent = (ch) => ch !== undefined && /[A-Za-z0-9_$]/.test(ch)
  const blank = (at) => {
    let k = at
    while (k < n && /\s/.test(code[k])) k++
    return k
  }
  // A string or template from its quote: its value, whether it is literal (no ${ inside), and where it ends.
  const readString = (at) => {
    const quote = code[at]
    let value = ''
    let literal = true
    for (let j = at + 1; j < n; j++) {
      const ch = code[j]
      if (ch === '\\' && j + 1 < n) value += code[++j]
      else if (ch === quote) return { value, literal, end: j + 1 }
      else if (quote === '`' && ch === '$' && code[j + 1] === '{') {
        literal = false
        value += ch
      } else value += ch
    }
    return { value, literal: false, end: n }
  }
  let i = 0
  while (i < n) {
    const ch = code[i]
    if (ch === '/' && code[i + 1] === '/') {
      const end = code.indexOf('\n', i)
      i = end === -1 ? n : end
    } else if (ch === '/' && code[i + 1] === '*') {
      const end = code.indexOf('*/', i + 2)
      i = end === -1 ? n : end + 2
    } else if (ch === '"' || ch === "'" || ch === '`') {
      i = readString(i).end
    } else if (/[A-Za-z_$]/.test(ch) && !isIdent(code[i - 1])) {
      let j = i
      while (j < n && isIdent(code[j])) j++
      if (JS_WRITE_CALLS.has(code.slice(i, j))) {
        const open = blank(j)
        const first = code[open] === '(' ? blank(open + 1) : -1
        if (first !== -1 && /["'`]/.test(code[first] ?? '')) {
          const str = readString(first)
          const after = blank(str.end)
          if (str.literal && (code[after] === ',' || code[after] === ')')) out.push(str.value)
        }
      }
      i = j
    } else i++
  }
  return out
}

// The script that a Python command runs: the word after -c, or a heredoc that it reads from stdin (`python3 -`,
// or no script file at all). Null when it runs a file (issue 376).
function pythonScript(args, segment) {
  const c = args.indexOf('-c')
  if (c !== -1) return typeof args[c + 1] === 'string' ? args[c + 1] : null
  const positional = args.filter((word) => word === '-' || !word.startsWith('-'))
  if (positional.length > 0 && positional[0] !== '-') return null
  const bodies = segment.heredocs || []
  return bodies.length ? bodies.map((body) => body.text).join('\n') : null
}

// A Python line with its comment removed: a # outside quotes starts one.
function stripPyComment(line) {
  let quote = null
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '#') return line.slice(0, i)
  }
  return line
}

// The files that a Python script writes: open(...) with a write mode (w, a, x or +) and Path(...).write_text or
// write_bytes, whose path is a string literal or a name assigned a string literal earlier in the script (issue 376).
function pythonWrites(args, segment, base) {
  const script = pythonScript(args, segment)
  if (script === null) return []
  const names = new Map()
  const out = []
  for (const raw of script.split('\n')) {
    const line = stripPyComment(raw)
    const literal = /^\s*([A-Za-z_]\w*)\s*=\s*(['"])([^'"]*)\2\s*$/.exec(line)
    if (literal) {
      names.set(literal[1], literal[3])
      continue
    }
    const reassigned = /^\s*([A-Za-z_]\w*)\s*=(?!=)/.exec(line)
    if (reassigned) names.delete(reassigned[1])
    for (const match of line.matchAll(PY_OPEN)) {
      const file = match[2] ?? names.get(match[3])
      if (file !== undefined && /[wax+]/.test(match[5])) out.push(file)
    }
    for (const match of line.matchAll(PY_PATH)) {
      const file = match[2] ?? names.get(match[3])
      if (file !== undefined) out.push(file)
    }
  }
  return out.map((file) => path.resolve(base, file))
}

// The files that a perl command with an in-place switch (-i, or a cluster such as -pi) edits: the words after its
// script, which is the word after -e or -E, or the script file (issue 376). Without -i it edits nothing.
function perlWrites(args, base, vars) {
  let inplace = false
  let from = -1
  let i = 0
  while (i < args.length && from === -1) {
    const word = args[i]
    if (!word.startsWith('-') || word === '-') {
      // A script file: the words after it are the files.
      from = i + 1
      break
    }
    let script = null
    for (let k = 1; k < word.length; k++) {
      const ch = word[k]
      if (ch === 'i') {
        inplace = true
        break
      }
      if (ch === 'e' || ch === 'E') {
        script = k === word.length - 1 ? 'next' : 'attached'
        break
      }
      if (PERL_ARG.has(ch)) break
    }
    i++
    if (script === 'next') {
      from = i + 1
      break
    }
    if (script === 'attached') from = i
  }
  if (!inplace || from === -1) return []
  const out = []
  for (const word of args.slice(from)) {
    if (word.startsWith('-')) continue
    const file = expandWord(word, vars)
    if (file) out.push(path.resolve(base, file))
  }
  return out
}

// The paths that a unified diff names on its +++ lines, with strip leading components removed; /dev/null names none.
function patchPaths(text, strip) {
  const out = []
  for (const line of text.split('\n')) {
    if (!line.startsWith('+++ ')) continue
    const file = line.slice(4).split('\t')[0].trim()
    if (file === '' || file === '/dev/null') continue
    const parts = file.split('/')
    if (parts.length <= strip) continue
    out.push(parts.slice(strip).join('/'))
  }
  return out
}

// A patch file that is read from disk, when it is a small file; null otherwise. Nothing is run.
function readSmall(file) {
  try {
    const stat = fs.statSync(file)
    return stat.isFile() && stat.size <= MAX_PATCH_BYTES ? fs.readFileSync(file, 'utf8') : null
  } catch {
    return null
  }
}

// The files that git apply or patch writes. Read-only modes write none; the input is the file named (after <, -i or,
// for git apply, as its word) or else the heredoc of the segment; a patch from stdin with no heredoc is unknown.
function patchFiles(rest, segment, base, vars, tool) {
  const readOnly = tool === 'git' ? ['--check', '--stat', '--numstat', '--summary'] : ['--dry-run']
  if (rest.some((word) => readOnly.includes(word))) return []
  let strip = 1
  let explicit = false
  let file = null
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]
    if (word === '<' || (tool === 'patch' && (word === '-i' || word === '--input'))) {
      explicit = true
      file = expandWord(rest[++i], vars)
    } else if (tool === 'patch' && word.startsWith('--input=')) {
      explicit = true
      file = expandWord(word.slice('--input='.length), vars)
    } else if (/^-p\d*$/.test(word)) {
      const digits = word.length > 2 ? word.slice(2) : rest[++i]
      strip = /^\d+$/.test(digits ?? '') ? Number(digits) : NaN
    } else if (tool === 'git' && !explicit && !word.startsWith('-')) {
      explicit = true
      file = expandWord(word, vars)
    }
  }
  if (Number.isNaN(strip)) return []
  let text = null
  if (explicit && file !== '-') {
    if (file === null) return []
    text = readSmall(path.resolve(base, file))
  } else if (segment.heredocs && segment.heredocs.length) {
    text = segment.heredocs.map((body) => body.text).join('')
  }
  if (text === null) return []
  return patchPaths(text, strip).map((target) => path.resolve(base, target))
}

// The files that a command writes through its own program: node -e, python, perl -i, git apply and patch (issue 376).
// Each is an absolute path. A command that is not one of these writes none through its arguments.
function scriptWrites(name, words, segment, base, vars) {
  const args = words.slice(1)
  if (name === 'node') {
    const at = args.findIndex((word) => word === '-e' || word === '--eval' || word.startsWith('--eval='))
    if (at === -1) return []
    const code = args[at].startsWith('--eval=') ? args[at].slice('--eval='.length) : args[at + 1]
    return typeof code === 'string' ? jsWriteLiterals(code).map((file) => path.resolve(base, file)) : []
  }
  if (PYTHON.test(name)) return pythonWrites(args, segment, base)
  if (name === 'perl') return perlWrites(args, base, vars)
  if (name === 'patch') return patchFiles(args, segment, base, vars, 'patch')
  if (name === 'git') {
    let dir = base
    let i = 0
    while (i < args.length && args[i].startsWith('-')) {
      if (args[i] === '-C') {
        const next = expandWord(args[i + 1], vars)
        if (next === null) return []
        dir = path.resolve(dir, next)
      }
      i += ['-C', '-c'].includes(args[i]) ? 2 : 1
    }
    return args[i] === 'apply' ? patchFiles(args.slice(i + 1), segment, dir, vars, 'git') : []
  }
  return []
}

// The files a Bash command writes, each an absolute path, except those under the TMPDIR of the hook's environment:
// redirections, tee, sed -i, cp and mv, and the writes of the scripts above (issue 376). A target held in a variable
// that has no known value is not counted.
function bashWriteTargets(command, cwd, env = {}) {
  const targets = []
  const vars = new Map()
  const tmp = typeof env.TMPDIR === 'string' && env.TMPDIR !== '' ? path.resolve(env.TMPDIR) : null
  if (tmp) vars.set('TMPDIR', tmp)
  eachSegment(command, cwd, (segment, words, name, base, scope) => {
    const args = words.slice(1)
    const plain = args.filter((word) => !word.startsWith('-'))
    const found = redirectTargets(segment).filter((word) => word && !word.startsWith('&'))
    if (name === 'tee') found.push(...plain)
    if (name === 'sed' && args.some((word) => word === '-i' || word.startsWith('-i') || word === '--in-place' || word.startsWith('--in-place='))) found.push(...plain.slice(1))
    if ((name === 'cp' || name === 'mv') && plain.length) found.push(plain[plain.length - 1])
    for (const word of found) {
      const file = expandWord(word, scope)
      if (file) targets.push(path.resolve(base, file))
    }
    targets.push(...scriptWrites(name, words, segment, base, scope))
  }, vars)
  return tmp ? targets.filter((target) => !under(tmp, target)) : targets
}

function isDirectEdit(input, ctx) {
  const cwd = input.cwd || '.'
  const tool = input.tool_name
  const file = tool === 'NotebookEdit' ? input.tool_input?.notebook_path : input.tool_input?.file_path
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool)) return typeof file === 'string' && file !== '' && !isExemptPath(file, cwd, input, ctx)
  return tool === 'Bash' && bashWriteTargets(input.tool_input?.command, cwd, ctx.env || {}).some((target) => !isExemptPath(target, cwd, input, ctx))
}

function isDirectRead(input, ctx) {
  const cwd = input.cwd || '.'
  const tool = input.tool_name
  if (tool === 'Read') return typeof input.tool_input?.file_path === 'string' && input.tool_input.file_path !== '' && !isExemptPath(input.tool_input.file_path, cwd, input, ctx)
  if (tool === 'Grep' || tool === 'Glob') {
    const file = input.tool_input?.path
    return !(typeof file === 'string' && file !== '' && isExemptPath(file, cwd, input, ctx))
  }
  if (tool !== 'Bash' || isDirectEdit(input, ctx)) return false
  let counted = false
  eachSegment(input.tool_input?.command, cwd, (segment, words, name, base) => {
    let args = words.slice(1)
    let search = SEARCHERS.has(name)
    if (name === 'git') {
      let i = 0
      while (i < args.length && args[i].startsWith('-')) i += ['-C', '-c'].includes(args[i]) ? 2 : 1
      search = ['grep', 'show', 'diff'].includes(args[i])
      args = args.slice(i + 1)
    }
    if (!search && !READERS.has(name)) return
    const paths = args.filter((word) => !word.startsWith('-')).map((word) => path.resolve(base, word)).filter((file) => fs.existsSync(file))
    if ((search && paths.length === 0) || paths.some((file) => !isExemptPath(file, cwd, input, ctx))) counted = true
  })
  return counted
}

function directTurnBudget(input, ctx) {
  if (!input || input.agent_id || typeof input.session_id !== 'string' || !ctx.dataDir || !isAetherSession(ctx.dataDir, input.session_id)) return null
  try {
    const edit = isDirectEdit(input, ctx)
    const read = isDirectRead(input, ctx)
    if (!edit && !read) return null
    const note = readNote(continuityDir({ cwd: input.cwd, env: ctx.env, home: ctx.home }), input.session_id)
    const noteAt = typeof note?.updatedAt === 'number' ? note.updatedAt : 0
    const hash = (value) => createHash('sha256').update(value).digest('hex')
    const session = hash(input.session_id)
    const key = hash(JSON.stringify([typeof input.prompt_id === 'string' ? input.prompt_id : null, noteAt]))
    const dir = path.join(ctx.dataDir, 'continuity')
    const prefix = `${session}.`
    const file = path.join(dir, `${prefix}${key}.log`)
    const marker = path.join(dir, `${prefix}${key}.notice`)
    fs.mkdirSync(dir, { recursive: true })
    let created = false
    try {
      // Elect one caller to prune; existing logs are never truncated or replaced.
      fs.closeSync(fs.openSync(file, 'wx'))
      created = true
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    if (created) {
      const staleBefore = Date.now() - 30 * 24 * 60 * 60 * 1000
      for (const name of fs.readdirSync(dir)) {
        if (!/^[a-f0-9]{64}\.[a-f0-9]{64}\.(log|notice)$/.test(name)) continue
        const target = path.join(dir, name)
        if (target === file || target === marker) continue
        try {
          if (name.startsWith(prefix) || fs.statSync(target).mtimeMs < staleBefore) fs.unlinkSync(target)
        } catch (error) {
          if (error.code !== 'ENOENT') throw error
        }
      }
    }
    // One small O_APPEND write per counted call preserves concurrent increments.
    fs.appendFileSync(file, edit ? 'edit\n' : 'read\n', { flag: 'a' })
    const lines = fs.readFileSync(file, 'utf8').split('\n')
    const edits = lines.filter((line) => line === 'edit').length
    const reads = lines.filter((line) => line === 'read').length
    if (edits >= DIRECT_EDIT_LIMIT || reads >= DIRECT_READ_LIMIT) {
      // Only the exclusive creator returns the notice; EEXIST is caught below.
      fs.closeSync(fs.openSync(marker, 'wx'))
      return isSpanish(ctx.env)
        ? 'Aether: se alcanzó el límite del camino directo en este turno (3 ediciones propias de código o pruebas, o 10 lecturas o búsquedas en el código). Según los tres caminos, el resto de este trabajo pasa a una tarea delegada (Agent, con un encargo AETHER-TASK), salvo que el dueño te haya pedido hacerlo a ti.'
        : 'Aether: the direct-path limit for this turn was reached (3 own edits to code or tests, or 10 reads or searches in the code). By the three paths, the rest of this work goes to a delegate task (Agent, with an AETHER-TASK brief), unless the owner asked you to do it yourself.'
    }
    return null
  } catch { return null }
}

// Spec 062 R9 b: after a Bash command that takes work to main (merge-main) or pushes (push), the git hygiene sweep runs in
// the Lead's own session and its line goes to the Lead's context. Any other command, a subagent and a plain session do
// nothing: no fetch, no stamp, no line. The command is first read by a cheap test here, so that git-hygiene.js (and the
// guard it asks) is loaded only for a command with a git or gh word followed by push, merge or pull in its segment.
const LAND_TOOLS = new Set(['git', 'gh'])
const LAND_VERBS = new Set(['push', 'merge', 'pull'])

function mayLand(command) {
  return commandSegments(command).some((words) => {
    const argv = dropWrappers(words)
    const at = argv.findIndex((word) => LAND_TOOLS.has(nameOf(word)))
    return at !== -1 && argv.slice(at + 1).some((word) => LAND_VERBS.has(word))
  })
}

function hygienePostLanding(input, ctx = {}) {
  if (!input || input.tool_name !== 'Bash' || input.agent_id) return null
  if (input.agent_type !== undefined && input.agent_type !== '' && input.agent_type !== LEAD_AGENT) return null
  const command = input.tool_input?.command
  if (typeof command !== 'string' || typeof input.session_id !== 'string' || !ctx.dataDir || !isAetherSession(ctx.dataDir, input.session_id)) return null
  if (!mayLand(command)) return null
  const cwd = input.cwd || '.'
  const { landsWork, sweep } = require('./git-hygiene.js')
  if (!landsWork(command, cwd, ctx.env)) return null
  const env = ctx.env ?? process.env
  const { line } = sweep(cwd, { sessionId: input.session_id, env, spanish: isSpanish(env), dataDir: ctx.dataDir })
  return line || null
}

const HANDLERS = [
  directTurnBudget,
  memoryReminder,
  treeCheck.posttool,
  skillRegistry.posttool,
  skillReview.posttool,
  skillRepeat.posttool,
  hygienePostLanding,
]

function posttool(input, ctx = {}) {
  const texts = []
  for (const handler of HANDLERS) {
    try {
      const text = handler(input, ctx)
      if (typeof text === 'string' && text !== '') {
        texts.push(text)
      }
    } catch {
      // Ignore a handler that throws
    }
  }
  return texts.length > 0 ? { additionalContext: texts.join('\n\n') } : null
}

module.exports = {
  HANDLERS,
  DIRECT_EDIT_LIMIT,
  DIRECT_READ_LIMIT,
  hygienePostLanding,
  memoryReminder,
  posttool,
  REMINDER_EN,
  REMINDER_ES,
}
