// The trace recorder of the mod's silent failures (spec 014, R1). The mod swallows a failure on purpose, so that the meter and the
// delegate ladder never change a request; this file leaves a record of the failures that change what was measured or run.
// A record is the place of the failure (a fixed source) and its class (a fixed word) with the hour: never the error's
// message, which can carry paths or text (R10). Both come from the lists below; anything else is stored as a fixed word.
// Where the mod caught an error, the record also keeps its kind: the system code of the error or the name of its class when
// it is one of the kinds below, else `other`. Only the word is kept, never the message.
//
// <data dir>/observe/faults/<session>-<start>.json is { session, count, faults: [{ time, source, class, kind? }] } with the
// first 100 faults; `count` goes on counting. <start> is the clock when this copy of the module first wrote, so a reloaded
// copy (or a resumed session) writes a record of its own and never replaces the one an earlier copy left. The record is
// the mod's own file: nothing else writes it.
//
// Nothing here may change a request, so recordFault never rejects and its callers never wait for it. It imports nothing
// and uses only $.clock.now, $.fs.write, and the reads of the environment and of the plugin that name the data directory.

// The places that leave a trace: the real failures of the audit of D3 (plan 014).
export const FAULT_SOURCES = [
  'register.marker-check',
  'register.flush',
  'register.lane-payload',
  'register.delegate-context',
  'register.meter-step',
  'register.brake-settings-start',
  'register.brake-settings-recheck',
  'register.brake-step',
  'register.on-session-start',
  'register.on-agent-offer',
  'register.on-tool-call',
  'register.on-agent-spawn',
  'register.on-tool-describe',
  'register.ops-run',
  'register.workflow-check',
  'delegate.step',
  'delegate.answer',
  'delegate.begin',
  'delegate.bind',
]

export const FAULT_CLASSES = ['write-failed', 'read-failed', 'settings-unreadable', 'handler-threw', 'handler-timeout', 'spawn-failed']

// The kinds of a caught error: the built-in classes of JavaScript's errors, the system codes of a failed start of a process or of a failed
// write (ENOENT, EAGAIN, E2BIG, ENOSPC...: the code the system gives the error, never its message), and `other` for any class of its own or
// any value that is not an error. observe.js keeps a copy of this list, word for word (tests/observe-fault-kind.test.js).
export const FAULT_KINDS = ['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError', 'ENOENT', 'EACCES', 'EAGAIN', 'E2BIG', 'EMFILE', 'ENFILE', 'ENOMEM', 'ENOTDIR', 'EPERM', 'ETXTBSY', 'EINVAL', 'ENOSPC', 'EDQUOT', 'EROFS', 'EIO', 'other']

// The system codes among them.
const SYSTEM_KINDS = FAULT_KINDS.filter((kind) => /^E[A-Z0-9]+$/.test(kind))
// The codes of a failure that passes by itself: a full process or file table, short memory, a busy executable. A full disk, a
// refused permission and any unknown error are not among them: the same call would fail the same way.
export const TRANSIENT_KINDS = ['EAGAIN', 'EMFILE', 'ENFILE', 'ENOMEM', 'ETXTBSY']

const MAX_FAULTS = 100

// The kind of the value a catch caught, from FAULT_KINDS. It reads the error's system code or else the class's name, never
// a message; a value whose class cannot be read is `other`.
export function errorKind(thrown) {
  try {
    const code = thrown?.code
    if (typeof code === 'string' && FAULT_KINDS.includes(code)) return code
    const name = thrown?.constructor?.name
    return FAULT_KINDS.includes(name) ? name : 'other'
  } catch {
    return 'other'
  }
}

// The kind of a failed call of the engine, which drops the system code: when the error carries none, a system code of
// FAULT_KINDS is recovered from its message. The word of the closed list is all that is ever returned (R8, R10).
export function codeKind(thrown) {
  const kind = errorKind(thrown)
  if (SYSTEM_KINDS.includes(kind)) return kind
  try {
    const words = typeof thrown?.message === 'string' ? thrown.message.split(/\W+/) : []
    return words.find((word) => SYSTEM_KINDS.includes(word)) ?? kind
  } catch {
    return kind
  }
}

// Runs `action`, and once more when it fails with a transient code. Only for an action that may be repeated safely: a write of a
// whole file with the same text, or the start of a process that never began. A second failure is the caller's.
export async function retryTransient(action, { spawn = false } = {}) {
  try {
    return await action()
  } catch (err) {
    // A process can fail after writing its answer. Require an explicit failed spawn
    // before repeating a non-idempotent verb. A code in stderr is insufficient.
    const kind = codeKind(err)
    if (!TRANSIENT_KINDS.includes(kind)) throw err
    if (spawn && !/^(?:spawnSync|spawn)\b/.test(String(err?.syscall ?? '')) &&
      !/^(?:spawnSync|spawn) (?:\S+ )?E[A-Z0-9]+$/.test(String(err?.message ?? ''))) throw err
    return action()
  }
}

