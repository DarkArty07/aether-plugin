'use strict'

// The account refusals a harness states in words when the owner's account, not a quota or a payment, cannot make the
// call: agy's «This service has been disabled in this account for violation of Terms of Service», Codex's 401 with
// `token_expired` and its «Reading additional input from stdin» (the wording of a stdin that a call did not close), and
// Muse's «model `x` does not exist or you lack access». Every path that calls a harness reads them here, next to
// quota-refusal.js and billing-refusal.js; the caller marks the pair for ACCOUNT_MARK_MINUTES (lib/router-slow.js).
// Not an account refusal: a quota text, a bare 429, a billing 402 (billing-refusal.js). The message is the matching line
// cut to MESSAGE_CHARS, and a JSON line event gives the class of its inner string.
// Family: none.

const { MESSAGE_CHARS } = require('./billing-refusal.js')

const PATTERNS = [
  ['disabled', (text) => /this service has been disabled in this account for violation of terms of service/i.test(text)],
  ['auth', (text) => /\b401\b/.test(text) && /token_expired/i.test(text)],
  ['stdin', (text) => /reading additional input from stdin/i.test(text)],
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

// Returns { class, message } for the first line of text that states an account refusal, or null. Null for anything
// else, including a non-string.
function accountRefusal(text) {
  if (typeof text !== 'string' || text === '') return null
  for (const raw of text.split('\n')) {
    // A failed call's reason starts with its exit (`exit 1: …`, lib/harness/structured.js parseRun): the message is what follows.
    const line = raw.trim().replace(/^exit (?:\d+|unknown): /, '')
    if (line === '') continue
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
