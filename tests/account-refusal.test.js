'use strict'

// The account refusals a harness states in words when the owner's account, not the quota or the payment, cannot make the
// call (lib/account-refusal.js): agy's disabled account, Codex's expired token and its stdin notice, Muse's retired model
// access. The texts are the issues' own, as data. No harness is called and no file is read.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { accountRefusal, accountIn } = require('../plugins/aether/lib/account-refusal.js')
const { billingRefusal } = require('../plugins/aether/lib/billing-refusal.js')
const { quotaRefusal } = require('../plugins/aether/lib/quota-refusal.js')

const CASES = [
  ['disabled', 'This service has been disabled in this account for violation of Terms of Service'],
  ['auth', '{"type":"error","status":401,"code":"token_expired"}'],
  ['stdin', 'Reading additional input from stdin...'],
  ['model-access', 'model `x` does not exist or you lack access'],
]
const STDIN_NOTICE = 'Reading additional input from stdin...'
const AGY_QUOTA = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 163h22m27s.'
const MUSE_QUOTA = 'API error 429: Subscription quota exhausted. Your usage window resets at 2026-10-26T00:00:00Z. (rate_limit_error)'
const MUSE_402 = 'API error 402 [request_id=0f1e2d3c-7191-4936-98d3-000000000000]: Billing verification failed. Billing Issue.'

test('each account refusal gives its class and its line as the message, plain and after the exit prefix', () => {
  for (const [klass, text] of CASES) {
    assert.deepEqual(accountRefusal(text), { class: klass, message: text }, klass)
    assert.deepEqual(accountRefusal(`exit 1: ${text}`), { class: klass, message: text }, `${klass} after the exit prefix`)
  }
})

test('the stdin notice is a refusal only when it is the whole text: notice lines are skipped when another line decides', () => {
  assert.deepEqual(accountRefusal('Reading additional input from stdin'), { class: 'stdin', message: 'Reading additional input from stdin' }, 'the trailing dots are optional')
  assert.deepEqual(accountRefusal(`${STDIN_NOTICE}\n${STDIN_NOTICE}\n`), { class: 'stdin', message: STDIN_NOTICE }, 'a notice repeated is still the whole text')
  assert.equal(accountRefusal(`${STDIN_NOTICE}\nerror: sandbox denied`), null, 'the notice and a sandbox error are no account refusal')
  assert.deepEqual(accountRefusal(`${STDIN_NOTICE}\n${CASES[1][1]}`), { class: 'auth', message: CASES[1][1] }, 'the notice and a 401 token_expired are auth')
})

test('a JSON line event gives the class of its inner string, and the message is that string', () => {
  const event = JSON.stringify({ type: 'error', message: 'model `x` does not exist or you lack access' })
  assert.deepEqual(accountRefusal(event), { class: 'model-access', message: 'model `x` does not exist or you lack access' })
  const disabled = JSON.stringify({ type: 'turn.failed', error: { message: CASES[0][1] } })
  assert.deepEqual(accountRefusal(disabled), { class: 'disabled', message: CASES[0][1] })
})

test('the message is cut to the 300 characters billing refusals use', () => {
  const long = `This service has been disabled in this account for violation of Terms of Service ${'x'.repeat(400)}`
  assert.equal(accountRefusal(long).message.length, 300)
  assert.equal(accountRefusal(long).class, 'disabled')
})

test('a quota text, a bare 429, a billing 402 and a non-string are not account refusals', () => {
  for (const text of [AGY_QUOTA, MUSE_QUOTA, 'API error 429 [request_id=r]: rate limited', 'API error 401: invalid key', MUSE_402]) {
    assert.equal(accountRefusal(text), null, text)
  }
  assert.equal(accountRefusal(''), null)
  assert.equal(accountRefusal(undefined), null)
  assert.equal(accountRefusal(null), null)
  assert.equal(accountRefusal(42), null)
  assert.equal(accountRefusal({ message: CASES[0][1] }), null)
  assert.equal(quotaRefusal(AGY_QUOTA) !== null, true, 'agy\'s quota is still a quota refusal')
  assert.equal(billingRefusal(MUSE_402) !== null, true, 'the 402 is still a billing refusal')
})

test('accountIn returns the first refusal among texts', () => {
  assert.deepEqual(accountIn(AGY_QUOTA, null, CASES[2][1], CASES[3][1]), { class: 'stdin', message: CASES[2][1] })
  assert.deepEqual(accountIn(MUSE_402, CASES[3][1]), { class: 'model-access', message: CASES[3][1] })
  assert.equal(accountIn(AGY_QUOTA, MUSE_402, undefined), null)
  assert.equal(accountIn(), null)
})

test('the module makes no call and reads no file', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'aether', 'lib', 'account-refusal.js'), 'utf8')
  assert.match(source, /^\/\/ Family: none\./m)
  const requires = [...source.matchAll(/require\('([^']+)'\)/g)].map((match) => match[1])
  assert.deepEqual(requires, ['./billing-refusal.js'], 'it needs only the message length of billing-refusal.js')
  assert.doesNotMatch(source, /child_process|node:fs|readFile|spawn|exec|fetch\(/)
})
