'use strict'

// Closed sessions only. Match the mix of context sizes, tariffs, models and effort before computing a
// difference. A new version never borrows a baseline from a different stratum. Every denominator is visible.
// Family: observe.

const fs = require('node:fs')
const path = require('node:path')
const { directory, baselineFile } = require('./observe-costs.js')

const DAY = 86400000
const TOTALS = [
  'requests', 'agentRequests', 'leadUsd', 'agentsUsd', 'externalCalls', 'externalUsd', 'totalUsd',
  'input', 'output', 'cacheRead', 'cacheWrite', 'readUsd', 'writeUsd', 'compactions',
  'tasks', 'launches', 'retries', 'escalations', 'refusals', 'verdicts', 'approved', 'fixes',
  'infeasible', 'checks', 'failedChecks', 'toolFailures', 'interruptions', 'stopFailures',
]
const DELIVERY = ['testsPassed', 'testsFailed', 'unmerged']
const TOOLS = ['turns', 'reads', 'edits', 'shell', 'questions', 'agentTools', 'workflows']
const sum = (rows, key) => rows.reduce((acc, row) => acc + row[key], 0)
const totals = (rows, keys) => Object.fromEntries(keys.map(k => [k, sum(rows, k)]))
const ratio = (value, n) => n > 0 ? value / n : null
const pct = (value, n) => ratio(100 * value, n)
const round = n => Math.round(n * 1e6) / 1e6
const valid = n => Number.isFinite(n) && n >= 0
const groups = (rows, key) => Object.entries(Object.groupBy(rows, key))
const stratum = r => [r.model, r.effort, r.band, r.tariff].join('/')
const counts = (rows, key) => Object.fromEntries(groups(rows, key).map(([k, xs]) => [k, xs.length]))

