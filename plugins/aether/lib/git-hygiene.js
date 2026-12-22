'use strict'

// Git hygiene (spec 062): a sweep that removes the linked worktrees and the local and remote branches that the reference
// branch already contains, and fast-forwards the main checkout when nothing else works in it. A removal is `git worktree
// remove` without --force, `git branch -d` (or update-ref -d with the tip checked), and a remote branch goes only under the
// owner's push grant (the same check the guard uses). Nothing unmerged, dirty, locked, in use or recent is removed.
// Family: none.

const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { git, repoPaths, currentBranch } = require('./git.js')
const { isObject, nulEntries, readJsonOrNull, writeFileAtomic } = require('./common.js')
const run = require('./run.js')
const { repoKey } = require('./exam.js')
const { check } = require('./autonomy.js')
const { repoSessions, readMark } = require('./session.js')
const { HARNESS_PROCESSES, harnessProcess, isSpanish } = require('./continuity-store.js')

const DAY_MS = 24 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 15000
const NAMES_SHOWN = 3
// Ignored directories that a build, an install or an editor regenerates, matched by name at any depth (R2 b); a root
// .aether/ that is empty or holds only a tmp/ directory is handled separately in isRegenerable.
const REGENERABLE = new Set(['node_modules', 'dist', 'build', 'coverage', '.next', '.turbo', '.cache', '__pycache__', '.pytest_cache', '.venv', 'target', '.godot'])
// The one file of .godot/ that the Godot editor does not rebuild: the keys and passwords of the export presets (issue 372).
const GODOT_CREDENTIALS = 'export_credentials.cfg'
// What Claude Code writes into a plugin folder each time it loads that plugin with --plugin-dir (R2 b).
const CLAUDE_GENERATED = [/^plugins\/[^/]+\/tsconfig\.json$/, /^plugins\/[^/]+\/\.claude-plugin\/types\//]
// Branch names that never go (R3 a), besides the main branch and the target of origin/HEAD.
const PROTECTED = new Set(['main', 'master', 'develop', 'dev', 'trunk', 'staging', 'production', 'prod', 'stable', 'gh-pages'])
const PROTECTED_PREFIXES = ['release/', 'hotfix/']
// What a merge, rebase, cherry-pick, revert or sequencer leaves in a worktree while it is unfinished (R2 b).
const OPERATION_MARKERS = ['MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']

// The lines the sweep prints, in Spanish or English (R10). Placeholders are %s, filled in order.
const MSG = {
  es: {
    prefix: 'Higiene de git: ',
    more: 'más',
    fetchFailed: 'no pude traer origin (%s); usé las refs de la última vez',
    noRef: 'no encuentro %s, así que no quité nada',
    noProc: 'sin /proc no vi qué procesos usan los worktrees',
    removed: 'quité %s worktree(s) y %s rama(s) que main ya contiene',
    wouldRemove: 'podría quitar %s worktree(s) y %s rama(s) que main ya contiene',
    remoteRemoved: 'borré %s rama(s) remota(s) en origin',
    remoteWould: 'podría borrar %s rama(s) remota(s) en origin',
    advanced: 'adelanté %s %s commit(s)',
    wouldAdvance: 'podría adelantar %s %s commit(s)',
    behind: '%s va %s commit(s) atrás y no avancé: %s',
    unmerged: 'no toqué %s sin fusionar: %s',
    ignored: 'conservé por archivos ignorados: %s',
    remoteCmd: 'sin autorización de push, para borrar en origin: %s',
    ignoredExample: 'p. ej. %s',
    // reasons
    detached: 'HEAD suelto',
    notOnMain: 'está en %s, no en %s',
    dirty: 'tiene cambios sin guardar',
    midOp: 'hay una operación a medias',
    notAncestor: 'tiene commits que la referencia no tiene',
    otherSession: 'otra sesión trabaja en el checkout',
    gitRefused: 'git no avanzó: %s',
    noRefCheck: 'no hay referencia con qué comparar',
    self: 'es el directorio de esta sesión',
    locked: 'bloqueado (locked)',
    unmergedWord: 'sin fusionar',
    unreadable: 'no pude leer su estado: %s',
    dirtyWt: 'sucio: cambios sin guardar',
    ignoredWt: 'archivos ignorados: %s',
    aether: 'bajo .aether/, lo barren las corridas',
    recent: 'reciente',
    inUse: 'en uso',
    notRemoved: 'git no la quitó: %s',
    protectedName: 'protegida',
    published: 'publicada en origin',
    checkedOut: 'abierta en un worktree',
    runOpen: 'su corrida sigue abierta',
    notDeleted: 'no la borré: %s',
    noPushAuth: 'sin autorización de push',
    remoteNotDeleted: 'git no la borró en origin: %s',
    notLinked: 'no es un worktree enlazado de este repositorio',
    cwdOfCommand: 'es el directorio de este comando',
    headNotInCheckout: 'su HEAD no está en el del checkout',
  },
  en: {
    prefix: 'Git hygiene: ',
    more: 'more',
    fetchFailed: 'could not fetch origin (%s); used the refs of the last fetch',
    noRef: 'cannot find %s, so nothing was removed',
    noProc: 'without /proc I could not see which processes use the worktrees',
    removed: 'removed %s worktree(s) and %s branch(es) that main already contains',
    wouldRemove: 'would remove %s worktree(s) and %s branch(es) that main already contains',
    remoteRemoved: 'deleted %s remote branch(es) on origin',
    remoteWould: 'would delete %s remote branch(es) on origin',
    advanced: 'advanced %s %s commit(s)',
    wouldAdvance: 'would advance %s %s commit(s)',
    behind: '%s is %s commit(s) behind and did not advance: %s',
    unmerged: 'did not touch %s unmerged: %s',
    ignored: 'kept for ignored files: %s',
    remoteCmd: 'no push authorization, to delete on origin: %s',
    ignoredExample: 'e.g. %s',
    detached: 'detached HEAD',
    notOnMain: 'is on %s, not on %s',
    dirty: 'has uncommitted changes',
    midOp: 'an operation is unfinished',
    notAncestor: 'has commits the reference lacks',
    otherSession: 'another session works in the checkout',
    gitRefused: 'git did not advance: %s',
    noRefCheck: 'there is no reference to compare with',
    self: 'it is the directory of this session',
    locked: 'locked',
    unmergedWord: 'unmerged',
    unreadable: 'could not read its state: %s',
    dirtyWt: 'dirty: uncommitted changes',
    ignoredWt: 'ignored files: %s',
    aether: 'under .aether/, the runs sweep it',
    recent: 'recent',
    inUse: 'in use',
    notRemoved: 'git did not remove it: %s',
    protectedName: 'protected',
    published: 'published on origin',
    checkedOut: 'checked out in a worktree',
    runOpen: 'its run is still open',
    notDeleted: 'could not delete it: %s',
    noPushAuth: 'no push authorization',
    remoteNotDeleted: 'git did not delete it on origin: %s',
    notLinked: 'not a linked worktree of this repository',
    cwdOfCommand: 'it is the directory of this command',
    headNotInCheckout: 'its HEAD is not in the checkout HEAD',
  },
}

const msg = (spanish, key, ...args) => {
  let i = 0
  return (spanish ? MSG.es : MSG.en)[key].replace(/%s/g, () => String(args[i++]))
}

const realpath = (p) => {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

// True when child is parent or lies under it (both real paths).
const isInside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep)

const firstLine = (text) => (text || '').split('\n').find((line) => line.trim() !== '') || ''

const sha = (cwd, ref) => {
  const r = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd, { allowFail: true })
  return r.status === 0 ? r.stdout : null
}

