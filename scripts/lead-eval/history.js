#!/usr/bin/env node
'use strict'

// Historical measurements of Claude Code's main Lead thread. See --help for the selection and interval.
const { parseArgs } = require('node:util')
const { CATEGORIES, SCRIPT_SCOPES, classifyCall } = require('./history-classify.js')
const { HistoryError, findTranscripts, readDocument, records, selectSessions } = require('./history-input.js')
const { sampleTurns, compareLabels } = require('./history-sample.js')

const THRESHOLDS = [5, 8, 10, 15, 20]
const DIRECT = new Set(['read', 'edit', 'script', 'test', 'other'])
const DIRECT_WARNING = /(?:^|\n)Aether: (?:the direct-path limit for this turn was reached|se alcanzó el límite del camino directo en este turno) \(/i
const VERDICT_WARNING = /(?:^|\n)(?:Aether continuity: delegated task result\(s\) arrived without a verdict|Continuidad de Aether:.*sin veredicto)/i
const BOOTSTRAP = /^(?:Aether mode is active\.|You are the Lead of Aether mode: the owner's right hand\.)/
const MODEL_CLASSES = ['haiku', 'sonnet', 'opus', 'fable', 'external', 'unknown']
const KNOWN_CLAUDE = /(?:^|-)(haiku|sonnet|opus|fable)(?:-|$)/
const WARNING_TYPES = ['directBudget', 'pendingVerdict']
const MAX_EVENTS = 500_000
const MAX_TURN_CALLS = 50_000

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d))?$/.test(value)) return NaN
  const date = value.slice(0, 10)
  const midnight = new Date(date)
  if (!Number.isFinite(+midnight) || midnight.toISOString().slice(0, 10) !== date) return NaN
  return Date.parse(value)
}

function mapZeros(keys) {
  return Object.fromEntries(keys.map((key) => [key, 0]))
}

function reportFor(from, to, selection) {
  const sensitivity = () => Object.fromEntries(THRESHOLDS.map((value) => [value, {
    turnsReaching: 0, turnsExceeding: 0, inWindowCrossings: 0, excessCalls: 0,
  }]))
  return {
    schema: 1,
    interval: { from: new Date(from).toISOString(), to: new Date(to).toISOString(), endExclusive: true },
    selection,
    coverage: {
      candidateFiles: 0, duplicateFiles: 0, skippedDirectories: 0, selectedIds: 0, unmatchedSelectedIds: 0,
      filesScanned: 0, leadFiles: 0, sessionsInWindow: 0, explicitFiles: 0, agentSettingFiles: 0, hookEvidenceFiles: 0,
    },
    quality: {
      oversizedLines: 0, invalidLines: 0, truncatedFiles: 0, missingTimestamps: 0, outOfOrderRecords: 0,
      excludedAgentRecords: 0, foreignSessionRecords: 0, duplicateRecords: 0, duplicateCalls: 0,
    },
    turns: { total: 0, ownerPrompts: 0, queuedPrompts: 0, partial: 0, withoutKnownStart: 0, byCallCount: { zero: 0, short: 0, medium: 0, long: 0 } },
    calls: {
      total: 0, direct: 0, byCategory: mapZeros(CATEGORIES), scriptsByScope: mapZeros(SCRIPT_SCOPES),
      byResult: { succeeded: 0, failed: 0, unknown: 0 }, byModel: mapZeros(MODEL_CLASSES),
    },
    responses: { textMessages: 0, turnsWithText: 0 },
    warnings: Object.fromEntries(WARNING_TYPES.map((key) => [key, {
      events: 0, turns: 0, followedByDirect: 0, followedByOrchestration: 0, followedByText: 0, withoutObservedResponse: 0,
    }])),
    sensitivity: {
      directCalls: sensitivity(),
      sourceReadsAndEdits: sensitivity(),
      currentBudgetApproximation: { turnsReaching: 0, inWindowCrossings: 0, excessCalls: 0, unknownResultsCounted: 0 },
    },
  }
}

function textParts(content) {
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []
  return content.map((block) => typeof block === 'string' ? block : block?.type === 'text' || block?.type === 'input_text' ? block.text : null)
    .filter((part) => typeof part === 'string')
}

