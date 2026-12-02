'use strict'

// On-disk quota exhaustion marks for lanes (`lanes/marks/<harness>__<group>.json`).
// An unconfirmed mark (rate limit, missing/unknown balance, or absent used percent) lasts
// DEFAULT_MARK_MINUTES. A mark is confirmed and holds until the reset only when reading
// has an explicit balance showing the group under reserve. A call refused in words for quota (agy's «Individual quota
// reached», Muse's subscription 429; `refusal`) leaves an unconfirmed mark with `reason: "quota refusal"` (confirmed to
// a reset only when its own reading shows the group under reserve, issue 063): it holds the default length, not the
// reset the message states, which is kept in `statedResetMs` (agy) or `statedResetAt` (Muse) for people to read: agy's
// quota structure changes between days and
// the stated reset was once wrong, while a refused call costs a failed process and no tokens, so the group is tried
// again every hour. A live refusal mark is not replaced by a mark that is not confirmed, so a later reading with a
// balance does not lift it. Marks never shorten.
//
// Marks heal themselves. An unconfirmed mark is read as ending at most its `minutes` after it was written (60 when the
// file says none), whatever its `until` says. A mark that came from a reading (any but a refusal's) is lifted when a
// fresh reading, taken after the mark, shows every window above the reserve (liftIfHealthy): providers renew a quota
// without saying so. agy's refusal mark is never lifted by a reading, since /usage does not show an individual limit;
// it ends by itself. Muse's subscription refusal is the exception (issue 75): its reading is the allowance of the
// same windows the 429 refuses for, so a healthy reading lifts its mark, but only one observed after the refusal: Muse
// keeps the last allowance with no expiry, and a stale one is what the refused call had already seen.
//
// Marks of spent pairs live in one store: this directory, which the swarm reads and the router reads and writes.
// Marks the router once kept apart, under `<dataDir>/router/lanes/marks/`, are moved here on the first read
// (`migrateRouterMarks`).
// Family: lane.

const fs = require('node:fs')
const path = require('node:path')
const { writeAtomic, withLock } = require('./common.js')

const DEFAULT_MARK_MINUTES = 60
const REFUSAL_REASON = 'quota refusal'
// The longest a mark can legitimately hold: a confirmed mark lasts until a window resets, and the longest window is
// the weekly one. A day is added for the clock of whoever reports the reset. A mark beyond this is damaged, or was
// written under a clock far ahead, and is no mark.
const MAX_MARK_MS = 8 * 24 * 60 * 60 * 1000
// A lock held longer than this belongs to a process that died inside it.
const LOCK_STALE_MS = 10 * 1000
const LOCK_WAIT_MS = 2 * 1000

function marksDir(dataDir) {
  return path.join(dataDir, 'lanes', 'marks')
}

// The store the router used to keep apart, `<dataDir>/router/lanes/marks/`. A literal on purpose: router-marks.js
// cannot be required from this file (the dependency goes the other way).
function legacyRouterMarksDir(dataDir) {
  return path.join(dataDir, 'router', 'lanes', 'marks')
}

function markFile(dataDir, harness, group) {
  return path.join(marksDir(dataDir), `${encodeURIComponent(String(harness))}__${encodeURIComponent(String(group))}.json`)
}

function parseDate(val) {
  if (typeof val === 'string') {
    const ms = Date.parse(val)
    return Number.isFinite(ms) ? ms : NaN
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val
  }
  return NaN
}

// The mark in raw if it is live at `now`, or null. An unconfirmed mark never ends later than `minutes` after `at`
// (DEFAULT_MARK_MINUTES for a file that says none): a file that says more was not written by markDry, or by a table
// whose length was lower, and is read as ending then.
function parseMark(raw, now) {
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (typeof data.until !== 'number' || !Number.isFinite(data.until)) return null
  // An end beyond what a mark can hold is damage, not a long mark: it is no mark.
  if (data.until > now + MAX_MARK_MS) return null
  if (data.confirmed !== true && Number.isFinite(data.at)) {
    const minutes = Number.isFinite(data.minutes) && data.minutes > 0 ? data.minutes : DEFAULT_MARK_MINUTES
    const longest = data.at + minutes * 60 * 1000
    if (data.until > longest) data = { ...data, until: longest }
  }
  if (data.until <= now) return null
  return data
}

