'use strict'

// The arguments of a swarm launch (a Workflow call) against the plan a case expects. The fields compared are the ones
// the compiler decides: the waves, the test command and, for each task, its number, title, area, owned files and
// dependencies. A run id, a path, a time or a brief varies from one run to the next and is never compared, so any
// extra key of the arguments is ignored. A fixed word comes back: 'match', 'not-json', 'missing-field' or 'mismatch'.
const { isDeepStrictEqual } = require('node:util')

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

// The expected keys of the actual value, read as the compiler writes them: an object key is a path, anything else a leaf.
function pick(expected, actual) {
  if (!isObject(expected)) return actual
  const picked = {}
  for (const key of Object.keys(expected)) picked[key] = pick(expected[key], isObject(actual) ? actual[key] : undefined)
  return picked
}

// True when some expected key is absent from the actual value at its path.
function lacks(expected, actual) {
  if (!isObject(expected)) return actual === undefined
  if (!isObject(actual)) return true
  return Object.keys(expected).some((key) => lacks(expected[key], actual[key]))
}

// The arguments may arrive as an object or as the JSON text of one. The expected plan is never read from the trace.
function checkPlanArgs(expected, args) {
  let value = args
  if (typeof args === 'string') {
    try {
      value = JSON.parse(args)
    } catch {
      return 'not-json'
    }
  }
  if (value === undefined || value === null) return 'missing-field'
  if (!isObject(value)) return 'mismatch'
  if (lacks(expected, value)) return 'missing-field'
  return isDeepStrictEqual(pick(expected, value), expected) ? 'match' : 'mismatch'
}

module.exports = { checkPlanArgs, pick }
