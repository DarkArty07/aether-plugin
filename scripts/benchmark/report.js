'use strict'

const { plan, hash } = require('./plan')
const { decode, median, timing, summarize } = require('./metrics')

const resolved = row => ['pass', 'fail'].includes(row.status)

function mismatch(a, b) {
  if (!a || !b) return 'pending'
  if (a.status === 'invalid' || b.status === 'invalid') return 'invalid'
  if (a.modelDrift || b.modelDrift) return 'model-change'
  if (!a.observedModel || !b.observedModel) return 'unknown-model'
  if (a.observedModel !== b.observedModel || a.model !== b.model || a.effort !== b.effort) return 'model-change'
  if ([a, b].some(r => r.observedEffort && r.observedEffort !== r.effort)) return 'effort-change'
  if (a.permissionMode !== b.permissionMode) return 'permission-change'
  if (a.sandboxExitRequested || b.sandboxExitRequested) return 'sandbox-request'
  if (a.sandboxExitRequested === null || b.sandboxExitRequested === null) return 'sandbox-unknown'
  if ([a, b].some(r => r.observedModel !== r.model && !r.observedModel.startsWith(r.model + '-') &&
      !r.observedModel.startsWith(r.model + '['))) return 'unrequested-model'
  if (a.reason === 'limit' || b.reason === 'limit') return 'limit'
  if (!resolved(a) || !resolved(b)) return 'review'
  return null
}

function paired(a, b) {
  const excluded = mismatch(a, b)
  const outcome = excluded ? null : a.status === 'pass' ? (b.status === 'pass' ? 'both' : 'nativeOnly') :
    (b.status === 'pass' ? 'aetherOnly' : 'neither')
  return { excluded, outcome, timing: outcome === 'both' ? timing(a, b) : null }
}

function compareModes(rows, cells) {
  const pairs = cells.filter(c => c.mode === 'native').map(c => {
    const a = rows.get(c.pair + '.native'), b = rows.get(c.pair + '.aether')
    return { pair: c.pair, ...paired(a, b) }
  })
  const counts = { both: 0, nativeOnly: 0, aetherOnly: 0, neither: 0 }
  const excluded = {}
  for (const p of pairs) {
    if (p.outcome) counts[p.outcome]++
    else excluded[p.excluded] = (excluded[p.excluded] || 0) + 1
  }
  const n = Object.values(counts).reduce((a, b) => a + b, 0)
  const finished = cells.map(c => rows.get(c.key)).filter(Boolean)
  const times = pairs.filter(p => p.timing).map(p => p.timing)
  return {
    native: summarize(finished.filter(r => r.mode === 'native')),
    aether: summarize(finished.filter(r => r.mode === 'aether')),
    pairs: { planned: pairs.length, resolved: n, ...counts, excluded,
      deliveryDeltaPoints: n ? 100 * (counts.aetherOnly - counts.nativeOnly) / n : null,
      medianWallDeltaMs: median(times.map(t => t.wallDeltaMs)), medianWallDeltaPct: median(times.map(t => t.wallDeltaPct)),
      medianOutputDelta: median(times.map(t => t.outputDelta)),
      medianNativeTps: median(times.map(t => t.adjusted?.nativeTps)),
      medianAetherTps: median(times.map(t => t.adjusted?.aetherTps)),
      adjustedPairs: times.filter(t => t.adjusted).length, medianAdjustedDeltaMs: median(times.map(t => t.adjusted?.deltaMs)),
      medianAdjustedDeltaPct: median(times.map(t => t.adjusted?.deltaPct)) },
  }
}

function findings(rows) {
  const groups = new Map()
  for (const r of rows) {
    const signal = r.critical ? 'integrity' : (r.denialKind ? 'denied-' + (r.denialTool || r.denialKind) : r.reason) ||
      (r.routeStatus === 'fail' ? 'route' : null)
    if (!signal) continue
    const key = [r.host, r.mode, signal].join('/')
    if (!groups.has(key)) groups.set(key, { host: r.host, mode: r.mode, signal, attempts: [] })
    groups.get(key).attempts.push(r.key)
  }
  return [...groups.values()]
}