// A mark as stored, read without judging whether it is live: the migration compares the raw `until` numbers, so an
// expired mark is moved or merged the same way and stays expired. Null when the file cannot be read as a mark
// (missing, not JSON, not an object, or with no finite numeric `until`).
function readStoredMark(file) {
  let data
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (typeof data.until !== 'number' || !Number.isFinite(data.until)) return null
  return data
}

// Moves one file of the old router store into the single store: the same name, by rename, or copy and delete.
// When the store already holds the same name, the mark whose `until` is later is kept (a tie keeps the one already
// in the store), so a mark never shortens; the other mark's `reason` and `source` are kept in the kept mark's
// `alsoReasons` array. Returns 'moved', 'skipped' (left where it is: not a mark), or null (left for the next read).
function migrateOneMark(dataDir, entry) {
  const oldFile = path.join(legacyRouterMarksDir(dataDir), entry)
  const storeFile = path.join(marksDir(dataDir), entry)
  try {
    return withLock(storeFile, () => {
      if (!fs.existsSync(oldFile)) return null
      const oldMark = readStoredMark(oldFile)
      if (oldMark === null) return 'skipped'
      const current = readStoredMark(storeFile)
      if (current === null) {
        if (fs.existsSync(storeFile)) {
          // The store's file is no mark: the readable old mark replaces it, and nothing readable is lost.
          writeAtomic(storeFile, `${JSON.stringify(oldMark, null, 2)}\n`)
        } else {
          try {
            fs.renameSync(oldFile, storeFile)
          } catch {
            fs.copyFileSync(oldFile, storeFile)
            fs.unlinkSync(oldFile)
          }
          return 'moved'
        }
      } else {
        const oldWins = oldMark.until > current.until
        const winner = oldWins ? oldMark : current
        const loser = oldWins ? current : oldMark
        const entryOf = { source: loser.source ?? null, reason: loser.reason ?? null, until: loser.until }
        const alsoReasons = []
        const addReason = (r) => {
          if (!r || typeof r !== 'object') return
          const item = { source: r.source ?? null, reason: r.reason ?? null, until: r.until }
          if (!alsoReasons.some((had) => had.source === item.source && had.reason === item.reason && had.until === item.until)) {
            alsoReasons.push(item)
          }
        }
        if (Array.isArray(winner.alsoReasons)) winner.alsoReasons.forEach(addReason)
        if (Array.isArray(loser.alsoReasons)) loser.alsoReasons.forEach(addReason)
        addReason(entryOf)
        writeAtomic(storeFile, `${JSON.stringify({ ...winner, alsoReasons }, null, 2)}\n`)
      }
      try {
        fs.unlinkSync(oldFile)
      } catch {}
      return 'moved'
    }, { waitMs: LOCK_WAIT_MS, staleMs: LOCK_STALE_MS })
  } catch {
    return null
  }
}

// Moves every `<harness>__<group>.json` of the old router store into the single store and removes the old files.
// Runs on the first read of `liveMark`, `liveMarks` and of `readAllMarks`, and again at no cost when the old folder
// is empty or missing. A file that cannot be read as a mark is left where it is and named in `skipped`, never
// deleted. Never throws: a read that triggers the migration still reads.
function migrateRouterMarks(dataDir) {
  const result = { moved: [], skipped: [] }
  let entries
  try {
    entries = fs.readdirSync(legacyRouterMarksDir(dataDir))
  } catch {
    return result
  }
  for (const entry of entries.sort()) {
    if (entry.startsWith('.') || !entry.endsWith('.json')) continue
    if (!path.basename(entry, '.json').includes('__')) continue
    const outcome = migrateOneMark(dataDir, entry)
    if (outcome === 'moved') result.moved.push(entry)
    else if (outcome === 'skipped') result.skipped.push(entry)
  }
  return result
}