const isAncestor = (cwd, ancestor, descendant) => git(['merge-base', '--is-ancestor', ancestor, descendant], cwd, { allowFail: true }).status === 0

const commitTime = (cwd, ref) => {
  const r = git(['log', '-1', '--format=%ct', ref], cwd, { allowFail: true })
  const seconds = Number(r.stdout)
  return r.status === 0 && Number.isFinite(seconds) ? seconds * 1000 : 0
}

// The refs under a prefix as { name, tip }, the name without the prefix.
function refList(cwd, prefix) {
  const out = git(['for-each-ref', '--format=%(refname) %(objectname)', prefix], cwd, { allowFail: true })
  if (out.status !== 0) return []
  return out.stdout.split('\n').filter(Boolean).map((line) => {
    const [ref, tip] = line.split(' ')
    return { name: ref.slice(prefix.length), tip }
  })
}

// The oldest entry of a reflog as { sha, at } (at in ms), or null when the ref has no reflog.
function oldestEntry(cwd, ref) {
  const r = git(['reflog', 'show', '--date=unix', '--format=%H %gD', ref], cwd, { allowFail: true })
  const lines = r.status === 0 ? r.stdout.split('\n').filter(Boolean) : []
  const m = lines.length ? /^([0-9a-f]+) .*\{(\d+)\}/.exec(lines[lines.length - 1]) : null
  return m ? { sha: m[1], at: Number(m[2]) * 1000 } : null
}

function remoteExists(mainRoot) {
  return git(['remote'], mainRoot, { allowFail: true }).stdout.split('\n').includes('origin')
}

// The target of origin/HEAD (the remote's default branch), or null.
function defaultBranchName(mainRoot) {
  const r = git(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], mainRoot, { allowFail: true })
  const prefix = 'refs/remotes/origin/'
  return r.status === 0 && r.stdout.startsWith(prefix) ? r.stdout.slice(prefix.length) : null
}

