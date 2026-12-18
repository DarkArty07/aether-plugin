'use strict'

// Derived subset: the rows of one repetition of a live run report, renumbered to repetition 1, for a
// small pilot that compares with one repetition of a series. With `cases` (a list of case ids, such as
// the key4 set), only the rows of those cases are kept, and the report's cases list is set to them.
// The source is read once and never written; the result goes to a new file. Every other field is
// copied; the summary is recomputed as regrade.js does, with the same summary function.
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { summary } = require('./grade.js')

function subset(from, out, repeat, now = new Date(), cases = null) {
  const source = path.resolve(from)
  const target = path.resolve(out)
  if (source === target) throw Error('The subset must not be the source report.')
  if (fs.existsSync(target)) throw Error('Refusing to overwrite an existing file.')
  const raw = fs.readFileSync(source)
  const report = JSON.parse(raw.toString('utf8'))
  if (!report || report.mode !== 'run' || report.schema !== 1 || !Array.isArray(report.rows)) {
    throw Error('Subset needs a live run report.')
  }
  if (!Number.isInteger(report.repeats) || !Number.isInteger(repeat) || repeat < 1 || repeat > report.repeats) {
    throw Error('Repeat must be 1 to ' + report.repeats + '.')
  }
  let kept = report.rows.filter((row) => row.repeat === repeat)
  if (cases !== null) {
    if (!Array.isArray(cases) || cases.length === 0 || new Set(cases).size !== cases.length) {
      throw Error('The case list must name each case once.')
    }
    const missing = cases.filter((id) => !kept.some((row) => row.id === id))
    if (missing.length) throw Error('Repetition ' + repeat + ' has no row of case ' + missing.join(', ') + '.')
    kept = kept.filter((row) => cases.includes(row.id))
  }
  const rows = kept.map((row) => ({ ...row, repeat: 1 }))
  const provenance = { from: source, sha256: crypto.createHash('sha256').update(raw).digest('hex'), repeat, at: now.toISOString() }
  const derived = {
    ...report,
    repeats: 1,
    count: rows.length,
    rows,
    summary: summary(rows),
    subset: cases === null ? provenance : { ...provenance, cases: [...cases] },
  }
  if (cases !== null) derived.cases = [...cases]
  const content = Buffer.from(JSON.stringify(derived, null, 2) + '\n')
  fs.writeFileSync(target, content, { flag: 'wx', mode: 0o600 })
  return derived
}

module.exports = { subset }
