'use strict'

// The account refusals a harness states in words when the owner's account, not a quota or a payment, cannot make the
// call: agy's «This service has been disabled in this account for violation of Terms of Service», Codex's 401 with
// `token_expired`, Codex's «Reading additional input from stdin» notice (class `stdin`), and Muse's «model `x` does not
// exist or you lack access». Every path that calls a harness reads them here, next to quota-refusal.js and
// billing-refusal.js; the caller marks the pair for ACCOUNT_MARK_MINUTES (lib/router-slow.js).
// The stdin notice is a refusal only when it is the whole of a text: every non-empty line is the notice, with or without
// its trailing dots. codex-cli prints that notice before failures of other causes too, so when another line is in the
// text the notice lines are skipped and the other lines decide (a 401 token_expired is `auth`, a sandbox error is none).
// Not an account refusal: a quota text, a bare 429, a billing 402 (billing-refusal.js).
// The message is the matching line cut to MESSAGE_CHARS, and a JSON line event gives the class of its inner string.
// Family: none.

const { MESSAGE_CHARS } = require('./billing-refusal.js')

const STDIN_NOTICE_RE = /^Reading additional input from stdin\.{0,3}$/i

const PATTERNS = [
  ['disabled', (text) => /this service has been disabled in this account for violation of terms of service/i.test(text)],
  ['auth', (text) => /\b401\b/.test(text) && /token_expired/i.test(text)],
  ['model-access', (text) => /does not exist or you lack access/i.test(text)],
]

// The class of the first pattern the text matches, or null.
function classOf(text) {
  const found = PATTERNS.find(([, matches]) => matches(text))
  return found ? found[0] : null
}

// A line of a JSON event carries its message inside the object: the string that matches is the message, not the JSON
// around it. A line that does not parse, or whose inner strings do not match, is its own message.
function refusalOf(line) {
  const own = classOf(line)
  if (own === null) return null
  let parsed
  try {
    parsed = JSON.parse(line)
  } catch {
    return { class: own, message: line }
  }
  const strings = []
  const collect = (value) => {
    if (typeof value === 'string') strings.push(value)
    else if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === 'object') Object.values(value).forEach(collect)
  }
  collect(parsed)
  for (const text of strings) {
    const inner = classOf(text)
    if (inner !== null) return { class: inner, message: text }
  }
  return { class: own, message: line }
}

// The non-empty lines of a text. A failed call's reason starts with its exit (`exit 1: …`, lib/harness/structured.js
// parseRun): the exit prefix is removed, and the message is what follows.
function linesOf(text) {
  return text
    .split('\n')
    .map((raw) => raw.trim().replace(/^exit (?:\d+|unknown): /, '').trim())
    .filter((line) => line !== '')
}

// Returns { class, message } for the text's account refusal, or null. Null for anything else, including a non-string.
// A text whose every line is the stdin notice is class `stdin`. Otherwise the notice lines are skipped, and the first
// other line that states a refusal decides.
function accountRefusal(text) {
  if (typeof text !== 'string' || text === '') return null
  const lines = linesOf(text)
  if (lines.length > 0 && lines.every((line) => STDIN_NOTICE_RE.test(line))) {
    return { class: 'stdin', message: lines[0].slice(0, MESSAGE_CHARS) }
  }
  for (const line of lines) {
    if (STDIN_NOTICE_RE.test(line)) continue
    const refusal = refusalOf(line)
    if (refusal !== null) return { class: refusal.class, message: refusal.message.slice(0, MESSAGE_CHARS) }
  }
  return null
}

// The first account refusal among the texts a failed call left (its parsed reason, its error, its stderr, its stdout),
// or null.
function accountIn(...texts) {
  for (const text of texts) {
    const refusal = accountRefusal(text)
    if (refusal) return refusal
  }
  return null
}

module.exports = { accountRefusal, accountIn }
