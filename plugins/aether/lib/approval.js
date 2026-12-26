'use strict'

// The approval receipt (spec 074 R3, plan §6), for a host with no plan approval that code can verify: the Lead
// records a written proposal, the owner answers with its code, and this checks that answer in the transcript. The
// record is .aether/autonomy/proposals.jsonl, written only here (aether-guard refuses every other writer):
// «proposal» lines, one «approval» line when a code is redeemed, by a run (via start) or by itself (via approve), and
// «design» lines, the designs the engine of aether-flow ran to approval (plan §6).
// Family: none.

const fs = require('node:fs')
const crypto = require('node:crypto')
const path = require('node:path')
const autonomy = require('./autonomy.js')
const { ownerMessages, findTranscript } = require('./voice.js')
const { repoPaths } = require('./git.js')
const { host: currentHost } = require('./host/index.js')

const SECTIONS = ['Intención', 'Criterios', 'Recursos', 'Ruta', 'Supuestos', 'Qué esperará de ti', 'Costo y tiempo estimados']
const ROUTES = [
  { route: 'none', words: /\bsin diseno\b|\bno design\b/, label: 'sin diseño' },
  { route: 'short', words: /\bdiseno breve\b|\bshort design\b/, label: 'diseño breve' },
  { route: 'spec', words: /\bspec (?:y|and) plan\b/, label: 'spec y plan' },
]

const fold = (text) => String(text).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex')

