'use strict'

const { createHash } = require('node:crypto')
const { HistoryError } = require('./history-input.js')
const { CATEGORIES } = require('./history-classify.js')

const DELEGABILITY = ['delegable', 'lead', 'uncertain']

function sampleTurns(limit) {
  const strata = new Map()
  return {
    add(session, turn, calls, warned) {
      if (!limit) return
      const band = warned ? 'warned' : calls.length <= 5 ? 'short' : calls.length < 15 ? 'medium' : 'long'
      for (const call of calls) {
        const stratum = band + '/' + call.activity.category
        let bucket = strata.get(stratum)
        if (!bucket) {
          bucket = { population: 0, rows: [] }
          strata.set(stratum, bucket)
        }
        bucket.population++
        // Deterministic uniform order per stratum. No identifier or digest is returned.
        const ticket = createHash('sha256').update(JSON.stringify([session, turn, call.order, call.index])).digest().readUInt32BE()
        if (bucket.rows.length === limit && bucket.rows.at(-1).ticket <= ticket) continue
        bucket.rows.push({ ticket, features: call.activity, result: call.result })
        bucket.rows.sort((a, b) => a.ticket - b.ticket)
        if (bucket.rows.length > limit) bucket.rows.pop()
      }
    },
    finish() {
      const rows = []
      const populations = {}
      for (const stratum of [...strata.keys()].sort()) {
        const bucket = strata.get(stratum)
        populations[stratum] = bucket.population
        for (const entry of bucket.rows) rows.push({
          sample: rows.length + 1,
          stratum,
          ...entry.features,
          result: entry.result,
        })
      }
      return { populations, rows }
    },
  }
}

function compareLabels(sample, document) {
  const labels = Array.isArray(document) ? document : document?.rows
  if (!Array.isArray(labels)) throw new HistoryError('Labels must be a JSON array or an object with a rows array.')
  const matched = new Set()
  const byStratum = {}
  const confusion = {}
  const result = {
    sampled: sample.rows.length,
    labeled: 0,
    categorized: 0,
    categoryAgreement: 0,
    delegability: Object.fromEntries(DELEGABILITY.map((label) => [label, 0])),
    confusion,
    byStratum,
  }
  for (const row of sample.rows) {
    byStratum[row.stratum] ??= {
      population: sample.populations[row.stratum], sampled: 0, categorized: 0, categoryAgreement: 0, assessed: 0, delegable: 0,
    }
    byStratum[row.stratum].sampled++
  }
  for (const label of labels) {
    const ordinal = label?.sample
    const target = Number.isSafeInteger(ordinal) && sample.rows[ordinal - 1]
    if (!target || matched.has(ordinal) ||
        (label.category === undefined && label.delegability === undefined) ||
        (label.category !== undefined && !CATEGORIES.includes(label.category)) ||
        (label.delegability !== undefined && !DELEGABILITY.includes(label.delegability))) {
      throw new HistoryError('Labels require distinct sample ordinals and supported category or delegability values.')
    }
    matched.add(ordinal)
    result.labeled++
    const counts = byStratum[target.stratum]
    if (label.category !== undefined) {
      result.categorized++
      counts.categorized++
      confusion[target.category] ??= {}
      confusion[target.category][label.category] = (confusion[target.category][label.category] ?? 0) + 1
      if (label.category === target.category) {
        result.categoryAgreement++
        counts.categoryAgreement++
      }
    }
    if (label.delegability !== undefined) {
      result.delegability[label.delegability]++
      counts.assessed++
      if (label.delegability === 'delegable') counts.delegable++
    }
  }
  return result
}

module.exports = { sampleTurns, compareLabels }