function median(rows, key) {
  if (!rows.length) return null
  const sorted = rows.map(r => r[key]).sort((a, b) => a - b)
  const n = sorted.length
  return (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2
}

function summary(rows) {
  const n = rows.length
  if (!n) return { sessions: 0 }
  const t = totals(rows, TOTALS)
  const tools = rows.filter(r => r.activity).map(r => r.activity)
  const deliveries = rows.filter(r => !r.historical)
  const d = totals(deliveries, DELIVERY)
  return {
    sessions: n, longSessions: countLong(rows), models: counts(rows, r => r.model), versions: counts(rows, r => r.version),
    ...t, leadMeanUsd: t.leadUsd / n, totalMeanUsd: t.totalUsd / n,
    leadMedianUsd: median(rows, 'leadUsd'), totalMedianUsd: median(rows, 'totalUsd'),
    requestsMean: t.requests / n, peakMedian: median(rows, 'peak'), readTokensPerRequest: ratio(t.cacheRead, t.requests),
    leadUsdPer100Requests: pct(t.leadUsd, t.requests), totalUsdPer100Requests: pct(t.totalUsd, t.requests),
    readSharePct: pct(t.readUsd, t.leadUsd), launchesPer100Requests: pct(t.launches, t.requests),
    retriesPct: pct(t.retries, t.launches), fixesPct: pct(t.fixes, t.verdicts),
    failedChecksPct: pct(t.failedChecks, t.checks), toolFailuresPer100Requests: pct(t.toolFailures, t.requests),
    activity: tools.length ? { sessions: tools.length, ...totals(tools, TOOLS) } : null,
    delivery: deliveries.length ? { sessions: deliveries.length, ...d, failedPct: pct(d.testsFailed, d.testsPassed + d.testsFailed) } : null,
  }
}

function countLong(rows) {
  return rows.filter(r => r.band === 'long').length
}

function compare(rows, reference) {
  const prior = Object.groupBy(reference, stratum)
  const matched = []
  const controls = []
  const strata = []
  const expected = { leadUsd: 0, totalUsd: 0, requests: 0, cacheRead: 0, cacheWrite: 0 }
  for (const [key, group] of groups(rows, stratum)) {
    const base = prior[key]
    if (!base) continue
    matched.push(...group)
    controls.push(...base)
    for (const field of Object.keys(expected)) expected[field] += group.length * sum(base, field) / base.length
    strata.push({ key, before: base.length, after: group.length })
  }
  if (!matched.length) return null
  const differencePct = {}
  for (const [key, value] of Object.entries(expected)) {
    differencePct[key] = value > 0 ? round(100 * (sum(matched, key) / value - 1)) : null
  }
  return {
    before: controls.length, after: matched.length, unmatched: rows.length - matched.length,
    strata, expected, differencePct,
    // Rates in the matched samples, with raw counts for interpreting small denominators.
    baseline: summary(controls), observed: summary(matched),
  }
}

function usable(r) {
  return r?.schema === 1 && typeof r.key === 'string' && /^[a-f0-9]{64}$/.test(r.key) &&
    typeof r.version === 'string' && /^\d+\.\d+\.\d+$/.test(r.version) && r.complete === true && r.mixed === false &&
    valid(r.closed) && valid(r.peak) && r.requests > 0 && ['short', 'medium', 'long'].includes(r.band) &&
    [r.model, r.effort, r.tariff].every(v => typeof v === 'string' && /^[a-z0-9+.-]{1,160}$/.test(v)) &&
    [...TOTALS, ...DELIVERY].every(k => valid(r[k])) && (r.activity === null || TOOLS.every(k => valid(r.activity?.[k])))
}

function trends(dataDir, { now = Date.now(), days, long = false, model, version } = {}) {
  const dir = directory(dataDir)
  const file = baselineFile(dataDir)
  const base = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { schema: 1, at: null, skipped: 0, rows: [] }
  if (base.schema !== 1 || !Array.isArray(base.rows) || (base.at !== null && !valid(base.at))) throw Error('Invalid local baseline')
  const within = r => (!long || r.band === 'long') && (!model || r.model === model)
  const reference = base.rows.filter(r => usable(r) && r.historical && within(r))
  const keys = new Set(base.rows.map(r => r?.key))
  const since = Math.max(base.at ?? 0, days ? now - days * DAY : 0)
  const excluded = { invalid: 0, resumed: 0, mixed: 0, incomplete: 0 }
  const current = []
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
    if (!f.isFile() || !/^[a-f0-9]{64}\.json$/.test(f.name)) continue
    let row
    try {
      row = JSON.parse(fs.readFileSync(path.join(dir, f.name), 'utf8'))
    } catch {
      excluded.invalid++
      continue
    }
    if (row?.key !== f.name.slice(0, -5) || row.historical !== false || !valid(row.closed)) { excluded.invalid++; continue }
    if (row.closed < since || row.closed > now || (version && row.version !== version) || !within(row)) continue
    if (keys.has(row.key)) { excluded.resumed++; continue }
    if (row.mixed) { excluded.mixed++; continue }
    if (!row.complete) { excluded.incomplete++; continue }
    if (!usable(row)) { excluded.invalid++; continue }
    current.push(row)
  }
  const releases = groups(current, r => r.version).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
  return {
    schema: 1, currency: 'USD', since, until: now, baselineAt: base.at, baselineSkipped: base.skipped,
    baselineUnusable: base.rows.filter(r => !usable(r) || !r.historical).length, excluded,
    baseline: summary(reference),
    releases: releases.map(([v, rows]) => ({ version: v, observed: summary(rows), comparison: compare(rows, reference) })),
  }
}