function readLiveMark(dataDir, harness, group, now = Date.now()) {
  let raw
  try {
    raw = fs.readFileSync(markFile(dataDir, harness, group), 'utf8')
  } catch {
    return null
  }
  return parseMark(raw, now)
}

function liveMark(dataDir, harness, group, now = Date.now()) {
  try {
    migrateRouterMarks(dataDir)
  } catch {}
  return readLiveMark(dataDir, harness, group, now)
}

// The live marks, sorted. known(harness, group), when given, keeps only the marks of a group the lane table has: a file
// of a group the table dropped (agy's old `gemini` key, since the table split it into `neon` and `hydrogen`) is no mark for anyone.
function liveMarks(dataDir, now = Date.now(), known = null) {
  try {
    migrateRouterMarks(dataDir)
  } catch {}
  const dir = marksDir(dataDir)
  let entries
  try {
    entries = fs.readdirSync(dir)
  } catch {
    return []
  }
  const result = []
  for (const entry of entries) {
    if (!entry.endsWith('.json') || entry.startsWith('.')) continue
    let raw
    try {
      raw = fs.readFileSync(path.join(dir, entry), 'utf8')
    } catch {
      continue
    }
    const data = parseMark(raw, now)
    if (data === null) continue
    if (known !== null && !known(data.harness, data.group)) continue
    result.push(data)
  }
  result.sort((a, b) => {
    const keyA = `${a.harness}/${a.group}`
    const keyB = `${b.harness}/${b.group}`
    return keyA < keyB ? -1 : (keyA > keyB ? 1 : 0)
  })
  return result
}

// Whether every window of a reading has a balance above the reserve: a reading that can lift a mark. A group that is
// unknown, has no windows, or has a window without a balance (grok reading a missing percentage as 0 % used) is not.
function healthyReading(reading, reserve) {
  if (!reading || typeof reading !== 'object' || reading.unknown === true || reading.usedPercentAbsent === true) return false
  if (!reading.windows || typeof reading.windows !== 'object') return false
  const windows = Object.values(reading.windows)
  return windows.length > 0 && windows.every((w) => w && typeof w.remaining === 'number' && Number.isFinite(w.remaining) && w.remaining > reserve)
}

// Whether a reading lifts a live mark: the mark did not come from a refusal (Muse's subscription refusal excepted,
// below); the reading was taken after the mark was written (a reading from before it is what the call that ended for
// quota had seen) and not after `now`; its source, when it says when it was written (source.ts), is not older than
// the mark either, since a harness that keeps its last observation in a file is read at any time but shows what was
// written then (a source without a readable time leaves the rule out); it is younger than lifeMs, by when it was taken
// and by its own source's age; and it is healthy. A muse refusal's mark (issue 75) is lifted only by a reading newer
// than the mark itself: by its source's time when it has one, as Muse's allowance always does, else by when it was taken.
function liftable(mark, reading, { readAt, reserve, lifeMs, now = Date.now() }) {
  if (!mark) return false
  const refusal = mark.reason === REFUSAL_REASON
  if (refusal && mark.harness !== 'muse') return false
  if (!Number.isFinite(readAt) || readAt > now || now - readAt >= lifeMs) return false
  if (Number.isFinite(mark.at) && readAt < mark.at) return false
  const sourceTs = Date.parse(reading && reading.source && reading.source.ts)
  if (Number.isFinite(sourceTs) && Number.isFinite(mark.at) && sourceTs < mark.at) return false
  if (refusal) {
    const observedAt = Number.isFinite(sourceTs) ? sourceTs : readAt
    if (!Number.isFinite(mark.at) || observedAt <= mark.at) return false
  }
  const sourceAge = reading && reading.source && reading.source.ageMinutes
  if (typeof sourceAge === 'number' && sourceAge * 60 * 1000 >= lifeMs) return false
  return healthyReading(reading, reserve)
}