const HEADING = /^ {0,3}(#{1,6})\s+(?:\d+[.)]\s*)?(.*?)[\s#]*$/
const LABEL = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:\*\*([^*]+?)\*\*\s*:?|([^:*#|]+?)\s*:)\s*(.*)$/

// The required sections of a proposal and their text: a heading, a bold label or a «Name:» line. A section ends at
// the next required one, or at a heading of its own level or above.
function sectionsOf(content) {
  const names = new Map(SECTIONS.map((name) => [fold(name), name]))
  const found = new Map()
  let current = null
  let level = 7
  for (const line of content.split(/\r?\n/)) {
    const heading = line.match(HEADING)
    const label = heading ? null : line.match(LABEL)
    const title = heading ? heading[2] : label ? label[1] || label[2] : null
    const name = title === null ? undefined : names.get(fold(title).replace(/\*\*/g, '').replace(/\s*\(.*\)\s*/g, ' ').replace(/:\s*$/, '').trim())
    if (name) {
      current = name
      level = heading ? heading[1].length : 7
      found.set(name, [label ? label[3] : ''])
    } else if (heading && heading[1].length <= level) {
      current = null
    } else if (current) {
      found.get(current).push(line)
    }
  }
  return new Map([...found].map(([name, lines]) => [name, lines.join('\n').trim()]))
}

function ceilingsOf(content, resources) {
  const own = autonomy.ceilingsFromPlan(content)
  return own.hasLine ? own : autonomy.ceilingsFromPlan(`Topes: ${resources.replace(/\s*\n\s*/g, ' ')}`)
}

// What a proposal declares, or the reason it cannot be approved.
function readProposal(content) {
  const sections = sectionsOf(content)
  const missing = SECTIONS.filter((name) => !sections.get(name))
  if (missing.length) return { ok: false, reason: `the proposal lacks these sections (or they are empty): ${missing.join(', ')}` }
  const declared = ROUTES.filter((r) => r.words.test(fold(sections.get('Ruta'))))
  if (declared.length !== 1) return { ok: false, reason: `«Ruta» must name exactly one of: ${ROUTES.map((r) => `«${r.label}»`).join(', ')}` }
  const { hours, usd } = ceilingsOf(content, sections.get('Recursos'))
  if (hours === null || usd === null) return { ok: false, reason: 'the ceilings cannot be read: write them under «Recursos» as one figure of hours and one of dollars («8 h, US$ 50»)' }
  return { ok: true, route: declared[0].route, ceilings: { hours, usd } }
}

const recordsFile = (mainRoot) => path.join(autonomy.autonomyDir(mainRoot), 'proposals.jsonl')

// A line that cannot be read throws: a damaged record never counts as «not used yet».
function readRecords(mainRoot) {
  let text
  try {
    text = fs.readFileSync(recordsFile(mainRoot), 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

function append(mainRoot, record) {
  fs.mkdirSync(path.dirname(recordsFile(mainRoot)), { recursive: true })
  fs.appendFileSync(recordsFile(mainRoot), JSON.stringify(record) + '\n')
}

// The code binds the content, the repository and the session: a change to any of them is another code.
const codeOf = (content, mainRoot, session) => `P-${sha(JSON.stringify([sha(content), mainRoot, session])).slice(0, 6).toUpperCase()}`

function propose(file, session, { cwd = process.cwd(), now = Date.now() } = {}) {
  if (!session) throw new Error('a proposal needs a session')
  const { mainRoot } = repoPaths(cwd)
  const full = fs.realpathSync(path.resolve(cwd, file))
  const content = fs.readFileSync(full, 'utf8')
  const read = readProposal(content)
  if (!read.ok) return read
  const code = codeOf(content, mainRoot, session)
  return autonomy.withGrantsLock(mainRoot, () => {
    const records = readRecords(mainRoot).filter((r) => r.code === code)
    if (records.some((r) => r.type === 'approval')) return { ok: false, reason: `${code} was already used; change the proposal to ask again` }
    const known = records.find((r) => r.type === 'proposal')
    if (known && (known.sha256 !== sha(content) || known.session !== session)) return { ok: false, reason: `${code} is taken by another proposal; change the text and propose again` }
    if (!known || known.file !== full) {
      // The same text proposed from another path keeps its first time: what the owner answered stays valid.
      append(mainRoot, { type: 'proposal', code, session, file: full, sha256: sha(content), route: read.route, time: known ? known.time : new Date(now).toISOString(), content })
    }
    return { ok: true, code, file: full, route: read.route, ceilings: read.ceilings, answer: `apruebo ${code}` }
  })
}

function unchanged(record) {
  try {
    return sha(fs.readFileSync(record.file, 'utf8')) === record.sha256
  } catch {
    return false
  }
}

const APPROVES = '(?:apruebo|aprobado|aprobada|approve|approved)'
const GAP = '[\\s:,\\-—–«»"\'`*()\\[\\]]'

// How a message answers a code: 'ok' when one appearance approves it, else why none does.
function approvalIn(text, code) {
  const nfc = String(text).normalize('NFC')
  const forms = [
    `(?<![\\p{L}\\p{N}])${APPROVES}(?!\\p{L})${GAP}+(?:(?:la|el|esta|este|mi|propuesta|proposal|the|plan|c[oó]digo|code)${GAP}+){0,3}${code}(?![\\p{L}\\p{N}])`,
    `(?<![\\p{L}\\p{N}])${code}(?![\\p{L}\\p{N}])${GAP}*(?:(?:queda|est[aá]|is)\\s+)?(?:aprobad[oa]|approved)(?!\\p{L})`,
  ]
  let why = 'the message names the code without approving it'
  for (const form of forms) {
    for (const hit of nfc.matchAll(new RegExp(form, 'giu'))) {
      if (autonomy.occurrenceNegated(nfc, hit.index, hit[0])) {
        why = autonomy.NEGATED_REASON
        continue
      }
      const before = nfc.slice(0, hit.index).split(/[.!?\n]/).pop()
      const after = nfc.slice(hit.index + hit[0].length).match(/^[^.!?\n]*(.?)/)[1]
      if (before.includes('¿') || after === '?') {
        why = 'the approval is asked as a question'
        continue
      }
      return 'ok'
    }
  }
  return why
}

// Text a host puts in the transcript with the user role (context blocks, notices of its agents) is not the owner.
const INJECTED = /^\s*(?:<|# AGENTS\.md instructions)/

// The owner's message that approves `record` with `quote`, sent after the proposal was recorded.
function findApproval(record, quote, { env = process.env, host = currentHost(), configDir = env.CLAUDE_CONFIG_DIR } = {}) {
  const harness = host.transcriptHarness
  const file = findTranscript(record.session, { env, harness, ...(harness === 'claude' ? { configDir } : {}) })
  let text = null
  try {
    if (file) text = fs.readFileSync(file, 'utf8')
  } catch {
    text = null
  }
  if (text === null) return { ok: false, reason: `no transcript for session ${record.session}` }
  const wanted = autonomy.normalize(quote)
  const code = record.code.toLowerCase()
  const proposed = Date.parse(record.time)
  let reason = `the quote is not in the owner's messages of session ${record.session}`
  for (const message of ownerMessages(text.split('\n'), { maxChars: Infinity })) {
    const said = autonomy.normalize(message.text)
    if (INJECTED.test(message.text) || !said.includes(wanted) || !said.includes(code)) continue
    if (!(Date.parse(message.time) > proposed)) {
      reason = 'the message with the quote is not later than the proposal'
      continue
    }
    const answer = approvalIn(message.text, record.code)
    if (answer === 'ok') return { ok: true, time: message.time }
    reason = answer
  }
  return { ok: false, reason }
}

// Verifies `code` and `quote`, runs `action` on the approved proposal and, when it returns, records the code as used:
// one lock holds the three, so a code opens one thing.
function redeem(mainRoot, { code, quote, session, via }, action, { env = process.env, host, now = Date.now(), configDir } = {}) {
  const wantedCode = String(code || '').trim().toUpperCase()
  return autonomy.withGrantsLock(mainRoot, () => {
    const records = readRecords(mainRoot).filter((r) => r.code === wantedCode)
    // The latest line of a code names the path its text was last proposed from.
    const record = records.filter((r) => r.type === 'proposal').pop()
    const refuse = (reason) => ({ ok: false, reason })
    if (!record) return refuse(`no proposal with code ${wantedCode} in this repository`)
    if (record.session !== session) return refuse(`proposal ${wantedCode} belongs to another session`)
    if (records.some((r) => r.type === 'approval')) return refuse(`${wantedCode} was already used; change the proposal and ask again`)
    if (!unchanged(record)) return refuse('the proposal file changed or is gone since it was recorded; run propose again and ask the owner for the new code')
    if (!autonomy.normalize(quote).includes(wantedCode.toLowerCase())) return refuse(`the quote must be the owner's approval with the code: apruebo ${wantedCode}`)
    if (Array.from(autonomy.normalize(quote)).length < autonomy.MIN_QUOTE) return refuse(`the quote must have at least ${autonomy.MIN_QUOTE} characters`)
    const found = findApproval(record, quote, { env, host: host || currentHost(), configDir })
    if (!found.ok) return refuse(found.reason)
    const approved = { code: wantedCode, route: record.route, file: record.file, content: record.content, quoteTime: found.time, ceilings: readProposal(record.content).ceilings }
    const result = action(approved)
    append(mainRoot, { type: 'approval', code: wantedCode, session, via, quote, quoteTime: found.time, time: new Date(now).toISOString() })
    return { ok: true, proposal: approved, result }
  })
}

// The approval of a swarm that opens no run.
function approve({ code, quote, session }, { cwd = process.cwd(), env = process.env, host, now } = {}) {
  const { mainRoot } = repoPaths(cwd)
  const out = redeem(mainRoot, { code, quote, session, via: 'approve' }, () => null, { env, host, now })
  if (!out.ok) return out
  const { route, file, quoteTime } = out.proposal
  return { ok: true, reason: null, code: out.proposal.code, route, file, quoteTime }
}

// What lets `session` launch a swarm: its open run, else its latest approve whose proposal is unchanged. Null when
// neither. `route` is the one the proposal declared, null for a run that was opened without a proposal.
function permission(mainRoot, session) {
  const open = autonomy.openRuns(mainRoot).find(({ run }) => autonomy.runSessions(run).has(session))
  if (open) return { kind: 'run', id: open.run.id, route: (open.run.proposal && open.run.proposal.route) || null }
  const records = readRecords(mainRoot)
  const receipt = records.filter((r) => r.type === 'approval' && r.via === 'approve' && r.session === session).pop()
  if (!receipt) return null
  const record = records.filter((r) => r.type === 'proposal' && r.code === receipt.code).pop()
  return record && unchanged(record) ? { kind: 'receipt', code: receipt.code, route: record.route } : null
}

const DESIGN_DOCUMENTS = ['spec.md', 'plan.md', 'design.md']

// The hash of each design document a feature folder holds.
function designOf(mainRoot, feature) {
  const found = {}
  for (const doc of DESIGN_DOCUMENTS) {
    try {
      found[doc] = sha(fs.readFileSync(path.join(mainRoot, feature, doc), 'utf8'))
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }
  }
  return found
}

// Written by the engine that ran the design to approval, never by a model.
function recordDesign(mainRoot, { feature, flow }, { now = Date.now() } = {}) {
  autonomy.withGrantsLock(mainRoot, () => append(mainRoot, { type: 'design', feature, flow, documents: designOf(mainRoot, feature), time: new Date(now).toISOString() }))
}

// Whether the documents of `feature` are those of its latest approved design: a change to them asks for it again.
function designApproved(mainRoot, feature) {
  const record = readRecords(mainRoot).filter((r) => r.type === 'design' && r.feature === feature).pop()
  if (!record || Object.keys(record.documents).length === 0) return false
  return JSON.stringify(record.documents) === JSON.stringify(designOf(mainRoot, feature))
}

module.exports = {
  recordDesign,
  designApproved,
  SECTIONS,
  sectionsOf,
  readProposal,
  propose,
  approve,
  redeem,
  permission,
  approvalIn,
}
