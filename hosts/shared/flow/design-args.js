'use strict'

// The MCP server may have no SessionStart shell exports. Give both design-args
// entry points the host's effective settings in the form the workflow accepts.
const { enabledHarnesses } = require('../lib/lanes.js')

function designArgs(built, { superdelegation, harnesses }) {
  // Preserve aether-plan's errors array and expose the reason to the MCP server's isError check.
  if (built.ok === false) {
    if (built.error || !built.errors?.length) return built
    return { ...built, error: built.errors.join(' ') }
  }
  return {
    ...built,
    superdelegation: superdelegation ? 'on' : 'off',
    harnesses: superdelegation ? enabledHarnesses({ AETHER_LANE_HARNESSES: harnesses }).join(',') : '',
  }
}

module.exports = { designArgs }