function evidenceOf(record) {
  if (record.type === 'agent-setting' && 'agentSetting' in record) return record.agentSetting === 'aether:lead' ? 'agentSetting' : 'other'
  if (['session_meta', 'session-start', 'session_start'].includes(record.type) &&
      [record.agentType, record.agent_type, record.agent].includes('aether:lead')) return 'hookEvidence'
  return null
}

function hookContext(record, eventName) {
  const source = record.attachment ?? record
  const hook = source.hookSpecificOutput ?? source.data?.hookSpecificOutput
  if (hook?.hookEventName === eventName) return textParts(hook.additionalContext)
  const event = source.hookEvent ?? source.hookEventName ?? source.event ?? ''
  if (typeof event !== 'string' || event.split(':')[0] !== eventName) return []
  if (!['hook_additional_context', 'hook_success', 'hook_response', 'attachment', 'system', 'progress'].includes(source.type)) return []
  return [source.content, source.additionalContext, source.output, source.stdout].flatMap(textParts)
}

function hasBootstrap(record) {
  if (!['system', 'progress', 'attachment', 'hook_response', 'session-start', 'session_start'].includes(record.type)) return false
  return hookContext(record, 'SessionStart').some((part) => BOOTSTRAP.test(part.trimStart()))
}

function isAgent(record) {
  return record.isSidechain === true || record.is_sidechain === true || Boolean(record.agentId || record.agent_id || record.parentAgentId || record.parent_tool_use_id) ||
    [record.agentType, record.agent_type].some((value) => typeof value === 'string' && value !== '' && value !== 'aether:lead' && record.type !== 'agent-setting')
}

function ownerPrompt(record, blocks) {
  if (record.type !== 'user' || record.isMeta || record.isCompactSummary || record.toolUseResult !== undefined ||
      ('origin' in record && record.origin?.kind !== 'human') ||
      blocks.some((block) => block?.type === 'tool_result')) return false
  return blocks.some((part) => typeof part === 'string' && part.trim() && !/^\s*<(?:system-reminder|local-command|command-|task-notification)/.test(part)) ||
    blocks.some((part) => ['image', 'input_image'].includes(part?.type))
}

function queuedPrompt(record) {
  return record.type === 'attachment' && record.attachment?.type === 'queued_command' && record.attachment.commandMode === 'prompt'
}

function warningKinds(record, blocks) {
  let parts = []
  if (['system', 'progress', 'attachment', 'hook_response'].includes(record.type)) {
    parts = [...hookContext(record, 'PostToolUse'), ...hookContext(record, 'Stop')]
  }
  if (record.type === 'user' && (record.isMeta || record.origin?.kind !== 'human' || blocks.some((block) => block?.type === 'tool_result'))) {
    const content = record.message?.content
    const embedded = [...textParts(content), ...blocks.filter((block) => block?.type === 'tool_result').flatMap((block) => textParts(block.content))]
    for (const part of embedded) {
      if (!part.includes('Aether')) continue
      for (const match of part.matchAll(/<system-reminder>\s*(?:PostToolUse|Stop)[^\n<]*?hook additional context:\s*([\s\S]*?)<\/system-reminder>/g)) parts.push(match[1])
    }
  }
  return WARNING_TYPES.filter((key) => parts.some((part) => (key === 'directBudget' ? DIRECT_WARNING : VERDICT_WARNING).test(part.trimStart())))
}

function startTurn(time = NaN) {
  return { time, before: false, after: false, any: false, calls: [], byId: new Map(), text: new Set(), warnings: new Map() }
}

function modelClass(value) {
  if (typeof value !== 'string' || !value) return 'unknown'
  if (!value.startsWith('claude-')) return value.startsWith('<') ? 'unknown' : 'external'
  return KNOWN_CLAUDE.exec(value)?.[1] ?? 'unknown'
}

function inSourceBudget(call) {
  return ['read', 'edit'].includes(call.activity.category) && !['temporary', 'external', 'state'].includes(call.activity.target)
}