function textOf(report) {
  const money = n => 'US$' + n.toFixed(3)
  const diff = n => n === null ? 'sin referencia' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'
  const rate = n => n === null ? 'sin datos' : n.toFixed(1) + '%'
  const sessions = n => n === 1 ? '1 sesión' : n + ' sesiones'
  const lines = ['Aether · Sesiones cerradas · Precios de lista en USD']
  function show(s) {
    if (!s.sessions) return
    lines.push('  Promedio por sesión · Lead ' + money(s.leadMeanUsd) + ' · Total ' + money(s.totalMeanUsd) +
      ' · Agentes ' + money(s.agentsUsd / s.sessions) + ' · Externos ' + money(s.externalUsd / s.sessions))
    lines.push('  Solicitudes del Lead ' + s.requests + ' · Tokens releídos por solicitud ' + Math.round(s.readTokensPerRequest) +
      ' · Compactaciones automáticas solicitadas ' + s.compactions)
    lines.push('  Caché media del Lead por sesión · Lectura ' + money(s.readUsd / s.sessions) + ' · Escritura ' +
      money(s.writeUsd / s.sessions) + ' · Costo total por 100 solicitudes del Lead ' + money(s.totalUsdPer100Requests))
    lines.push('  Delegaciones ' + s.launches + ' · Reintentos ' + s.retries + ' · Correcciones ' + s.fixes + '/' + s.verdicts +
      ' dictámenes · Fallos de herramientas ' + s.toolFailures + ' · Interrupciones ' + s.interruptions)
    lines.push('  Reintentos por lanzamiento ' + rate(s.retriesPct) + ' · Correcciones por dictamen ' + rate(s.fixesPct) +
      ' · Controles fallidos ' + rate(s.failedChecksPct) + ' · Escaladas ' + s.escalations)
    if (s.activity) lines.push('  Herramientas propuestas en ' + sessions(s.activity.sessions) + ' · Lecturas ' +
      s.activity.reads + ' · Ediciones ' + s.activity.edits + ' · Bash ' + s.activity.shell + ' · Preguntas ' + s.activity.questions)
    if (s.delivery) lines.push('  Cambios integrados con pruebas correctas ' + s.delivery.testsPassed +
      ' · Con pruebas fallidas ' + s.delivery.testsFailed + ' · Aprobados sin integrar ' + s.delivery.unmerged)
  }
  lines.push('Referencia · ' + sessions(report.baseline.sessions) + ' · Omitidas en la captura ' + (report.baselineSkipped + report.baselineUnusable))
  show(report.baseline)
  for (const entry of report.releases) {
    lines.push('Aether ' + entry.version + ' · ' + sessions(entry.observed.sessions))
    show(entry.observed)
    const c = entry.comparison
    if (!c) { lines.push('  Sin sesiones comparables.'); continue }
    const d = c.differencePct
    lines.push('  Cambio frente a la referencia · Lead ' + diff(d.leadUsd) + ' · Total ' + diff(d.totalUsd) +
      ' · Solicitudes ' + diff(d.requests) + ' · Relecturas ' + diff(d.cacheRead))
    lines.push('  Comparables ' + c.after + ' actuales y ' + c.before + ' anteriores · Sin pareja ' + c.unmatched)
    if (c.strata.some(s => s.before < 5 || s.after < 5)) lines.push('  Muestra pequeña en al menos un grupo. Interpreta la diferencia con cautela.')
  }
  if (!report.releases.length) lines.push('Sin sesiones nuevas comparables en el periodo.')
  lines.push('Excluidas en el periodo ' + Object.values(report.excluded).reduce((a, b) => a + b, 0) +
    ' · Un descenso indica menor consumo observado. La dificultad del trabajo puede variar.')
  return lines.join('\n')
}

function trendsCommand(args, dir) {
  const usage = 'usage: aether-report --trends [--days <n>] [--model <family>] [--long] [--version <x.y.z>] [--json]'
  const options = {}
  const seen = new Set()
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (seen.has(flag)) throw Error(usage)
    seen.add(flag)
    if (flag === '--trends' || flag === '--json') continue
    if (flag === '--long') options.long = true
    else if (flag === '--model' && /^[a-z0-9][a-z0-9.-]*$/.test(args[i + 1] ?? '')) options.model = args[++i]
    else if (flag === '--version' && /^\d+\.\d+\.\d+$/.test(args[i + 1] ?? '')) options.version = args[++i]
    else if (flag === '--days' && /^[1-9]\d{0,4}$/.test(args[i + 1] ?? '')) options.days = Number(args[++i])
    else throw Error(usage)
  }
  const report = trends(dir, options)
  return seen.has('--json') ? report : textOf(report)
}

module.exports = { trends, trendsCommand }