// The clock now, which names the record of this copy of the module; Date.now when the clock cannot be read.
async function startOf($) {
  try {
    const now = await $.clock.now()
    if (Number.isFinite(now)) return now
  } catch {
    // Date.now below.
  }
  return Date.now()
}

// Leaves the record of one fault. Counts and keeps it in state.faultLog at once, so that faults that arrive together are
// all counted, and writes the record after the write before it, so that the last file is the newest. `kind` is given
// only where an error was caught (errorKind); a fault with nothing thrown has none.
export async function recordFault($, state, source, cls, kind) {
  try {
    const log = (state.faultLog ??= { count: 0, faults: [] })
    let time = null
    try {
      time = await $.clock.now()
    } catch {
      time = null
    }
    log.count += 1
    if (log.faults.length < MAX_FAULTS) {
      const fault = {
        time,
        source: FAULT_SOURCES.includes(source) ? source : 'unknown',
        class: FAULT_CLASSES.includes(cls) ? cls : 'unclassified',
      }
      if (kind !== undefined) fault.kind = FAULT_KINDS.includes(kind) ? kind : 'other'
      log.faults.push(fault)
    }
    const turn = (state.faultWrites ?? Promise.resolve()).then(async () => {
      // A fault can come before the session is marked Aether, so the data directory is read here when no check has read it.
      state.dataDir ??= readDataDir($)
      const dataDir = await state.dataDir
      if (typeof dataDir !== 'string' || dataDir === '') return
      // Writes are one at a time, so the first of them names the file for every later one.
      log.start ??= await startOf($)
      await $.fs.write(`${dataDir}/observe/faults/${state.id}-${log.start}.json`, JSON.stringify({ session: state.id, count: log.count, faults: log.faults }))
    })
    // A failed write is not a failure of the next one.
    state.faultWrites = turn.catch(() => undefined)
    await turn
  } catch {
    // The trace is a courtesy: a failure to leave it changes nothing.
  }
}

const asText = (value) => (typeof value === 'string' && value !== '' ? value : null)
const withoutTrailingSlashes = (path) => path.replace(/\/+$/, '')
const dataId = (text) => text.replace(/[^A-Za-z0-9_-]/g, '-')

// The data directory (installable spec R11, R12), from the values the mod can read. Paths are compared
// as given: a mod cannot resolve links.
export function dataDirFrom({ env, root, name }) {
  const given = asText(env && env.AETHER_DATA_DIR)
  if (given) return given
  const cacheDir = asText(env && env.CLAUDE_CODE_PLUGIN_CACHE_DIR)
  const configDir = asText(env && env.CLAUDE_CONFIG_DIR)
  const home = asText(env && env.HOME) || ''
  const pluginsRoot = withoutTrailingSlashes(cacheDir || `${configDir ? withoutTrailingSlashes(configDir) : `${withoutTrailingSlashes(home)}/.claude`}/plugins`)
  const cachePrefix = `${pluginsRoot}/cache/`
  const pluginRoot = typeof root === 'string' ? withoutTrailingSlashes(root) : ''
  if (pluginRoot.startsWith(cachePrefix)) {
    const [marketplace, plugin, version, ...rest] = pluginRoot.slice(cachePrefix.length).split('/')
    const segments = [marketplace, plugin, version]
    if (rest.length === 0 && segments.every((segment) => segment && segment !== '.' && segment !== '..')) {
      return `${pluginsRoot}/data/${dataId(`${plugin}@${marketplace}`)}`
    }
  }
  return `${pluginsRoot}/data/${dataId(`${asText(name) || 'aether'}@inline`)}`
}

// The data directory of this process, read through the mod's own interfaces.
export async function readDataDir($) {
  // A failed or refused read counts as unset. Each name is a literal, so the kit can list them.
  const read = async (get) => {
    try {
      return await get
    } catch {
      return undefined
    }
  }
  const env = {
    AETHER_DATA_DIR: await read($.env.get('AETHER_DATA_DIR')),
    CLAUDE_CODE_PLUGIN_CACHE_DIR: await read($.env.get('CLAUDE_CODE_PLUGIN_CACHE_DIR')),
    CLAUDE_CONFIG_DIR: await read($.env.get('CLAUDE_CONFIG_DIR')),
    HOME: await read($.env.get('HOME')),
  }
  let root
  let name
  try {
    root = $.plugin.root
    name = $.plugin.name
  } catch {
    // A missing value counts as undefined.
  }
  return dataDirFrom({ env, root, name })
}
