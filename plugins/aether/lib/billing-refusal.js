'use strict'

// The billing refusals a harness states in words when its owner no longer pays for it: Muse's 402 «Billing verification
// failed. Billing Issue.», Codex's «The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account»
// (codex-cli 0.166.0, 2026-12-01, with no plan behind the account), and the plain payment wordings. Every path that
// calls a harness reads them here, next to quota-refusal.js, and a billing refusal leaves a harness-wide mark that
// never expires (lane-marks.js markBilling), so that no pair of the harness is chosen until the owner pays again.
// Not billing: agy's «Individual quota reached. Please upgrade your subscription…» (a quota), a bare 429, and a retired
// model («model `x` does not exist or you lack access»). The message is the matching line, cut to MESSAGE_CHARS.
// Family: none.

const MESSAGE_CHARS = 300

const BILLING_PATTERNS = [
  /model is not supported when using Codex with a ChatGPT account/i,
  /payment required/i,
  /billing issue/i,
  /billing verification failed/i,
  /insufficient (credits|balance)/i,
  /subscription (expired|inactive|canceled)/i,
]

// A 402 that names billing or payment, on the same line, is billing too.
function matches(text) {
  if (/\b402\b/.test(text) && /billing|payment/i.test(text)) return true
  return BILLING_PATTERNS.some((pattern) => pattern.test(text))
}

// A line of a JSON event (Codex prints one per line) carries its message inside the object: the string that matches is
// the message, not the JSON around it.
function messageOf(line) {
  if (!matches(line)) return null
  let parsed
  try {
    parsed = JSON.parse(line)
  } catch {
    return line
  }
  const strings = []
  const collect = (value) => {
    if (typeof value === 'string') strings.push(value)
    else if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === 'object') Object.values(value).forEach(collect)
  }
  collect(parsed)
  return strings.find((text) => matches(text)) ?? line
}

// Returns { message } for the first line of text that states a billing refusal, or null. Null for anything else,
// including a non-string.
function billingRefusal(text) {
  if (typeof text !== 'string' || text === '') return null
  for (const raw of text.split('\n')) {
    // A failed call's reason starts with its exit (`exit 1: …`, lib/harness/structured.js parseRun): the message is what follows.
    const line = raw.trim().replace(/^exit (?:\d+|unknown): /, '')
    if (line === '') continue
    const message = messageOf(line)
    if (message !== null) return { message: message.slice(0, MESSAGE_CHARS) }
  }
  return null
}

// The first billing refusal among the texts a failed call left (its parsed reason, its error, its stderr, its stdout),
// or null.
function billingIn(...texts) {
  for (const text of texts) {
    const refusal = billingRefusal(text)
    if (refusal) return refusal
  }
  return null
}

module.exports = { MESSAGE_CHARS, billingRefusal, billingIn }