// Removes the mark file of a mark that was read, unless a newer mark has taken its place.
function liftMark(dataDir, mark) {
  const file = markFile(dataDir, mark.harness, mark.group)
  return withLock(file, () => {
    let current
    try {
      current = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return false
    }
    if (!current || current.at !== mark.at) return false
    try {
      fs.unlinkSync(file)
      return true
    } catch {
      return false
    }
  }, { waitMs: LOCK_WAIT_MS, staleMs: LOCK_STALE_MS })
}

// The live mark of a group after a reading was given the chance to lift it: null when there is none or it was lifted,
// the mark when it still holds. readAt is when the reading was taken. A file that cannot be removed leaves the mark.
function liftIfHealthy(dataDir, { harness, group, reading, readAt, reserve, lifeMs, now = Date.now() }) {
  const mark = liveMark(dataDir, harness, group, now)
  if (mark === null || !liftable(mark, reading, { readAt, reserve, lifeMs, now })) return mark
  return liftMark(dataDir, mark) ? null : mark
}

// refusal is of a call a harness refused for quota in words (quota-refusal.js): { resetMs } for agy, whose reset is
// a duration, or { resetsAt } for Muse, whose 429 states a moment. The mark holds `minutes` from now, whatever reset
// the message states; that reset is kept in the mark as statedResetMs or statedResetAt, for information. A
// reading that shows the group under the reserve, with its reset ahead, confirms the mark until that reset even when
// the call refused (issue 063): the window the reading shows is the fact, and the refusal's own reset is still not read.
function markDry(dataDir, { harness, group, reading = null, reserve, now = Date.now(), minutes = DEFAULT_MARK_MINUTES, refusal = null }) {
  const usedPercentAbsent = Boolean(reading && reading.usedPercentAbsent)

  let confirmed = false
  let until = null
  let resetsAt = null

  if (reading && typeof reading === 'object' && !reading.unknown && !reading.usedPercentAbsent && reading.windows && typeof reading.windows === 'object') {
    const windows = Object.values(reading.windows)
    const allNumeric = windows.length > 0 && windows.every((w) => w && typeof w.remaining === 'number' && Number.isFinite(w.remaining))
    // A reading with any window whose reset is in the past is not a confirmed
    // reading (issue 015): the odd reading that opened the issue paired a spent
    // weekly window with a 5-hour window that had reset six days earlier.
    const anyResetInPast = windows.some((w) => {
      const ms = parseDate(w && w.resetsAt)
      return Number.isFinite(ms) && ms <= now
    })
    if (allNumeric && !anyResetInPast) {
      const underReserve = windows.filter((w) => w.remaining <= reserve)
      if (underReserve.length > 0) {
        const resets = underReserve.map((w) => parseDate(w.resetsAt))
        const allLegibleAndFuture = resets.every((ms) => Number.isFinite(ms) && ms > now && ms <= now + MAX_MARK_MS)
        if (allLegibleAndFuture) {
          confirmed = true
          until = Math.max(...resets)
          resetsAt = new Date(until).toISOString()
        }
      }
    }
  }

  if (!confirmed) {
    until = now + minutes * 60 * 1000
    resetsAt = null
  }

  const candidate = {
    harness,
    group,
    at: now,
    until,
    confirmed,
    resetsAt,
    usedPercentAbsent,
  }
  if (!confirmed) candidate.minutes = minutes
  if (refusal) {
    candidate.reason = REFUSAL_REASON
    candidate.statedResetMs = Number.isFinite(refusal.resetMs) && refusal.resetMs > 0 ? refusal.resetMs : null
    if (typeof refusal.resetsAt === 'string' || refusal.resetsAt === null) candidate.statedResetAt = refusal.resetsAt
  }

  try {
    migrateRouterMarks(dataDir)
  } catch {}
  const file = markFile(dataDir, harness, group)
  return withLock(file, () => {
    const existing = readLiveMark(dataDir, harness, group, now)
    if (existing && typeof existing.until === 'number' && existing.until >= candidate.until) {
      return existing
    }
    // A reading with a balance does not lift a refusal's mark; only a reading that shows the group dry replaces it.
    if (existing && existing.reason === REFUSAL_REASON && !refusal && !candidate.confirmed) return existing
    writeAtomic(file, JSON.stringify(candidate, null, 2) + '\n')
    return candidate
  }, { waitMs: LOCK_WAIT_MS, staleMs: LOCK_STALE_MS })
}

