// Progress bar of an Aether Lead session: every minute it asks `aether-report --progress` for the session's open work and
// shows that one line in the status bar, clearing the bar when no work is open. The read is a bin run with no model
// request; the bar imports nothing from lib/, and a read that fails or answers badly changes nothing until the next minute.

const LEAD = 'aether:lead'
// How often the bar is refreshed, in milliseconds.
const TICK_MS = 60_000
// How long one read may run before it is killed, in milliseconds.
const READ_TIMEOUT_MS = 10_000
const SESSION_ID = /^[A-Za-z0-9-]+$/

// session id → the timer that refreshes its bar, so that the session's end (or its next start) cancels it.
const timers = new Map()

// The directory a read runs in: the session's working directory, or the project root when that directory no longer
// exists (the Lead's shell left inside a deleted worktree). It follows beatCwd in awake.mjs.
async function readCwd($) {
  try {
    const sessionCwd = await $.session.cwd()
    if (sessionCwd && (await $.fs.exists(sessionCwd)) === true) return sessionCwd
  } catch {
    // Fall back to project root when the runtime has no session.cwd.
  }
  try {
    return (await $.env.get('CLAUDE_PROJECT_DIR')) || undefined
  } catch {
    return undefined
  }
}

// The answer of the bin when it is a line {"active": boolean, "text": string} that means something; anything else is null.
function progressFrom(stdout) {
  let parsed
  try {
    parsed = JSON.parse(String(stdout).trim())
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || typeof parsed.active !== 'boolean') return null
  if (parsed.active === false) return { active: false }
  if (typeof parsed.text !== 'string' || parsed.text.length === 0) return null
  return { active: true, text: parsed.text }
}

// One refresh: the bar shows the session's open work, or is cleared when there is none. A failed read changes nothing.
async function refresh($, session) {
  try {
    const cwd = await readCwd($)
    const result = await $.process.run(['node', `${$.plugin.root}/bin/aether-report`, '--progress', '--session', session], { cwd, timeoutMs: READ_TIMEOUT_MS })
    if (result.exitCode !== 0) return
    const progress = progressFrom(result.stdout)
    if (progress === null) return
    $.ui.status(progress.active ? progress.text : undefined)
  } catch {
    // The next minute's refresh tries again.
  }
}

function cancel(session) {
  const timer = timers.get(session)
  if (timer === undefined) return false
  timers.delete(session)
  timer.cancel()
  return true
}

export function registerProgress(on) {
  // A Lead's start arms the refresh; a second start of the same session replaces the timer, not adds one.
  on('classic.SessionStart', { agent_type: LEAD }, async ($, e, next) => {
    if (typeof e.session_id === 'string' && SESSION_ID.test(e.session_id)) {
      const session = e.session_id
      cancel(session)
      timers.set(session, $.clock.every(TICK_MS, () => void refresh($, session)))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // The session.end registration names its session with a matcher: the engine allows one unmatched hook on it per plugin, and
  // register.js keeps that one. The bar is cleared only for a session whose timer this file armed.
  on('session.end', { sessionId: SESSION_ID }, async ($, e, next) => {
    if (cancel(e.sessionId)) {
      try {
        $.ui.status(undefined)
      } catch {
        // The bar is left as it is when the platform refuses the clear.
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))
}
