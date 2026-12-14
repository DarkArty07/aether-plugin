// Mark timer of an Aether Lead session: it beats through `aether-autonomy beat` on start and every minute, so the
// hours of an autonomous run leave out the time the machine was suspended. The beat is a bin run with no model
// request; the timer imports nothing from lib/, and a beat that fails is ignored until the next one.

const LEAD = 'aether:lead'
// How often the mark is written, in milliseconds.
const BEAT_MS = 60_000
// How long one beat may run before it is killed, in milliseconds.
const BEAT_TIMEOUT_MS = 10_000
const SESSION_ID = /^[A-Za-z0-9-]+$/

// session id → the timer that beats for it, so that the session's end (or its next start) cancels it.
const timers = new Map()

// The directory a beat runs in: the session's working directory, or the project root when that directory no longer
// exists (the Lead's shell left inside a deleted worktree). It follows opsCwd in register.js; it is written here
// because register.js imports this file.
async function beatCwd($) {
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

// One beat: the bin of this plugin, run in the session's working directory or, when it is gone, the project root.
// A failure leaves the mark as it was.
async function beat($, session) {
  try {
    const cwd = await beatCwd($)
    await $.process.run(['node', `${$.plugin.root}/bin/aether-autonomy`, 'beat', '--session', session], { cwd, timeoutMs: BEAT_TIMEOUT_MS })
  } catch {
    // The next minute's beat tries again.
  }
}

function cancel(session) {
  const timer = timers.get(session)
  if (timer === undefined) return
  timers.delete(session)
  timer.cancel()
}

export function registerAwake(on) {
  // A Lead's start beats at once, so a resumed or reloaded session has its mark on the first second, then every minute.
  on('classic.SessionStart', { agent_type: LEAD }, async ($, e, next) => {
    if (typeof e.session_id === 'string' && SESSION_ID.test(e.session_id)) {
      const session = e.session_id
      cancel(session)
      void beat($, session)
      timers.set(session, $.clock.every(BEAT_MS, () => void beat($, session)))
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // The session.end registration names its session with a matcher: the engine allows one unmatched hook on it per plugin, and
  // register.js keeps that one.
  on('session.end', { sessionId: SESSION_ID }, async ($, e, next) => {
    cancel(e.sessionId)
    return next(e)
  }).catch(($, e, next) => next(e))
}
