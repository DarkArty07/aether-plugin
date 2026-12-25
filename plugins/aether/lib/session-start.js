'use strict'

// SessionStart hook handler for Aether mode. It marks the session and injects context for the Lead agent.
// Called by bin/aether-session-start when a Claude Code session begins.
// Family: session.

// SessionStart hook. It acts only for the Lead (agent_type aether:lead), not a subagent: any other session
// gets no output, no file and no sweep. hooks/hooks.json runs it four times in one entry (issue #139):
// - with no --part, the notes command marks the session, hands the superdelegation option to the session's
//   commands through CLAUDE_ENV_FILE, and, on startup, clear and compact, prunes old usage files, lane logs,
//   observation files and session markers (the observation digest keeps their counts first), sweeps stale runs
//   in the session's repository and prints "Aether mode is active." with its notes (an open autonomous run, the
//   sweep, what it could not do). On startup only it also adds the hook's top-level systemMessage, a welcome
//   line for the person with the plugin's version and /aether:help (spec 024 R9), and the notices of issues the
//   worker opened (spec 020) that fit in the same output. On every startup of a project it also launches the background
//   skill search (spec 060 R1) and says its one line, the last run and the launch, to the person and in the context.
// - with --part k, on startup, clear and compact, it prints part k of the using-aether bootstrap and does
//   nothing else; nothing when the bootstrap has fewer than k parts.
// Claude Code delivers a hook's output whole only up to 10,000 characters and gives a longer one as a preview and
// a file, so the bootstrap goes in parts whose whole output stays within PART_LIMIT.

const crypto = require('node:crypto')
const { manifestFile } = require('./host/paths.js')
const fs = require('node:fs')
const path = require('node:path')
const PLUGIN_ROOT = path.join(__dirname, '..')

// The most characters of a part command's whole standard output, the JSON with its escapes and its newline:
// under Claude Code's 10,000-character cut per hook output, measured in issue #139.
const PART_LIMIT = 9800

// The file of the Lead's rules in the plugin at root.
const skillFile = (root) => path.join(root, 'skills', 'using-aether', 'SKILL.md')

// Claude Code replaces ${CLAUDE_PLUGIN_ROOT} in a skill's content but not in a hook's additionalContext,
// so the bootstrap gets the plugin folder's absolute path here, where the Lead can read the files it names.
function bootstrap(root) {
  const raw = fs.readFileSync(skillFile(root), 'utf8')
  return raw.replace(/^---\n[\s\S]*?\n---\n/, '').trim().split('${CLAUDE_PLUGIN_ROOT}').join(root)
}

// The whole standard output of a command that injects a context.
function contextOutput(context) {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }) + '\n'
}

// Each part command is a process of its own, and one that fails or times out leaves no trace in the session: every
// part's heading says what to do when a part is missing.
function partHeading(k, n, root = PLUGIN_ROOT) {
  const file = path.join(root, 'skills', 'using-aether', 'SKILL.md')
  return (
    [
      "You are the Lead of Aether mode: the owner's right hand.",
      `Aether mode bootstrap, part ${k} of ${n}: read all ${n} parts before you act, whatever order they arrive in; if a part from 1 to ${n} did not reach you, read the whole file ${file} before you act.`,
    ].join('\n') + '\n\n'
  )
}

// The offsets of text where a line starts that matches the pattern, after offset 0.
function lineStarts(text, pattern) {
  const starts = []
  for (const m of text.matchAll(pattern)) if (m.index > 0) starts.push(m.index)
  return starts
}