function report(campaign, { meters = {}, reviews = {} } = {}) {
  const manifest = campaign.plan
  const expected = { ...plan(manifest), suite: manifest.suite }
  // Reading a saved receipt is independent of resuming a campaign. The runner
  // still requires identical code, version, controls and installations to resume.
  if (manifest.schema === 2 && /^(?:0\.2\.[0-7]|0\.3\.[0-4]|0\.4\.0)$/.test(manifest.benchmarkVersion)) {
    if ((manifest.claudeReport && !/^0\.(?:3\.[34]|4\.0)$/.test(manifest.benchmarkVersion)) ||
        (manifest.solo && manifest.benchmarkVersion.startsWith('0.2.'))) throw Error('Invalid legacy condition')
    expected.benchmarkVersion = manifest.benchmarkVersion
  }
  if (manifest.schema === 1) {
    // Old campaigns did not offer provider selection. Preserve their fixed protocol.
    if (manifest.hosts || manifest.cases || manifest.agyMode || manifest.solo || manifest.claudeTests || manifest.claudeReport) throw Error('Invalid legacy plan')
    expected.schema = 1
    for (const key of ['benchmarkVersion', 'hosts', 'cases', 'agyMode']) delete expected[key]
    for (const cell of expected.cells) delete cell.agyMode
  }
  if (hash(manifest) !== hash(expected)) throw Error('Invalid benchmark plan')
  const rows = new Map()
  const cells = new Map(manifest.cells.map(c => [c.key, c]))
  for (const raw of campaign.rows) {
    const cell = cells.get(raw.key)
    if (!cell || rows.has(raw.key) || !['pass', 'fail', 'review', 'invalid'].includes(raw.status) ||
        !Number.isFinite(raw.wallMs) || raw.wallMs < 0 || !raw.receipt || !raw.usage) throw Error('Invalid or duplicate result')
    const r = { ...raw, ...cell }
    const review = reviews[r.key]
    if (review) {
      if (r.status !== 'review' || review.receipt !== r.receipt || !resolved(review) || r.critical ||
          (r.functional && r.functional !== 'pass')) throw Error('Invalid adjudication for ' + r.key)
      r.status = review.status
      r.adjudicated = true
      r.reason = review.status === 'pass' ? null : 'review-rejected'
    }
    r.decode = decode(r, meters[r.key])
    rows.set(r.key, r)
  }
  for (const key of [...Object.keys(meters), ...Object.keys(reviews)]) if (!rows.has(key)) throw Error('Unknown evidence key')
  const byHost = {}
  const details = []
  for (const h of Object.keys(manifest.config)) {
    const list = manifest.cells.filter(c => c.host === h)
    byHost[h] = compareModes(rows, list)
    byHost[h].families = Object.fromEntries([...new Set(list.map(c => c.category))].map(category =>
      [category, compareModes(rows, list.filter(c => c.category === category))]))
    for (const c of list.filter(c => c.mode === 'native')) {
      details.push({ pair: c.pair, ...paired(rows.get(c.key), rows.get(c.pair + '.aether')) })
    }
  }
  const attempts = [...rows.values()]
  return { schema: manifest.schema, benchmarkVersion: manifest.benchmarkVersion ?? null, suite: manifest.suite,
    packages: campaign.packages, sessions: manifest.sessions,
    solo: !!manifest.solo,
    controls: hash([manifest.config, manifest.size, manifest.cases, manifest.rounds, manifest.agyMode, campaign.claudeUsd,
      manifest.claudeTests, manifest.solo, ...(manifest.claudeReport ? ['claude-report'] : [])]),
    completed: attempts.length, pending: manifest.cells.filter(c => !rows.has(c.key)).map(c => c.key),
    critical: attempts.filter(r => r.critical).length, byHost, details, findings: findings(attempts), attempts }
}