function finishTurn(turn, report, sample, session, order, incomplete) {
  if (!turn.any) return false
  const { turns, calls, responses, warnings, sensitivity } = report
  turns.total++
  if (!Number.isFinite(turn.time)) turns.withoutKnownStart++
  if (turn.before || turn.after || incomplete || !Number.isFinite(turn.time)) turns.partial++
  const inWindow = turn.calls.filter((call) => call.inWindow)
  const length = inWindow.length
  const turnLength = length === 0 ? 'zero' : length <= 5 ? 'short' : length < 15 ? 'medium' : 'long'
  turns.byCallCount[turnLength]++
  if (turn.text.size) responses.turnsWithText++
  responses.textMessages += turn.text.size
  for (const [kind, warning] of turn.warnings) {
    warnings[kind].turns++
    let direct = false
    let orchestration = false
    const text = [...turn.text].some((order) => order > warning)
    for (const call of inWindow) {
      if (call.order <= warning) continue
      direct ||= DIRECT.has(call.activity.category)
      orchestration ||= call.activity.category === 'orchestration'
    }
    warnings[kind].followedByDirect += Number(direct)
    warnings[kind].followedByOrchestration += Number(orchestration)
    warnings[kind].followedByText += Number(text)
    warnings[kind].withoutObservedResponse += Number(!direct && !orchestration && !text)
  }

  let directCount = 0
  let sourceCount = 0
  let reads = 0
  let edits = 0
  const reached = { directCalls: new Set(), sourceReadsAndEdits: new Set() }
  const exceeded = { directCalls: new Set(), sourceReadsAndEdits: new Set() }
  const current = sensitivity.currentBudgetApproximation
  let currentReached = false
  for (const call of turn.calls) {
    const { activity, inWindow, result, model } = call
    const direct = DIRECT.has(activity.category)
    const source = inSourceBudget(call)
    if (direct) directCount++
    if (source) sourceCount++
    if (inWindow) {
      calls.total++
      calls.direct += Number(direct)
      calls.byCategory[activity.category]++
      calls.byResult[result]++
      calls.byModel[model]++
      if (activity.scriptScope) calls.scriptsByScope[activity.scriptScope]++
    }
    for (const [population, counted, count] of [['directCalls', direct, directCount], ['sourceReadsAndEdits', source, sourceCount]]) {
      if (!counted || !inWindow) continue
      for (const threshold of THRESHOLDS) {
        if (count >= threshold) reached[population].add(threshold)
        if (count === threshold) sensitivity[population][threshold].inWindowCrossings++
        if (count > threshold) {
          exceeded[population].add(threshold)
          sensitivity[population][threshold].excessCalls++
        }
      }
    }
    // Approximate the historical PostToolUse rule from available call results and lexical path classes.
    const budgetCall = source || (activity.target === 'temporary' && activity.action === 'edit')
    if (!budgetCall || result === 'failed') continue
    if (activity.action === 'read') reads++
    if (activity.action === 'edit') edits++
    if (inWindow) {
      if (result === 'unknown') current.unknownResultsCounted++
      if (reads >= 10 || edits >= 3) currentReached = true
      if (reads === 10 && activity.action === 'read' && edits < 3 || edits === 3 && activity.action === 'edit' && reads < 10) current.inWindowCrossings++
      else if (reads >= 10 || edits >= 3) current.excessCalls++
    }
  }
  for (const population of Object.keys(reached)) {
    for (const threshold of reached[population]) sensitivity[population][threshold].turnsReaching++
    for (const threshold of exceeded[population]) sensitivity[population][threshold].turnsExceeding++
  }
  if (currentReached) current.turnsReaching++
  sample.add(session, order, inWindow, turn.warnings.has('directBudget'))
  return true
}

function key(value) {
  return typeof value === 'string' && value.length && value.length <= 256 ? value : null
}