// Splits a text into the fewest consecutive slices whose part output (heading and slice) is at most limit
// characters. A cut falls just before a line that starts with "## ", so a section that fits in a part is never split
// and the blank line before a heading ends the slice before it; only a section that cannot fit in a part of its own is
// cut at its blank lines, then at its line breaks, then anywhere. The parts are { heading, slice, context, output };
// the slices joined give the text back, byte for byte. root is the plugin folder that the headings name.
function splitParts(text, root, limit = PART_LIMIT) {
  const levels = [lineStarts(text, /^## /gm), lineStarts(text, /(?<=\n\n)/g), lineStarts(text, /(?<=\n)/g)]
  for (const cuts of levels) cuts.push(text.length)
  const split = (n) => {
    const fits = (from, to) => contextOutput(partHeading(n, n, root) + text.slice(from, to)).length <= limit
    const slices = []
    let from = 0
    while (from < text.length) {
      let to = -1
      for (const cuts of levels) {
        // The furthest cut of this level that still fits: the size only grows with the slice.
        for (const cut of cuts) {
          if (cut <= from) continue
          if (!fits(from, cut)) break
          to = cut
        }
        if (to > 0) break
      }
      if (to < 0) {
        to = from + 1
        while (to < text.length && fits(from, to + 1)) to += 1
      }
      slices.push(text.slice(from, to))
      from = to
    }
    return slices
  }
  // A part's heading is longest with k = n, and its length grows with the digits of n (twice in it): split again while
  // the count has more digits than the split assumed.
  let assumed = 1
  let slices = split(assumed)
  while (String(slices.length).length > String(assumed).length) {
    assumed = slices.length
    slices = split(assumed)
  }
  const n = slices.length
  return slices.map((slice, i) => {
    const heading = partHeading(i + 1, n, root)
    const context = heading + slice
    return { heading, slice, context, output: contextOutput(context) }
  })
}

// The parts of the using-aether bootstrap of the plugin at root, as splitParts gives them.
function bootstrapParts(root) {
  return splitParts(bootstrap(root), root)
}

// A sha256 hex digest of the Lead's bootstrap rules as delivered across all parts at session start.
function bootstrapFingerprint(root) {
  try {
    const text = bootstrapParts(root).map((p) => p.context).join('')
    return crypto.createHash('sha256').update(text).digest('hex')
  } catch {
    return null
  }
}

// The plugin's version, read from <root>/.claude-plugin/plugin.json; '' when it cannot be read.
function pluginVersion(root) {
  try {
    const { version } = JSON.parse(fs.readFileSync(manifestFile(root), 'utf8'))
    return typeof version === 'string' ? version.trim() : ''
  } catch {
    return ''
  }
}

// The line Claude Code shows the person (the hook's top-level systemMessage) when a Lead session starts: Spanish when
// the first non-empty of LC_ALL, LC_MESSAGES and LANG starts with es, English otherwise.
// The rule is model-watch.js spanishLocale, the one the new-models notice uses.
function isSpanish(env) {
  return require('./model-watch.js').spanishLocale(env)
}

// The billing notice: one line for each harness the harnesses option still enables whose owner stopped
// paying for it (its billing mark, lane-marks.js). Empty when none, or when the marks cannot be read.
function billingNotice(env) {
  const { enabledHarnesses } = require('./lanes.js')
  const { sharedReadDirs } = require('./run.js')
  const { billingMarks } = require('./lane-marks.js')
  const names = enabledHarnesses({ AETHER_LANE_HARNESSES: env.CLAUDE_PLUGIN_OPTION_HARNESSES ?? env.AETHER_LANE_HARNESSES })
  const spanish = isSpanish(env)
  const seen = new Map()
  for (const dir of sharedReadDirs(env)) {
    for (const mark of billingMarks(dir)) {
      if (names.includes(mark.harness) && !seen.has(mark.harness)) seen.set(mark.harness, mark)
    }
  }
  return [...seen.values()].map((mark) => {
    const date = String(mark.at).slice(0, 10)
    const message = String(mark.message)
    if (spanish) return `Aether: ${mark.harness} sin pago desde ${date} («${message}»). No se usa hasta que corras aether-lane billing-clear ${mark.harness} o lo quites de la opción harnesses.`
    return `Aether: ${mark.harness} unpaid since ${date} ("${message}"). It is not used until you run aether-lane billing-clear ${mark.harness} or remove it from the harnesses option.`
  })
}

function welcome(root, env) {
  const version = pluginVersion(root)
  const name = version ? `Aether ${version}` : 'Aether'
  if (isSpanish(env)) return `${name} · Lead listo · dime lo que quieres, o escribe /aether:help para ver qué puedo hacer`
  return `${name} · Lead ready · tell me what you want, or type /aether:help to see what I can do`
}

function sweepNote(cwd, env) {
  try {
    const { sweepStale } = require('./worktrees.js')
    const { dataDir } = require('./run.js')
    const { swept } = sweepStale(cwd, { dataDir: dataDir(env) })
    return swept.length ? `Aether swept ${swept.length} stale run(s): ${swept.join(', ')}.` : ''
  } catch (err) {
    if (/not a git repository/i.test(err.message)) return ''
    return `Aether could not sweep stale runs: ${err.message}`
  }
}

const MAX_OTHER_RUNS = 5

function autonomyNote(cwd, session = null) {
  try {
    const { repoPaths } = require('./git.js')
    const { runsFor, runPaths, status, formatRunList } = require('./autonomy.js')
    const { mainRoot } = repoPaths(cwd)
    const { own, others } = runsFor(mainRoot, session)
    if (!own && others.length === 0) return ''
    const parts = []
    if (own) {
      const { diary } = runPaths(mainRoot, own.run.id)
      parts.push(`Autonomous run ${own.run.id} is open: load the aether:autonomous-runs skill, then read ${diary} and run \`aether-autonomy status\` before anything else.`)
      const current = status(mainRoot, { session })
      if (current && current.stop === 'quota' && current.quota) {
        parts.push(`The run is paused by the quota brake: the five-hour window resets ${current.quota.resetsAt} and the run resumes ${current.quota.resumeAt}. Do not start anything of this run before then; Aether re-arms the resume in this session.`)
      }
    } else {
      parts.push('This session has no autonomous run open.')
    }
    if (others.length > 0) {
      const list = formatRunList(others, MAX_OTHER_RUNS)
      const continues = others.slice(0, MAX_OTHER_RUNS).map(({ run }) => `aether-autonomy continue ${run.id}`).join(' or ')
      parts.push(`Autonomous runs of other sessions are open (information only, not yours): ${list}. If one of them is yours from a restarted session, continue it before anything else: ${continues}.`)
    }
    return parts.join(' ')
  } catch {
    return ''
  }
}

// The usage meter's files grow with every session, and so do the lane log, the observation files and the
// session markers: sessions not written to for 30 days go, from all of them, after the observation digest has
// kept their counts. A session whose spend cannot be archived stays, and the prunes leave a trace of it in
// prune-failures.json (lib/spend-archive.js).
function pruneOldFiles(env) {
  // The observation comes first: its digest summarizes a source before its prune deletes it. It has a try of its own, so
  // that an error in it never stops the prunes below.
  try {
    const { pruneObserve } = require('./observe-digest.js')
    const { dataDir } = require('./run.js')
    pruneObserve(dataDir(env), { days: 30 })
  } catch {
    // Housekeeping: a failed digest never blocks the session or the other prunes.
  }
  let dir = null
  try {
    const { pruneUsage: prune } = require('./report.js')
    const { pruneLog } = require('./lanes.js')
    const { pruneSessions } = require('./session.js')
    const { pruneDelegateLog } = require('./delegate-prune.js')
    const { dataDir } = require('./run.js')
    dir = dataDir(env)
    prune(dir, { days: 30 })
    pruneLog(dir, { days: 30 })
    pruneSessions(dir, { days: 30 })
    pruneDelegateLog(dir, { days: 30 })
    require('./spend-archive.js').clearFailure(dir, 'session-start')
  } catch (err) {
    // Pruning is housekeeping: it never blocks the session. What stopped it is left in the trace, which does not
    // throw either.
    try {
      if (dir !== null) require('./spend-archive.js').noteFailure(dir, 'session-start', err)
    } catch {}
  }
}

// Host harness pid and start time, projected to { pid, start } for processState comparisons.
function hostProcess({ procRoot, from }) {
  const { harnessProcess } = require('./continuity-store.js')
  const proc = harnessProcess({ procRoot, from })
  return proc ? { pid: proc.pid, start: proc.start } : null
}

// The sources that calculate and display a continuity notice (spec 030 R5, R7).
const NOTICE_SOURCES = ['startup', 'clear', 'fork']

// Marks the session; returns the reason it could not, or '' when it did.
function mark(sessionId, env, { cwd = process.cwd(), procRoot = '/proc', from = process.ppid, now = Date.now(), root = env.CLAUDE_PLUGIN_ROOT || PLUGIN_ROOT } = {}) {
  try {
    const { markSession, delegateSettingsFrom, brakeSettingsFrom, readMark, markerFile } = require('./session.js')
    const { dataDir } = require('./run.js')
    const { repoPaths } = require('./git.js')
    const { writeFileAtomic } = require('./common.js')
    const dir = dataDir(env)
    const noteDir = readMark(dir, sessionId)?.noteDir
    let repo = null
    try {
      repo = repoPaths(cwd).mainRoot
    } catch {
      repo = null
    }
    const claude = repo !== null ? hostProcess({ procRoot, from }) : null
    // The ops option is on unless it is exactly false: the mod reads the session's ops-off file.
    // The superdelegation option, the harnesses and the quota deadline go to the session's delegate file, which
    // aether-delegate reads.
    // The brake settings go to the session's brake file.
    markSession(dir, sessionId, now, {
      opsInMod: env.CLAUDE_PLUGIN_OPTION_OPS !== 'false',
      delegate: delegateSettingsFrom(env),
      brake: brakeSettingsFrom(env),
      repo,
      claude,
      plugin: pluginVersion(root),
      bootstrap: bootstrapFingerprint(root),
    })
    // Resume and compact reuse the note: keep its recorded folder when refreshing the mark, so SessionEnd
    // can still close it without git (spec 030 R3).
    if (typeof noteDir === 'string' && noteDir !== '') {
      writeFileAtomic(markerFile(dir, sessionId), JSON.stringify({ ...readMark(dir, sessionId), noteDir }) + '\n')
    }
    return ''
  } catch (err) {
    return (err && err.message) || String(err)
  }
}

// Appends the superdelegation option and the harness list to CLAUDE_ENV_FILE; returns false when it
// could not. The option is resolved by lib/superdelegation.js, and the list is the option's known names,
// or agy when none is valid: lanes.js reads it the same way.
function passSuperdelegation(env) {
  const file = env.CLAUDE_ENV_FILE
  if (!file) return false
  try {
    const { resolveOption } = require('./superdelegation.js')
    const { enabledHarnesses } = require('./lanes.js')
    const { on } = resolveOption(env)
    const harnesses = enabledHarnesses({ AETHER_LANE_HARNESSES: env.CLAUDE_PLUGIN_OPTION_HARNESSES })
    fs.appendFileSync(file, `export AETHER_SUPERDELEGATION=${on ? 'on' : 'off'}\nexport AETHER_LANE_HARNESSES=${harnesses.join(',')}\n`)
    return true
  } catch {
    return false
  }
}

// The legacy folders migrate checks (spec 030 R19).
const OLD_MIGRATION_FOLDERS = [
  path.join('.aether', 'lanes'),
  path.join('.aether', 'exams'),
  path.join('.aether', 'seats'),
  path.join('.aether', 'delegates'),
  '.aether-tmp',
  '.aether-exam',
]

function main({ input = null, part = null, env = process.env, cwd = process.cwd(), stdout = process.stdout, procRoot = '/proc', from = process.ppid, now = Date.now(), spawner } = {}) {
  if (!input) return
  const { LEAD_AGENT } = require('./session.js')
  if (input.agent_id || input.agent_type !== LEAD_AGENT) return

  const root = env.CLAUDE_PLUGIN_ROOT || path.join(__dirname, '..')
  const source = input.source === undefined ? 'startup' : input.source
  const injects = ['startup', 'clear', 'compact'].includes(source)

  // A part command prints its part of the bootstrap and does nothing else: the notes command has the side effects.
  if (part !== null) {
    if (!injects || !/^[1-9]\d*$/.test(String(part))) return
    const found = bootstrapParts(root)[Number(part) - 1]
    if (found) stdout.write(found.output)
    return
  }

  // mainRoot is the main checkout, where the notes, the runs and the .aether/ state are kept and idle skills are counted.
  // workRoot is the top of the working copy the Lead starts in, where the project's own files (CLAUDE.md, AGENTS.md,
  // skills) are read for the disorder notice. Both are null outside git.
  let mainRoot = null
  let workRoot = null
  try {
    const { repoPaths } = require('./git.js')
    const paths = repoPaths(cwd)
    mainRoot = paths.mainRoot
    workRoot = paths.worktree
  } catch {
    mainRoot = null
    workRoot = null
  }

  // 1. Before this session writes anything: evaluate the migration gate (spec 030 R19).
  let gate = null
  if (mainRoot !== null && injects) {
    try {
      const { migrationGate } = require('./tree-migrate.js')
      const { dataDir } = require('./run.js')
      gate = migrationGate(mainRoot, {
        dataDir: dataDir(env),
        now,
        selfSession: input.session_id,
        selfProcess: hostProcess({ procRoot, from }),
        procRoot,
      })
    } catch {}
  }

  // 2. Mark the session and pass superdelegation.
  const markFailure = mark(input.session_id, env, { cwd, procRoot, from, now, root })
  const passed = passSuperdelegation(env)

  const noteInput = input.cwd ? input : { ...input, cwd }

  // Resume gives no notice and prints nothing, but refreshes its session note process (spec 030 R5).
  if (source === 'resume') {
    try {
      const { continuityDir, legacyContinuityDir, readNote, updateNote, writeNote } = require('./continuity-store.js')
      const { openNote } = require('./continuity-hook.js')
      const { ensureExcluded } = require('./run.js')
      const { repoPaths } = require('./git.js')
      const dir = continuityDir({ cwd, env })
      const legacyDir = legacyContinuityDir({ cwd, env })
      const id = input.session_id
      if (!readNote(dir, id)) {
        const legacy = legacyDir !== dir ? readNote(legacyDir, id) : null
        if (legacy) {
          try {
            ensureExcluded(repoPaths(cwd).gitCommonDir)
          } catch {}
          writeNote(dir, legacy)
        } else {
          openNote(noteInput, { env, procRoot, from, source: 'resume', fork: false })
        }
      }
      const selfProcess = hostProcess({ procRoot, from })
      const refreshed = updateNote(dir, id, { source: 'resume', process: selfProcess, closed: null, cut: null })
      // A note can outlive its session marker. Reconnect it so SessionEnd can close it without git.
      if (refreshed) {
        const { dataDir } = require('./run.js')
        const { readMark, markerFile } = require('./session.js')
        const { writeFileAtomic } = require('./common.js')
        const data = dataDir(env)
        const marker = readMark(data, id)
        if (marker && marker.noteDir !== dir) {
          writeFileAtomic(markerFile(data, id), JSON.stringify({ ...marker, noteDir: dir }) + '\n')
        }
      }
    } catch {}
    // The pending models and the unpaid harnesses repeat on resume too (spec 048 B2 and C4), in the context only: the
    // person sees nothing on resume. Each is read on its own, so one that fails does not hide the other.
    let resumeLines = []
    try {
      const { dataDir } = require('./run.js')
      resumeLines.push(require('./model-watch.js').noticeFor(dataDir(env), env) || '')
    } catch { /* A notice must never stop startup. */ }
    try {
      resumeLines = resumeLines.concat(billingNotice(env))
    } catch { /* A notice must never stop startup. */ }
    resumeLines = resumeLines.filter((line) => typeof line === 'string' && line !== '')
    if (resumeLines.length > 0) stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: resumeLines.join('\n') } })}\n`)
    return
  }

  if (!NOTICE_SOURCES.includes(source) && source !== 'compact') return

  if (source === 'fork') {
    let noticeLines = []
    try {
      const { continuityDir, legacyContinuityDir } = require('./continuity-store.js')
      const { notice } = require('./continuity-notice.js')
      const { openNote } = require('./continuity-hook.js')
      const { dataDir } = require('./run.js')
      const dir = continuityDir({ cwd, env })
      const legacyDir = legacyContinuityDir({ cwd, env })
      const selfProcess = hostProcess({ procRoot, from })
      const res = notice({ cwd, session: input.session_id, source, dataDir: dataDir(env), dir, legacyDir, env, procRoot, selfProcess })
      // A fork with no earlier session has nothing to tell anyone.
      noticeLines = Array.isArray(res?.lines) && !res.first ? [...res.lines] : []
      openNote(noteInput, { env, procRoot, from, source, fork: true })
    } catch {}

    const buildForkPayload = (lines) => {
      const text = lines.join('\n')
      return JSON.stringify({
        hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text },
        systemMessage: text,
      }) + '\n'
    }
    while (noticeLines.length > 1 && buildForkPayload(noticeLines).length > PART_LIMIT) {
      noticeLines.pop()
    }
    stdout.write(buildForkPayload(noticeLines))
    return
  }

  // 3. Migrate legacy state if gate allows (spec 030 R19).
  let migrationNote = ''
  if (mainRoot !== null && injects && gate) {
    try {
      const { migrate } = require('./tree-migrate.js')
      if (gate.move) {
        const res = migrate(mainRoot, { gate })
        if (res.moved.length > 0) {
          migrationNote = `Aether moved the old state of .aether/ to its new places (${res.moved.length} folders).`
          if (res.kept.length > 0) {
            const why = res.kept.map((k) => k.why || String(k)).join(', ')
            migrationNote += ` Aether left ${res.kept.length} old folder(s) of .aether/ where they are: ${why}.`
          }
        } else if (res.kept.length > 0) {
          const why = res.kept.map((k) => k.why || String(k)).join(', ')
          migrationNote = `Aether left ${res.kept.length} old folder(s) of .aether/ where they are: ${why}.`
        }
      } else {
        const hasOld = OLD_MIGRATION_FOLDERS.some((f) => fs.existsSync(path.join(mainRoot, f)))
        if (hasOld) {
          migrationNote = `Aether left the old state of .aether/ where it is for now: ${gate.reasons.join(', ')}.`
        }
      }
    } catch {}
  }

  // 4. Ensure README map exists (spec 030 R14).
  if (mainRoot !== null && injects) {
    try {
      const { ensureReadme } = require('./tree-map.js')
      ensureReadme(mainRoot)
    } catch {}
  }

  // 5. Clean project temporary and stale items (spec 030 R17). With a run open anywhere in the
  // project the tmp folders are left alone (spec 043 R13). When the open runs cannot be read, an unreadable run.json
  // may be hiding an open one, so the cleanup fails closed and leaves the tmp folders alone too.
  let cleanNote = ''
  if (mainRoot !== null && injects) {
    try {
      const { cleanProject } = require('./tree-clean.js')
      const { dataDir } = require('./run.js')
      let openRun = true
      try {
        openRun = require('./autonomy.js').openRuns(mainRoot).length > 0
      } catch {
        openRun = true
      }
      const cleanRes = cleanProject(cwd, { dataDir: dataDir(env), now, openRun })
      if (cleanRes?.removed?.length > 0) {
        const names = cleanRes.removed.map((r) => path.relative(cwd, r.path))
        const shown = names.slice(0, 3).join(', ')
        const rest = names.length > 3 ? ` and ${names.length - 3} more.` : '.'
        cleanNote = `Aether cleaned ${names.length} old item(s) of .aether/: ${shown}${rest}`
      }
    } catch {}
  }

  let noticeLines = []
  // A first session in a project (no earlier note): its one line goes only to the person at startup, never to the
  // Lead's context, so a project with no notes keeps the context it always had.
  let firstSession = false
  let dir = null
  if (NOTICE_SOURCES.includes(source)) {
    try {
      const { continuityDir, legacyContinuityDir } = require('./continuity-store.js')
      const { notice } = require('./continuity-notice.js')
      const { openNote } = require('./continuity-hook.js')
      const { dataDir } = require('./run.js')
      dir = continuityDir({ cwd, env })
      const legacyDir = legacyContinuityDir({ cwd, env })
      const selfProcess = hostProcess({ procRoot, from })
      const res = notice({ cwd, session: input.session_id, source, dataDir: dataDir(env), dir, legacyDir, env, procRoot, selfProcess })
      noticeLines = Array.isArray(res?.lines) ? [...res.lines] : []
      firstSession = Boolean(res?.first)
      openNote(noteInput, { env, procRoot, from, source, fork: false })
    } catch {}
  }

  // 6. Prune old files and notes.
  pruneOldFiles(env)
  if (dir && (source === 'startup' || source === 'clear')) {
    try {
      const { pruneNotes } = require('./continuity-store.js')
      pruneNotes(dir, { cwd })
    } catch {}
  }

  let tidyLines = []
  let idleLines = []
  let idleEntries = []
  let idleDataDir = null
  if (source === 'startup' || source === 'clear') {
    try {
      const os = require('node:os')
      const { isSpanish } = require('./continuity-store.js')
      const { detect, noticeLines: tidyNoticeLines } = require('./tidy-detect.js')
      const home = env.HOME || os.homedir()
      const spanish = isSpanish(env)
      const findings = detect(workRoot ?? cwd, { home })?.findings || []
      const lines = tidyNoticeLines(findings, { spanish })
      if (Array.isArray(lines) && lines.length > 0) {
        tidyLines = [...lines]
      }
    } catch {}
    if (mainRoot !== null) {
      try {
        const { dataDir } = require('./run.js')
        const { isSpanish } = require('./continuity-store.js')
        const { idleSkills, idleLine } = require('./skill-idle.js')
        const spanish = isSpanish(env)
        const data = dataDir(env)
        const idle = idleSkills(data, { repo: mainRoot, now })
        const line = idleLine(idle.map((s) => s.name), { spanish })
        if (line) {
          idleLines = [line]
          idleEntries = idle
          idleDataDir = data
        }
      } catch {}
    }
  }

  // The background skill search (spec 060 R1, R10): every startup of a project launches it, the first session or not, and
  // nothing waits for it. Its one line (the last recorded run and this launch) is built here, at once, for the context. The
  // person gets only the results of the last run in systemMessage: the launch is said to the Lead, not on every start to
  // the person (the welcome line is the person's line, spec 024 R9). Both are trimmed when the payload is too long.
  // It runs before the topic notice, which is only for a search that did not launch (spec 060 finding 23).
  let autoLine = ''
  let autoNews = ''
  let autoLaunched = false
  // The runs this notice covers (spec 060 R10, finding 12): counted before the launch, and marked as shown once the notice
  // is in the output. A notice trimmed away below keeps its runs for the next start.
  let autoThrough = null
  let autoData = null
  if (source === 'startup' && mainRoot !== null) {
    try {
      const { spawnAutoSkills, startupAutoNotice, autoRunCount } = require('./skill-auto.js')
      const { dataDir } = require('./run.js')
      const data = dataDir(env)
      const through = autoRunCount({ dataDir: data, repo: mainRoot })
      const { launched } = spawnAutoSkills({ cwd: workRoot ?? cwd, trigger: 'startup', dataDir: data, env, spawner, session: input?.session_id ?? null })
      autoLaunched = Boolean(launched)
      autoLine = startupAutoNotice({ dataDir: data, repo: mainRoot, launched, through })
      autoNews = startupAutoNotice({ dataDir: data, repo: mainRoot, launched: false, through })
      autoData = data
      autoThrough = through
    } catch { /* A background search must never stop startup. */ }
  }

  let topicLines = []
  let topicEntries = []
  let topicDataDir = null
  // A launched background search replaces the manual notice: the Lead searches by hand only when it did not start.
  if (source === 'startup' && firstSession && mainRoot !== null && !autoLaunched) {
    const runsPath = path.join(mainRoot, '.aether', 'runs')
    const autonomyPath = path.join(mainRoot, '.aether', 'autonomy')
    if (!fs.existsSync(runsPath) && !fs.existsSync(autonomyPath)) {
      try {
        const { detectUncoveredTopics, topicLine } = require('./skill-topics.js')
        const { dataDir } = require('./run.js')
        const os = require('node:os')
        const top = workRoot ?? cwd
        const home = env.HOME || os.homedir()
        const data = dataDir(env)
        const topics = detectUncoveredTopics({ cwd: top, home, dataDir: data, session: input.session_id })
        const notice = topicLine(topics)
        if (notice) {
          topicLines.push(notice)
          topicEntries = topics
          topicDataDir = data
        }
      } catch {}
    }
  }

  const baseContext = [
    'Aether mode is active.',
    passed ? '' : "Aether could not pass the superdelegation option to this session's commands, so superdelegation is off.",
    markFailure ? `Aether could not mark this session (${markFailure}): the spec and plan guard and the usage meter are off in it.` : '',
    migrationNote,
    cleanNote,
    sweepNote(cwd, env),
  ].filter(Boolean).join('\n\n')
  // The git hygiene sweep (spec 062 R9 a): at a startup, after the stale runs and the tree cleaning above, at most once per
  // repository every 10 minutes. Its line goes to the person and to the Lead's context. A failure never breaks the hook.
  let hygieneLine = ''
  if (source === 'startup' && mainRoot !== null) {
    try {
      const { sweep } = require('./git-hygiene.js')
      const { stampDue, writeStamp } = require('./tree-clean.js')
      const { dataDir } = require('./run.js')
      const data = dataDir(env)
      if (stampDue(data, mainRoot, 'hygiene', now)) {
        writeStamp(data, mainRoot, 'hygiene', now)
        hygieneLine = sweep(cwd, { sessionId: input.session_id, env, spanish: isSpanish(env), procRoot, dataDir: data }).line ?? ''
      }
    } catch {
      hygieneLine = ''
    }
  }
  // The calibration proposals of the last reading (spec 036 R21): one line of the notes command, never of a part.
  // A note must never stop startup.
  let calibrationNote = ''
  try {
    const { dataDir } = require('./run.js')
    calibrationNote = require('./observe-notice.js').proposalsNote(dataDir(env))
  } catch { /* A note must never stop startup. */ }
  // The pending models of the last daily reading (spec 043 R3, spec 048 B2): one line of the notes command, never of a part.
  // It repeats at every start while a model is pending (not in the table, not dismissed). A broken or missing reading adds
  // nothing. Like every note here, it must never stop startup.
  let modelLine = ''
  try {
    const { dataDir } = require('./run.js')
    modelLine = require('./model-watch.js').noticeFor(dataDir(env), env) || ''
  } catch { modelLine = '' }
  // The harnesses whose owner stopped paying: one line each, at every start, until the mark is cleared.
  // A note must never stop startup.
  let billingLines = []
  try {
    billingLines = billingNotice(env)
  } catch { billingLines = [] }
  // The pending findings are the main checkout's; the promotion candidates are the ledger of the worktree the session starts in
  // (spec 061 R4, R6).
  let lessonsLine = ''
  if (source === 'startup' && mainRoot !== null) {
    try {
      const { isSpanish } = require('./continuity-store.js')
      lessonsLine = require('./lessons.js').startupNotice(mainRoot, { spanish: isSpanish(env), ledgerRoot: workRoot ?? mainRoot })
    } catch { lessonsLine = '' }
  }
  let memoryLine = ''
  if (source === 'startup' && mainRoot !== null) {
    try {
      const { isSpanish } = require('./continuity-store.js')
      memoryLine = require('./memory.js').startupNotice(mainRoot, { env, spanish: isSpanish(env) })
    } catch { memoryLine = '' }
  }
  // The open run's note stays the last thing of the context (tests/session-start-autonomy.test.js): the continuity notice
  // goes before it.
  const runNote = autonomyNote(cwd, input.session_id)

  // The welcome line is for the person and only at startup: a clear or a compact inside a session adds none. At startup the
  // notices of confirmed issues (spec 020) are shown too, oldest first, claiming only those that keep the whole output within
  // PART_LIMIT: one that does not fit stays pending without holding back a smaller later one.
  const welcomeLine = source === 'startup' ? welcome(root, env) : null
  let noticeLine = () => ''
  // The continuity notice that goes to the Lead's context (none for a project's first session), and the whole context.
  const contextOf = (lines) => {
    const contextNotice = firstSession ? '' : lines.join('\n')
    const additionalContext = [baseContext, hygieneLine, contextNotice, tidyLines.join('\n'), idleLines.join('\n'), topicLines.join('\n'), autoLine, calibrationNote, modelLine, billingLines.join('\n'), lessonsLine, memoryLine, runNote]
      .filter(Boolean)
      .join('\n\n')
    return { contextNotice, additionalContext }
  }
  const buildPayload = (lines, issueNotices = []) => {
    const { contextNotice, additionalContext } = contextOf(lines)
    const output = { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }
    if (welcomeLine !== null) {
      // The new-models line goes to the person too: the context alone never reaches them. On clear and compact it
      // stays in the context only, and the trim below drops it there first.
      const sysLines = [welcomeLine, hygieneLine, ...lines, autoNews, modelLine, ...billingLines, lessonsLine, ...issueNotices.map((n) => noticeLine(n))].filter((s) => typeof s === 'string' && s !== '')
      output.systemMessage = sysLines.join('\n')
    } else if (source === 'clear' && contextNotice) {
      output.systemMessage = contextNotice
    }
    return JSON.stringify(output) + '\n'
  }

  // The length of the skill line alone, in a payload of its own: a line that fits alone and is left out here waits for the
  // next start (finding 15), so the cursor below does not move past it.
  const autoAloneLength = autoLine === '' ? 0 : JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: autoLine },
    ...(autoNews ? { systemMessage: autoNews } : {}),
  }).length + 1

  // The payload holds the whole context, so its length is the one to check. The model notice goes first. Then the notices
  // that come back at every start (lessons, memory, hygiene, topic, idle, tidy): the owner meets them again next time, so
  // leaving one out costs least. The skill line goes last: it is said once, and a line left out waits for the next start.
  while ((modelLine !== '' || autoLine !== '' || lessonsLine !== '' || memoryLine !== '' || hygieneLine !== '' || topicLines.length > 0 || idleLines.length > 0 || tidyLines.length > 0) && buildPayload(noticeLines).length > PART_LIMIT) {
    if (modelLine !== '') {
      modelLine = ''
    } else if (lessonsLine !== '') {
      lessonsLine = ''
    } else if (memoryLine !== '') {
      memoryLine = ''
    } else if (hygieneLine !== '') {
      hygieneLine = ''
    } else if (topicLines.length > 0) {
      topicLines.pop()
    } else if (idleLines.length > 0) {
      idleLines.pop()
    } else if (tidyLines.length > 0) {
      tidyLines.pop()
    } else {
      autoLine = ''
      autoNews = ''
    }
  }

  while (noticeLines.length > 1 && buildPayload(noticeLines).length > PART_LIMIT) {
    noticeLines.pop()
  }

  // The background runs the notice covered are marked once, so the next start does not repeat them (finding 12). The mark
  // moves on when the line is in the payload, and also when it was trimmed away but cannot fit even alone: such a line would
  // otherwise grow the backlog without end (finding 14). A line trimmed only because the rest of the payload was too long
  // keeps its mark back, so the next start shows it (finding 15). A note must never stop startup.
  const autoHeld = autoLine === '' && autoAloneLength > 0 && autoAloneLength <= PART_LIMIT
  if (autoThrough !== null && autoData && !autoHeld) {
    try {
      require('./skill-auto.js').markStartupNoticeShown({ dataDir: autoData, repo: mainRoot, through: autoThrough })
    } catch { /* A note must never stop startup. */ }
  }

  if (idleLines.length > 0 && idleEntries.length > 0 && idleDataDir) {
    try {
      const { recordNotice } = require('./skill-registry.js')
      for (const s of idleEntries) {
        recordNotice(idleDataDir, { time: now, session: input.session_id, repo: mainRoot, kind: 'idle-skills', name: s.name })
      }
    } catch {}
  }
  if (topicLines.length > 0 && topicEntries.length > 0 && topicDataDir) {
    try {
      const { recordNotice } = require('./skill-registry.js')
      for (const topic of topicEntries) {
        recordNotice(topicDataDir, { time: now, session: input.session_id ?? null, repo: mainRoot, kind: 'topic-search', name: topic.id })
      }
    } catch {}
  }

  let issueNotices = []
  if (welcomeLine !== null) {
    try {
      const { dataDir } = require('./run.js')
      const store = require('./observe-notice.js')
      noticeLine = store.noticeLine
      issueNotices = store.takeNotices(dataDir(env), (list) => buildPayload(noticeLines, list).length <= PART_LIMIT)
    } catch { /* A notice must never stop startup. */ }
  }
  const payload = buildPayload(noticeLines, issueNotices)
  stdout.write(payload)
}

module.exports = {
  NOTICE_SOURCES,
  PART_LIMIT,
  bootstrapParts,
  splitParts,
  main,
}