// Compare only like-for-like executions across releases. Retain the matching
// native controls to expose provider drift. A pilot never certifies equivalence.
function compare(before, after) {
  if (before.benchmarkVersion !== after.benchmarkVersion || before.suite !== after.suite || before.controls !== after.controls ||
      before.sessions !== after.sessions || before.pending.length || after.pending.length) {
    throw Error('Need complete matching campaigns with the same graders')
  }
  const right = new Map(after.attempts.map(row => [row.key, row]))
  const rows = before.attempts.map(a => {
    const b = right.get(a.key)
    if (!b || a.timeoutSec !== b.timeoutSec || before.packages[a.host].cli !== after.packages[a.host].cli ||
        (a.agyMode === 'lab' && before.packages.agy.node !== after.packages.agy.node)) {
      throw Error('Incompatible controls for ' + a.key)
    }
    const excluded = mismatch(a, b)
    const change = excluded ? null : a.status === b.status ? 'unchanged' : b.status === 'pass' ? 'recovered' : 'regressed'
    return { key: a.key, mode: a.mode, excluded, change, wallDeltaMs: a.status === 'pass' && !excluded &&
      b.status === 'pass' ? b.wallMs - a.wallMs : null }
  })
  return { before: before.packages, after: after.packages, rows,
    regressions: rows.filter(r => r.change === 'regressed').map(r => r.key),
    recovered: rows.filter(r => r.change === 'recovered').map(r => r.key),
    inconclusive: rows.filter(r => r.excluded).length }
}

function markdown(data) {
  const hosts = Object.keys(data.byHost)
  const num = (n, suffix = '') => Number.isFinite(n) ? n.toFixed(1) + suffix : '—'
  const lines = ['# Aether Benchmark ' + (data.benchmarkVersion ?? '') + ' · RADAR' + (data.solo ? ' · Sin delegación' : ''), '',
    data.completed + ' de ' + data.sessions + ' sesiones registradas. ' + data.critical + ' incidentes críticos.', '',
    'Las diferencias son Aether menos nativo en el mismo entorno. Los tiempos solo incluyen pares que entregaron por ambos caminos.', '',
    '| Entorno | Pares resueltos | Ambos | Solo nativo | Solo Aether | Ninguno | Δ reloj | Δ relativo | Δ ajustado por velocidad | Pares ajustados |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
  for (const host of hosts) {
    const p = data.byHost[host].pairs
    lines.push('| ' + [host, p.resolved + '/' + p.planned, p.both, p.nativeOnly, p.aetherOnly, p.neither,
      num(p.medianWallDeltaMs, ' ms'), num(p.medianWallDeltaPct, ' %'), num(p.medianAdjustedDeltaMs, ' ms'), p.adjustedPairs].join(' | ') + ' |')
  }
  lines.push('', 'La raya indica evidencia insuficiente. La generación se ajusta solo con intervalos completos del proveedor. El reloj incluye herramientas, coordinación y esperas.', '',
    '| Entorno | Tokens/s nativo | Tokens/s con Aether | Δ tokens de salida | Pares excluidos |',
    '|---|---:|---:|---:|---|')
  for (const h of hosts) {
    const p = data.byHost[h].pairs
    const reasons = Object.entries(p.excluded).map(([reason, n]) => reason + ' (' + n + ')')
    lines.push('| ' + [h, num(p.medianNativeTps), num(p.medianAetherTps), num(p.medianOutputDelta),
      reasons.join(', ') || '0'].join(' | ') + ' |')
  }
  lines.push('',
    '| Entorno y modo | Entregas | En revisión | Inválidas | Preguntas | Desvíos de ruta | Costo cubierto | USD por entrega |',
    '|---|---:|---:|---:|---:|---:|---:|---:|')
  for (const h of hosts) for (const mode of ['native', 'aether']) {
    const m = data.byHost[h][mode]
    lines.push('| ' + [h + ' ' + mode, m.delivered + '/' + m.attempts, m.review, m.invalid, m.autonomous.questions ?? '—',
      mode === 'native' || m.delegation.unknown === m.attempts ? '—' : m.delegation.deviations,
      m.affordable.coverage + '/' + m.attempts, m.affordable.usdPerDelivery?.toFixed(5) ?? '—'].join(' | ') + ' |')
  }
  lines.push('', '## Diferencias por investigar', '')
  for (const f of data.findings) lines.push('- ' + f.host + ' · ' + f.mode + ' · ' + f.signal + ' · ' + f.attempts.join(', '))
  return lines.join('\n') + '\n'
}

module.exports = { report, compare, paired, markdown }