// The local main branch: the target of origin/HEAD when it exists here, else main, else master (R1).
function localMainName(mainRoot, defaultName) {
  return [defaultName, 'main', 'master'].find((name) => name && sha(mainRoot, `refs/heads/${name}`)) ?? null
}

// The reference the sweep compares with (R1): with a remote, the first origin/* of HEAD, main, master that resolves;
// without one, the first local main or master.
function referenceOf(mainRoot, hasRemote) {
  const names = hasRemote ? ['origin/HEAD', 'origin/main', 'origin/master'] : ['main', 'master']
  for (const name of names) {
    const commit = sha(mainRoot, name)
    if (commit) return { name, sha: commit }
  }
  return { name: null, sha: null }
}

// git fetch --prune origin, without prompts and with a time limit (R1). Never throws.
function fetchOrigin(mainRoot, timeoutMs) {
  const r = spawnSync('git', ['fetch', '--prune', 'origin'], {
    cwd: mainRoot,
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    timeout: timeoutMs,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (r.error) return { fetched: false, fetchError: r.error.code === 'ETIMEDOUT' ? 'timeout' : r.error.message }
  if (r.status !== 0) return { fetched: false, fetchError: firstLine(r.stderr).slice(0, 160) || 'git fetch failed' }
  return { fetched: true, fetchError: null }
}

// The linked and main worktrees of the repository (git worktree list), in git's order: the main checkout first.
function listWorktrees(mainRoot) {
  const raw = git(['worktree', 'list', '--porcelain', '-z'], mainRoot, { raw: true }).stdout
  const out = []
  let current = null
  for (const field of nulEntries(raw)) {
    if (field.startsWith('worktree ')) {
      current = { path: field.slice('worktree '.length), head: null, branch: null, locked: false, prunable: false, bare: false }
      out.push(current)
    } else if (current) {
      if (field.startsWith('HEAD ')) current.head = field.slice('HEAD '.length)
      else if (field.startsWith('branch refs/heads/')) current.branch = field.slice('branch refs/heads/'.length)
      else if (field === 'bare') current.bare = true
      else if (field === 'locked' || field.startsWith('locked ')) current.locked = true
      else if (field === 'prunable' || field.startsWith('prunable ')) current.prunable = true
    }
  }
  return out
}

// Dirty: any entry that is not an ignored one (untracked files count). Ignored: the paths git lists as ignored; with
// --ignored=matching a directory that an ignore rule matches is listed whole (node_modules/, .claude-plugin/types/), and an
// ignored file of any other folder is listed on its own (.env).
function worktreeState(dir) {
  const r = git(['status', '--porcelain=v1', '-z', '--ignored=matching'], dir, { raw: true, allowFail: true })
  if (r.status !== 0) return { error: firstLine(r.stderr) || 'git status failed', dirty: true, ignored: [] }
  let dirty = false
  const ignored = []
  for (const entry of nulEntries(r.stdout)) {
    if (entry.startsWith('!! ')) ignored.push(entry.slice(3))
    else dirty = true
  }
  return { dirty, ignored }
}

// True when dirPath is a real directory on disk (not a symlink) and readable; false on any read error.
function isRealDirectory(dirPath) {
  try {
    const st = fs.lstatSync(dirPath)
    return st.isDirectory() && !st.isSymbolicLink()
  } catch {
    return false
  }
}

// True when the root .aether/ of worktreeDir is a real directory that is empty or contains only a real tmp/ directory.
function isRegenerableAetherRoot(worktreeDir) {
  if (!worktreeDir) return false
  const aetherDir = path.join(worktreeDir, '.aether')
  if (!isRealDirectory(aetherDir)) return false
  try {
    const entries = fs.readdirSync(aetherDir)
    if (entries.length === 0) return true
    return entries.length === 1 && entries[0] === 'tmp' && isRealDirectory(path.join(aetherDir, 'tmp'))
  } catch {
    return false
  }
}

// True when an ignored path is something a build regenerates: a directory of the fixed list anywhere on its path, what
// Claude Code writes into a plugin folder, or a root .aether/ that is empty or holds only tmp/ (R2 b). A file's own
// name does not count, only the folders above it.
function isRegenerable(ignoredPath, worktreeDir) {
  if (ignoredPath === '.aether/') return isRegenerableAetherRoot(worktreeDir)
  if (ignoredPath.startsWith('.aether/tmp/')) {
    return Boolean(worktreeDir) &&
      isRealDirectory(path.join(worktreeDir, '.aether')) &&
      isRealDirectory(path.join(worktreeDir, '.aether', 'tmp'))
  }
  if (CLAUDE_GENERATED.some((re) => re.test(ignoredPath))) return true
  const segments = ignoredPath.split('/').filter(Boolean)
  const folders = ignoredPath.endsWith('/') ? segments : segments.slice(0, -1)
  return folders.some((segment) => REGENERABLE.has(segment))
}

// The export credentials that an ignored path holds (issue 372): the path itself, or the file inside a .godot/ folder that
// git lists whole. A folder that cannot be looked into counts as holding them. Null when there are none.
function godotCredentials(ignoredPath, worktreeDir) {
  const segments = ignoredPath.split('/').filter(Boolean)
  if (segments.at(-2) === '.godot' && segments.at(-1) === GODOT_CREDENTIALS) return ignoredPath
  if (segments.at(-1) !== '.godot' || !ignoredPath.endsWith('/')) return null
  const file = `${ignoredPath}${GODOT_CREDENTIALS}`
  try {
    fs.lstatSync(path.join(worktreeDir, file))
    return file
  } catch (err) {
    return err.code === 'ENOENT' ? null : file
  }
}

// The first ignored path that keeps a worktree, or null when all of them are regenerable (R2 b).
function keptIgnored(ignored, worktreeDir) {
  for (const ignoredPath of ignored) {
    const credentials = godotCredentials(ignoredPath, worktreeDir)
    if (credentials) return credentials
    if (!isRegenerable(ignoredPath, worktreeDir)) return ignoredPath
  }
  return null
}

// True when the worktree at dir has a merge, rebase, cherry-pick, revert or sequencer unfinished.
function operationUnderway(dir) {
  return OPERATION_MARKERS.some((name) => {
    const r = git(['rev-parse', '--path-format=absolute', '--git-path', name], dir, { allowFail: true })
    return r.status === 0 && r.stdout !== '' && fs.existsSync(r.stdout)
  })
}

// The sessions of this repository that work in a directory (R6): a live session's last cwd, from its marker. The sweeping
// session is left out, and so is its claude process.
function sessionUsers(dataRoot, mainRoot, { sessionId, self, procRoot }) {
  const users = []
  for (const row of repoSessions(dataRoot, mainRoot, { except: sessionId, exceptProcess: self, procRoot })) {
    if (row.state !== 'alive') continue
    const mark = readMark(dataRoot, row.session)
    if (mark && typeof mark.cwd === 'string' && mark.cwd !== '') users.push({ dir: realpath(mark.cwd), by: `session ${row.session}` })
  }
  return users
}

// The harness processes (claude, agy, codex) whose working directory is somewhere (R6). Without /proc, available is false.
function processUsers(procRoot, self) {
  let entries
  try {
    entries = fs.readdirSync(procRoot)
  } catch {
    return { available: false, users: [] }
  }
  const names = new Set(Object.values(HARNESS_PROCESSES).flat())
  const users = []
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue
    const pid = Number(entry)
    if (pid === process.pid || (self && pid === self.pid)) continue
    const comm = procComm(procRoot, entry)
    if (!comm || !names.has(comm)) continue
    try {
      users.push({ dir: realpath(fs.readlinkSync(path.join(procRoot, entry, 'cwd'))), by: `process ${comm} ${pid}` })
    } catch {
      // Unreadable: no information about that process.
    }
  }
  return { available: true, users }
}

function procComm(procRoot, entry) {
  try {
    const text = fs.readFileSync(path.join(procRoot, entry, 'stat'), 'utf8')
    return text.slice(text.indexOf('(') + 1, text.lastIndexOf(')'))
  } catch {
    return null
  }
}

// A branch that a Aether run still uses: aether/<run>/… while .aether/runs/<run> exists (R3 e).
function runOpen(mainRoot, name) {
  const m = /^aether\/([^/]+)\//.exec(name)
  return Boolean(m && run.isRunId(m[1]) && fs.existsSync(run.runDir(mainRoot, m[1])))
}

// Whether a branch is checked out in any worktree of the repository.
function checkedOutAnywhere(mainRoot, name) {
  return listWorktrees(mainRoot).some((w) => w.branch === name)
}

// Deletes a local branch whose tip containedIn holds (R3): git branch -d, or update-ref -d with the tip checked when git
// refuses only because the branch is not merged into the checkout's HEAD, plus its branch.<name> section. Never -D, never
// --force. Returns { ok, reason }, the reason in the language of the line when not ok.
function deleteBranch(runIn, mainRoot, name, tip, containedIn, spanish) {
  if (checkedOutAnywhere(mainRoot, name)) return { ok: false, reason: msg(spanish, 'checkedOut') }
  const d = git(['branch', '-d', name], runIn, { allowFail: true })
  if (d.status === 0) return { ok: true, reason: null }
  if (!isAncestor(mainRoot, tip, containedIn)) return { ok: false, reason: msg(spanish, 'notDeleted', firstLine(d.stderr)) }
  const u = git(['update-ref', '-d', `refs/heads/${name}`, tip], mainRoot, { allowFail: true })
  if (u.status !== 0) return { ok: false, reason: msg(spanish, 'notDeleted', firstLine(u.stderr)) }
  git(['config', '--remove-section', `branch.${name}`], mainRoot, { allowFail: true })
  return { ok: true, reason: null }
}

// The line of R10: the counts of what was removed or would be, what the checkout did, what was named for the first time, the
// fetch and reference problems. Null when there is nothing to say.
function lineOf(state, spanish) {
  const { removedWt, removedBr, removedRemote, dryRun, checkout, mainName, named, fetchInfo, hasRemote, reference, procAvailable } = state
  const parts = []
  const removedCount = removedWt + removedBr
  if (removedCount > 0 || removedRemote > 0) {
    if (removedCount > 0) parts.push(msg(spanish, dryRun ? 'wouldRemove' : 'removed', removedWt, removedBr))
    if (removedRemote > 0) parts.push(msg(spanish, dryRun ? 'remoteWould' : 'remoteRemoved', removedRemote))
  }
  if (checkout.advanced) parts.push(msg(spanish, dryRun ? 'wouldAdvance' : 'advanced', mainName ?? 'main', checkout.behind))
  else if (checkout.behind > 0 && checkout.reason) parts.push(msg(spanish, 'behind', mainName ?? 'main', checkout.behind, checkout.reason))
  if (named.unmerged.length > 0) parts.push(msg(spanish, 'unmerged', named.unmerged.length, namesOf(named.unmerged, spanish)))
  if (named.ignored.length > 0) parts.push(msg(spanish, 'ignored', namesOf(named.ignored, spanish)))
  if (named.remoteCmd.length > 0) parts.push(msg(spanish, 'remoteCmd', namesOf(named.remoteCmd, spanish)))
  if (hasRemote && fetchInfo.fetchError) parts.push(msg(spanish, 'fetchFailed', fetchInfo.fetchError))
  if (!reference.name) {
    const names = hasRemote
      ? (spanish ? 'origin/HEAD, origin/main ni origin/master' : 'origin/HEAD, origin/main or origin/master')
      : (spanish ? 'main ni master' : 'main or master')
    parts.push(msg(spanish, 'noRef', names))
  }
  if (parts.length === 0) return null
  if (!procAvailable) parts.push(msg(spanish, 'noProc'))
  return msg(spanish, 'prefix') + parts.join('; ')
}

// The first names of a list, then «(+n más)» for the rest.
function namesOf(names, spanish) {
  const shown = names.slice(0, NAMES_SHOWN).join(', ')
  const rest = names.length - NAMES_SHOWN
  return rest > 0 ? `${shown} (+${rest} ${spanish ? MSG.es.more : MSG.en.more})` : shown
}

// The main checkout moves to the reference, fast-forward only, when nothing works in it and it is on the main branch (R5).
function checkoutOf({ mainRoot, mainName, reference, users, dryRun, spanish }) {
  const branch = currentBranch(mainRoot) || null
  const out = { path: mainRoot, branch, behind: 0, advanced: false, reason: null }
  const head = sha(mainRoot, 'HEAD')
  if (!reference.sha) {
    out.reason = msg(spanish, 'noRefCheck')
    return out
  }
  if (!head || head === reference.sha) return out
  out.behind = Number(git(['rev-list', '--count', `HEAD..${reference.sha}`], mainRoot, { allowFail: true }).stdout) || 0
  if (out.behind === 0) return out
  const reasons = []
  if (!mainName || branch !== mainName) {
    if (!branch) reasons.push(msg(spanish, 'detached'))
    else reasons.push(msg(spanish, 'notOnMain', branch, mainName ?? 'main'))
  }
  if (worktreeState(mainRoot).dirty) reasons.push(msg(spanish, 'dirty'))
  if (operationUnderway(mainRoot)) reasons.push(msg(spanish, 'midOp'))
  if (!isAncestor(mainRoot, head, reference.sha)) reasons.push(msg(spanish, 'notAncestor'))
  if (users.length > 0) reasons.push(msg(spanish, 'otherSession'))
  if (reasons.length > 0) {
    out.reason = reasons.join('; ')
    return out
  }
  if (!dryRun) {
    const r = git(['merge', '--ff-only', reference.sha], mainRoot, { allowFail: true })
    if (r.status !== 0) {
      out.reason = msg(spanish, 'gitRefused', firstLine(r.stderr))
      return out
    }
  }
  out.advanced = true
  return out
}

// The sweep (R1 to R6, R8, R10). Never throws for one item: an item that fails is kept, with the reason.
function sweep(cwd, options = {}) {
  const {
    fetch = true,
    dryRun = false,
    sessionId = null,
    env = process.env,
    now = Date.now(),
    procRoot = '/proc',
    dataDir = null,
    sharedDir = null,
    spanish = false,
    fetchTimeoutMs = FETCH_TIMEOUT_MS,
    configDir,
  } = options
  const { mainRoot } = repoPaths(cwd)
  const dataRoot = dataDir ?? run.dataDir(env)
  const sharedRoot = sharedDir ?? run.sharedDir(env)
  const here = realpath(cwd)
  const self = harnessProcess({ procRoot, from: process.pid })
  const hasRemote = remoteExists(mainRoot)

  const fetchInfo = { fetched: false, fetchError: null }
  if (hasRemote && fetch) Object.assign(fetchInfo, fetchOrigin(mainRoot, fetchTimeoutMs))

  const defaultName = defaultBranchName(mainRoot)
  const mainName = localMainName(mainRoot, defaultName)
  const reference = referenceOf(mainRoot, hasRemote)
  const isProtected = (name) => name === mainName || name === defaultName || PROTECTED.has(name) || PROTECTED_PREFIXES.some((p) => name.startsWith(p))

  if (!dryRun) git(['worktree', 'prune'], mainRoot, { allowFail: true })
  const listed = listWorktrees(mainRoot).filter((w) => !w.bare && !w.prunable)
  const mainReal = realpath(mainRoot)
  const linked = listed.filter((w) => realpath(w.path) !== mainReal)
  const localBranches = refList(mainRoot, 'refs/heads/')
  const remoteBranches = hasRemote ? refList(mainRoot, 'refs/remotes/origin/').filter((r) => r.name !== 'HEAD') : []
  const remoteNames = new Set(remoteBranches.map((r) => r.name))

  const procs = processUsers(procRoot, self)
  const users = [...sessionUsers(dataRoot, mainRoot, { sessionId, self, procRoot }), ...procs.users]

  const removed = { worktrees: [], branches: [], remote: [] }
  const kept = []
  const pending = []
  const keep = (kind, name, reason) => kept.push({ kind, name, reason, announced: false })
  // A kept item that R10 names the first time it is seen with its tip: group is the line's list it belongs to.
  const keepNamed = (kind, name, reason, group, key, tip, label) => {
    const entry = { kind, name, reason, announced: false }
    kept.push(entry)
    pending.push({ group, key, tip, label, entry })
  }

  // The reference decides every removal; without one, nothing is removed and the line says so.
  const canRemove = Boolean(reference.sha)
  const checkoutUsers = users.filter((u) => isInside(u.dir, mainReal) && !linked.some((w) => isInside(u.dir, realpath(w.path))))
  const checkout = canRemove
    ? checkoutOf({ mainRoot, mainName, reference, users: checkoutUsers, dryRun, spanish })
    : { path: mainRoot, branch: currentBranch(mainRoot) || null, behind: 0, advanced: false, reason: null }
  if (checkout.behind > 0 && !checkout.advanced) keep('checkout', checkout.branch ?? 'HEAD', checkout.reason)

  const inUse = (dir) => users.some((u) => isInside(u.dir, dir))
  const freedBranches = new Set()
  let pushGrant = null
  const pushAllowed = () => {
    if (pushGrant === null) {
      pushGrant = false
      if (sessionId) {
        try {
          pushGrant = check(mainRoot, 'push', { session: sessionId, configDir }) !== null
        } catch {
          pushGrant = false
        }
      }
    }
    return pushGrant
  }

  if (canRemove) {
    // R2: linked worktrees.
    for (const w of linked) {
      const name = w.branch ?? path.basename(w.path)
      try {
        const dir = realpath(w.path)
        if (!w.head) continue
        if (isInside(here, dir)) {
          keep('worktree', name, msg(spanish, 'self'))
          continue
        }
        // R2 (c): a worktree under the checkout's .aether/ is left to the runs, silently, before any other check names it.
        if (isInside(dir, realpath(path.join(mainRoot, '.aether')))) {
          keep('worktree', name, msg(spanish, 'aether'))
          continue
        }
        if (w.locked) {
          keep('worktree', name, msg(spanish, 'locked'))
          continue
        }
        if (!isAncestor(mainRoot, w.head, reference.sha)) {
          keepNamed('worktree', name, msg(spanish, 'unmergedWord'), 'unmerged', `unmerged:worktree:${name}`, w.head, name)
          continue
        }
        const state = worktreeState(w.path)
        if (state.error) {
          keep('worktree', name, msg(spanish, 'unreadable', state.error))
          continue
        }
        if (state.dirty) {
          keep('worktree', name, msg(spanish, 'dirtyWt'))
          continue
        }
        if (operationUnderway(w.path)) {
          keep('worktree', name, msg(spanish, 'midOp'))
          continue
        }
        const ignoredKept = keptIgnored(state.ignored, w.path)
        if (ignoredKept) {
          keepNamed('worktree', name, msg(spanish, 'ignoredWt', ignoredKept), 'ignored', `ignored:worktree:${name}`, w.head,
            `${name} (${msg(spanish, 'ignoredExample', ignoredKept)})`)
          continue
        }
        const oldest = oldestEntry(w.path, 'HEAD')
        const recent = oldest ? now - oldest.at < DAY_MS && oldest.sha === w.head : now - fs.statSync(w.path).mtimeMs < DAY_MS
        if (recent) {
          keep('worktree', name, msg(spanish, 'recent'))
          continue
        }
        if (inUse(dir)) {
          keep('worktree', name, msg(spanish, 'inUse'))
          continue
        }
        if (!dryRun) {
          const r = git(['worktree', 'remove', w.path], mainRoot, { allowFail: true })
          if (r.status !== 0) {
            keep('worktree', name, msg(spanish, 'notRemoved', firstLine(r.stderr)))
            continue
          }
        }
        removed.worktrees.push({ path: w.path, branch: w.branch, head: w.head })
        if (w.branch) freedBranches.add(w.branch)
      } catch (err) {
        keep('worktree', name, err.message)
      }
    }

    // R3: local branches. A branch of a linked worktree is named through its worktree, never twice.
    const checkedOut = new Set(listed.filter((w) => w.branch && !freedBranches.has(w.branch)).map((w) => w.branch))
    const inLinked = new Set(linked.map((w) => w.branch).filter((name) => name && !freedBranches.has(name)))
    for (const b of localBranches) {
      const name = b.name
      try {
        if (isProtected(name)) {
          keep('branch', name, msg(spanish, 'protectedName'))
          continue
        }
        if (remoteNames.has(name)) {
          keep('branch', name, msg(spanish, 'published'))
          continue
        }
        if (inLinked.has(name)) {
          keep('branch', name, msg(spanish, 'checkedOut'))
          continue
        }
        // R3 (e): while the run's folder exists, the run's own machinery decides, silently, before any other check names it.
        if (runOpen(mainRoot, name)) {
          keep('branch', name, msg(spanish, 'runOpen'))
          continue
        }
        if (!isAncestor(mainRoot, b.tip, reference.sha)) {
          keepNamed('branch', name, msg(spanish, 'unmergedWord'), 'unmerged', `unmerged:branch:${name}`, b.tip, name)
          continue
        }
        if (checkedOut.has(name)) {
          keep('branch', name, msg(spanish, 'checkedOut'))
          continue
        }
        // R4: a branch created less than a day ago, with no commit of its own, is recent.
        const oldest = oldestEntry(mainRoot, `refs/heads/${name}`)
        const recent = oldest ? now - oldest.at < DAY_MS && oldest.sha === b.tip : now - commitTime(mainRoot, b.tip) < DAY_MS
        if (recent) {
          keep('branch', name, msg(spanish, 'recent'))
          continue
        }
        if (dryRun) {
          removed.branches.push({ name, tip: b.tip })
          continue
        }
        const d = deleteBranch(mainRoot, mainRoot, name, b.tip, reference.sha, spanish)
        if (d.ok) removed.branches.push({ name, tip: b.tip })
        else keep('branch', name, d.reason)
      } catch (err) {
        keep('branch', name, err.message)
      }
    }

    // R8: remote branches.
    if (hasRemote) {
      const firstParent = new Set(git(['rev-list', '--first-parent', reference.sha], mainRoot, { allowFail: true }).stdout.split('\n').filter(Boolean))
      for (const r of remoteBranches) {
        const name = r.name
        try {
          if (isProtected(name)) {
            keep('remote', name, msg(spanish, 'protectedName'))
            continue
          }
          if (!isAncestor(mainRoot, r.tip, reference.sha)) {
            keepNamed('remote', name, msg(spanish, 'unmergedWord'), 'unmerged', `unmerged:remote:${name}`, r.tip, `origin/${name}`)
            continue
          }
          // Recent: its tip is on the first-parent line (not merged in by a merge commit) and its tracking ref is under a day old.
          const tracking = oldestEntry(mainRoot, `refs/remotes/origin/${name}`)
          const trackedAt = tracking ? tracking.at : commitTime(mainRoot, r.tip)
          if (firstParent.has(r.tip) && now - trackedAt < DAY_MS) {
            keep('remote', name, msg(spanish, 'recent'))
            continue
          }
          if (!pushAllowed()) {
            const cmd = `git push origin --delete ${name}`
            keepNamed('remote', name, `${msg(spanish, 'noPushAuth')}: ${cmd}`, 'remoteCmd', `remote-cmd:${name}`, r.tip, cmd)
            continue
          }
          if (dryRun) {
            removed.remote.push({ name })
            continue
          }
          const p = git(['push', 'origin', '--delete', name], mainRoot, { allowFail: true })
          if (p.status === 0) removed.remote.push({ name })
          else keep('remote', name, msg(spanish, 'remoteNotDeleted', firstLine(p.stderr)))
        } catch (err) {
          keep('remote', name, err.message)
        }
      }
    }
  }

  // R10: what is named for the first time with its tip. The marks live in the shared folder, one file per repository.
  const markFile = path.join(sharedRoot, 'hygiene', `${repoKey(mainRoot)}.json`)
  const previous = readJsonOrNull(markFile)
  const seen = isObject(previous) && isObject(previous.seen) ? previous.seen : {}
  const next = {}
  for (const p of pending) {
    next[p.key] = p.tip
    if (seen[p.key] !== p.tip) p.entry.announced = true
  }
  if (!dryRun && JSON.stringify(next) !== JSON.stringify(seen)) {
    fs.mkdirSync(path.dirname(markFile), { recursive: true })
    writeFileAtomic(markFile, `${JSON.stringify({ version: 1, seen: next }, null, 2)}\n`)
  }
  const named = {
    unmerged: pending.filter((p) => p.group === 'unmerged' && p.entry.announced).map((p) => p.label),
    ignored: pending.filter((p) => p.group === 'ignored' && p.entry.announced).map((p) => p.label),
    remoteCmd: pending.filter((p) => p.group === 'remoteCmd' && p.entry.announced).map((p) => p.label),
  }

  const line = lineOf({
    removedWt: removed.worktrees.length,
    removedBr: removed.branches.length,
    removedRemote: removed.remote.length,
    dryRun,
    checkout,
    mainName,
    named,
    fetchInfo,
    hasRemote,
    reference,
    procAvailable: procs.available,
  }, spanish)

  return {
    reference: { name: reference.name, sha: reference.sha, fetched: fetchInfo.fetched, fetchError: fetchInfo.fetchError },
    removed,
    kept,
    checkout,
    line,
    dryRun,
  }
}

// R7: the worktree of a delegate of Claude, right after its merge. Its HEAD must lie in the HEAD of the checkout at cwd, the
// worktree must be clean, without an unfinished operation, locked or holding ignored files that are not regenerable, and not
// under .aether/. Age and use do not apply (the owner approved the task). Its branch goes as R3 says. Never throws.
function removeMergedWorktree(cwd, worktreePath, { dryRun = false, env = process.env } = {}) {
  const spanish = isSpanish(env)
  const out = { removed: false, path: worktreePath, branch: null, branchRemoved: false, reason: null }
  const fail = (key, ...args) => ({ ...out, reason: msg(spanish, key, ...args) })
  try {
    const { mainRoot } = repoPaths(cwd)
    const target = realpath(worktreePath)
    const mainReal = realpath(mainRoot)
    const wt = listWorktrees(mainRoot).find((w) => !w.bare && !w.prunable && target !== mainReal && realpath(w.path) === target)
    if (!wt || !wt.head) return fail('notLinked')
    out.branch = wt.branch
    if (isInside(realpath(cwd), target)) return fail('cwdOfCommand')
    const headHere = sha(cwd, 'HEAD')
    if (!headHere || !isAncestor(cwd, wt.head, headHere)) return fail('headNotInCheckout')
    if (wt.locked) return fail('locked')
    const state = worktreeState(wt.path)
    if (state.error) return fail('unreadable', state.error)
    if (state.dirty) return fail('dirtyWt')
    if (operationUnderway(wt.path)) return fail('midOp')
    const ignoredKept = keptIgnored(state.ignored, wt.path)
    if (ignoredKept) return fail('ignoredWt', ignoredKept)
    if (isInside(target, realpath(path.join(mainRoot, '.aether')))) return fail('aether')

    const defaultName = defaultBranchName(mainRoot)
    const mainName = localMainName(mainRoot, defaultName)
    const branchTip = wt.branch ? sha(mainRoot, `refs/heads/${wt.branch}`) : null
    const branchFree = Boolean(wt.branch && branchTip && wt.branch !== mainName && wt.branch !== defaultName &&
      !PROTECTED.has(wt.branch) && !PROTECTED_PREFIXES.some((p) => wt.branch.startsWith(p)) &&
      !sha(mainRoot, `refs/remotes/origin/${wt.branch}`) && isAncestor(mainRoot, branchTip, headHere))
    if (dryRun) return { ...out, removed: true, branchRemoved: branchFree }

    const r = git(['worktree', 'remove', wt.path], mainRoot, { allowFail: true })
    if (r.status !== 0) return fail('notRemoved', firstLine(r.stderr))
    out.removed = true
    if (branchFree) {
      const d = deleteBranch(cwd, mainRoot, wt.branch, branchTip, headHere, spanish)
      out.branchRemoved = d.ok
      if (!d.ok) out.branchReason = d.reason
    }
    return out
  } catch (err) {
    return { ...out, reason: err.message }
  }
}

// Whether a Bash command takes work to main (merge-main) or pushes (push), by the guard's classes of it. The guard is
// loaded here, inside the function, so that requiring this module alone does not load it (spec 036 R12).
function landsWork(command, cwd, env) {
  const { irreversibleClasses } = require('./guard.js')
  const classes = irreversibleClasses(command, cwd, env)
  return classes.includes('merge-main') || classes.includes('push')
}

module.exports = { sweep, removeMergedWorktree, landsWork }