// The billing mark of a harness (billing-refusal.js): one file per harness, `<harness>__billing.json`, in the same store.
// It is harness-wide and has no expiry: it holds until `clearBilling` removes it, when the owner pays again. It has no
// `until`, so the quota readers (parseMark, liveMarks) never read it as a quota mark. Written as
// `{ harness, at, message, reason: "billing" }`, `at` an ISO time.
const BILLING_REASON = 'billing'

function billingMarkFile(dataDir, harness) {
  return path.join(marksDir(dataDir), `${encodeURIComponent(String(harness))}__billing.json`)
}

function readBillingMark(dataDir, harness) {
  let data
  try {
    data = JSON.parse(fs.readFileSync(billingMarkFile(dataDir, harness), 'utf8'))
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (data.reason !== BILLING_REASON || data.harness !== harness) return null
  return data
}

// Every billing mark of the store, sorted by harness.
function billingMarks(dataDir) {
  let entries
  try {
    entries = fs.readdirSync(marksDir(dataDir))
  } catch {
    return []
  }
  const result = []
  for (const entry of entries.sort()) {
    if (entry.startsWith('.') || !entry.endsWith('__billing.json')) continue
    const harness = decodeURIComponent(entry.slice(0, -'__billing.json'.length))
    const mark = readBillingMark(dataDir, harness)
    if (mark !== null) result.push(mark)
  }
  return result
}

// Writes the billing mark of a harness, unless it has one already: the first refusal's date and message are kept.
// Returns the mark that holds.
function markBilling(dataDir, { harness, message, now = Date.now() }) {
  const file = billingMarkFile(dataDir, harness)
  return withLock(file, () => {
    const existing = readBillingMark(dataDir, harness)
    if (existing !== null) return existing
    const mark = { harness, at: new Date(now).toISOString(), message: String(message ?? ''), reason: BILLING_REASON }
    writeAtomic(file, `${JSON.stringify(mark, null, 2)}\n`)
    return mark
  }, { waitMs: LOCK_WAIT_MS, staleMs: LOCK_STALE_MS })
}

// Removes the billing mark of a harness: the mark it removed, or null when it had none.
function clearBilling(dataDir, harness) {
  const file = billingMarkFile(dataDir, harness)
  return withLock(file, () => {
    const mark = readBillingMark(dataDir, harness)
    if (mark === null) return null
    try {
      fs.unlinkSync(file)
    } catch {
      return null
    }
    return mark
  }, { waitMs: LOCK_WAIT_MS, staleMs: LOCK_STALE_MS })
}

module.exports = {
  BILLING_REASON,
  billingMarkFile,
  readBillingMark,
  billingMarks,
  markBilling,
  clearBilling,
  DEFAULT_MARK_MINUTES,
  REFUSAL_REASON,
  marksDir,
  legacyRouterMarksDir,
  MAX_MARK_MS,
  LOCK_STALE_MS,
  LOCK_WAIT_MS,
  markFile,
  markDry,
  migrateRouterMarks,
  readLiveMark,
  liveMark,
  liveMarks,
  healthyReading,
  liftable,
  liftMark,
  liftIfHealthy,
}