async function scanSession(id, file, explicitlySelected, window, report, sample) {
  let active = explicitlySelected
  let known = explicitlySelected
  let settingSeen = false
  let hasSetting = false
  let hookSeen = false
  let turn = startTurn()
  let order = 0
  let turnOrder = 0
  let lastAt = -Infinity
  let inRange = false
  const seenRecords = new Set()
  const seenCalls = new Set()
  const seenNotices = new Set()
  const textMessages = new Set()
  const beforeTruncated = report.quality.truncatedFiles
  const finish = (incomplete = false) => {
    inRange = finishTurn(turn, report, sample, id, turnOrder++, incomplete) || inRange
  }
  for await (const record of records(file, report.quality)) {
    if (isAgent(record)) {
      report.quality.excludedAgentRecords++
      continue
    }
    const rowSession = record.sessionId ?? record.session_id
    if (typeof rowSession === 'string' && rowSession !== id) {
      report.quality.foreignSessionRecords++
      continue
    }
    const evidence = evidenceOf(record)
    if (evidence || (!hasSetting && !active && hasBootstrap(record))) {
      if (record.type === 'agent-setting') hasSetting = true
      const previous = active
      if (evidence === 'other') active = false
      else {
        active = true
        known = true
        if (evidence === 'agentSetting') settingSeen = true
        else hookSeen = true
      }
      if (previous !== active) {
        finish(true)
        turn = startTurn()
      }
    }
    if (!active || !['user', 'assistant', 'system', 'progress', 'attachment', 'hook_response'].includes(record.type)) continue
    const time = timestamp(record.timestamp)
    if (!Number.isFinite(time)) {
      if (['user', 'assistant'].includes(record.type)) report.quality.missingTimestamps++
      continue
    }
    const uuid = key(record.uuid)
    if (uuid && seenRecords.has(uuid)) {
      report.quality.duplicateRecords++
      continue
    }
    if (uuid) seenRecords.add(uuid)
    if (++order > MAX_EVENTS || turn.calls.length >= MAX_TURN_CALLS) {
      report.quality.truncatedFiles++
      break
    }
    if (time < lastAt) report.quality.outOfOrderRecords++
    lastAt = time
    const within = time >= window.from && time < window.to
    const content = record.message?.content
    const blocks = Array.isArray(content) ? content : typeof content === 'string' ? [content] : []
    const parts = textParts(content)
    if (ownerPrompt(record, [...blocks, ...parts])) {
      finish()
      turn = startTurn(time)
      if (within) report.turns.ownerPrompts++
    }
    const queued = queuedPrompt(record)
    if (within && queued) report.turns.queuedPrompts++
    const notices = warningKinds(record, blocks)
    const toolCalls = record.type === 'assistant' ? blocks.filter((block) => block?.type === 'tool_use') : []
    const results = record.type === 'user' ? blocks.filter((block) => block?.type === 'tool_result') : []
    const hasText = record.type === 'assistant' && parts.some((part) => part.trim())
    const turnEvent = turn.time === time || queued || notices.length || toolCalls.length || results.length || hasText
    if (turnEvent) {
      turn.any ||= within
      turn.before ||= time < window.from
      turn.after ||= time >= window.to
    }
    if (within) {
      for (const kind of notices) {
        const hook = record.attachment ?? record
        const toolId = key(hook.toolUseId ?? hook.toolUseID ?? hook.tool_use_id)
        const resultId = results.length === 1 ? key(results[0].tool_use_id) : null
        const noticeId = toolId ?? resultId
        const identity = noticeId && kind + '/' + noticeId
        if (!identity || !seenNotices.has(identity)) {
          report.warnings[kind].events++
          if (identity) seenNotices.add(identity)
        }
        if (!turn.warnings.has(kind)) turn.warnings.set(kind, order)
      }
    }
    for (const block of toolCalls) {
      const toolId = key(block.id)
      if (toolId && seenCalls.has(toolId)) {
        report.quality.duplicateCalls++
        continue
      }
      if (toolId) seenCalls.add(toolId)
      if (time >= window.to) continue
      const call = { order, index: turn.calls.length, inWindow: within, result: 'unknown', activity: classifyCall(block, record.cwd), model: modelClass(record.message?.model) }
      turn.calls.push(call)
      if (toolId) turn.byId.set(toolId, call)
    }
    for (const block of results) {
      const call = turn.byId.get(key(block.tool_use_id))
      if (call) call.result = block.is_error === true ? 'failed' : 'succeeded'
    }
    if (hasText) {
      const message = key(record.message?.id) ?? uuid ?? order
      if (within && !textMessages.has(message)) turn.text.add(order)
      textMessages.add(message)
    }
  }
  finish(beforeTruncated !== report.quality.truncatedFiles)
  if (known) report.coverage.leadFiles++
  if (explicitlySelected) report.coverage.explicitFiles++
  if (settingSeen) report.coverage.agentSettingFiles++
  if (hookSeen) report.coverage.hookEvidenceFiles++
  if (inRange) report.coverage.sessionsInWindow++
}

