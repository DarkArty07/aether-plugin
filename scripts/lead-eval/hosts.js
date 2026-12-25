'use strict'

// The hosts the eval knows, one driver each ({ liveArgs, parseTrace }), and what counts as evidence.

const drivers = {
  claude: require('./driver-claude.js'),
  agy: require('./driver-agy.js'),
  codex: require('./driver-codex.js'),
}
const HOSTS = Object.keys(drivers)

// 'live': a model session of that host ran and was graded. 'offline': checked without a model. 'unverified':
// neither. A run is live only when a row is valid and its plugin was seen active.
function evidenceOfRun(rows) {
  return rows.some((row) => row.status !== 'invalid' && row.activation !== 'unconfirmed') ? 'live' : 'unverified'
}

module.exports = { drivers, HOSTS, evidenceOfRun }