async function analyzeHistory(options = {}) {
  const { dir, samplePerStratum = 0, labels } = options
  const from = timestamp(options.from)
  const to = timestamp(options.to)
  if (typeof dir !== 'string' || !dir || !Number.isFinite(from) || !Number.isFinite(to) || from >= to) {
    throw new HistoryError('Provide a transcript directory and an increasing ISO interval with --from and --to.')
  }
  if (!Number.isInteger(samplePerStratum) || samplePerStratum < 0 || samplePerStratum > 50 || labels && !samplePerStratum) {
    throw new HistoryError('Sample size must be between 0 and 50 per stratum. Label comparison requires a sample size above zero.')
  }
  const selected = await selectSessions({ sessions: [], usageDirs: [], markerDirs: [], ...options })
  const report = reportFor(from, to, selected ? 'explicit' : 'structured-transcript-evidence')
  const files = await findTranscripts(dir, selected, report.coverage)
  if (selected) {
    report.coverage.selectedIds = selected.size
    report.coverage.unmatchedSelectedIds = selected.size - files.size
  }
  const sample = sampleTurns(samplePerStratum)
  const document = typeof labels === 'string' ? await readDocument(labels) : labels
  for (const [id, file] of files) {
    report.coverage.filesScanned++
    await scanSession(id, file, selected !== null, { from, to }, report, sample)
  }
  if (document) report.calibration = compareLabels(sample.finish(), document)
  else if (samplePerStratum) report.sample = sample.finish()
  return report
}

const HELP = `Usage: node scripts/lead-eval/history.js --dir DIRECTORY --from ISO --to ISO
  [--session ID] [--manifest JSON] [--usage-dir DIRECTORY] [--marker-dir DIRECTORY]
  [--sample-per-stratum N [--labels JSON]]

Dates use UTC for YYYY-MM-DD. The end is exclusive. The directory contains
Claude Code .jsonl transcripts or up to two levels of project directories.
Repeat --session, --usage-dir, or --marker-dir to add to the explicit selection.
A manifest is an array of session IDs or {"sessions":[...]}. Usage directories
contain per-session parts; marker directories contain matching session JSON.
Without selectors, count only main-thread records after a structured Lead mark.
Counts describe observed calls and heuristic categories. Direct calls combine
reads, edits, scripts, tests and recognized other commands. Documentation and
coordination have their own counts. Warnings count both observed records and
distinct turns. A threshold crosses on the triggering call;
excess excludes the trigger. The 3 edit / 10 read result is an approximation.
Use --sample-per-stratum for sanitized inspection by turn length and category.
To compare labels, repeat the same sample options and supply an array of
{"sample":1,"category":"read","delegability":"lead"} rows. Optional category
and delegability values are read/edit/script/test/document/orchestration/other/
uncertain and delegable/lead/uncertain. Comparison returns aggregate counts.
`

async function main(args, { stdout = process.stdout, stderr = process.stderr } = {}) {
  try {
    const { values } = parseArgs({ args, options: {
      help: { type: 'boolean' },
      dir: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      session: { type: 'string', multiple: true, default: [] },
      manifest: { type: 'string' },
      'usage-dir': { type: 'string', multiple: true, default: [] },
      'marker-dir': { type: 'string', multiple: true, default: [] },
      'sample-per-stratum': { type: 'string', default: '0' },
      labels: { type: 'string' },
    } })
    if (values.help) {
      stdout.write(HELP)
      return 0
    }
    const report = await analyzeHistory({
      dir: values.dir, from: values.from, to: values.to, sessions: values.session, manifest: values.manifest,
      usageDirs: values['usage-dir'], markerDirs: values['marker-dir'],
      samplePerStratum: Number(values['sample-per-stratum']), labels: values.labels,
    })
    stdout.write(JSON.stringify(report, null, 2) + '\n')
    return 0
  } catch (error) {
    const message = error instanceof HistoryError ? error.message
      : error.code === 'ENOENT' ? 'An input path does not exist.'
        : error instanceof SyntaxError ? 'A metadata file contains invalid JSON.'
          : error.code?.startsWith('ERR_PARSE_ARGS') ? 'Invalid options. Use --help for usage.'
            : 'Could not read the historical evaluation inputs.'
    stderr.write(message + '\n')
    return 2
  }
}

if (require.main === module) main(process.argv.slice(2)).then((status) => { process.exitCode = status })

module.exports = { analyzeHistory, main }
