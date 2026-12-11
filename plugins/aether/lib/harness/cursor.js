'use strict'

// The Cursor harness adapter: builds the headless command line and judges a run from the JSON object output.
// lib/harness/index.js calls it to build the adapter.
// Family: harness.

const { commandInstalled } = require('../lane-process.js')
const { defaultExec, extractJsonObject, parseRun, readVersion, stringsIn, unknownQuota, usageOf } = require('./structured.js')

// Cursor prints one JSON object: its answer is the result field, and its usage is the usage object. Every other
// field is outside the answer, where a quota line may sit; without an object, all of the output is outside it. The
// names are Spec Kit 1.1.3's, not yet checked against the installed cursor-agent: correct them here if the real
// output differs.
function readCursor(stdout) {
  const data = extractJsonObject(stdout)
  if (data === null) return { answer: '', usage: usageOf({}), outside: stdout }
  const usage = data.usage ?? {}
  return {
    answer: typeof data.result === 'string' ? data.result : '',
    usage: usageOf({ input: usage.input_tokens, output: usage.output_tokens, total: usage.total_tokens }),
    outside: Object.entries(data)
      .filter(([key]) => key !== 'result')
      .flatMap(([, value]) => stringsIn(value))
      .join('\n'),
  }
}

function createCursor({ command = 'cursor-agent', groups = {}, exec = defaultExec, env = process.env } = {}) {
  return {
    name: 'cursor',

    // cursor's output reports no stop reason, so a cut-off answer is not told apart from a whole one.
    reportsStopReason: false,

    // The CLI takes no JSON schema on its command line, so the lane runner states the schema in the prompt.
    schemaInPrompt: true,

    installed() {
      return commandInstalled(command, env)
    },

    quota() {
      return unknownQuota(groups)
    },

    // The model is the bare lane model id.
    modelArg: ({ model }) => model,

    // One headless turn, trusted and with its MCP servers approved, since no one answers its prompts. The
    // schema file and the timeout are not passed: the schema is in the prompt, and the lane runner ends the
    // run at its own timeout. The level is not passed: the table's levels are not used for cursor until a real
    // call shows how the CLI takes an effort.
    argv({ model, prompt }) {
      return [command, '-p', '--trust', '--approve-mcps', '--force', prompt, '--model', model, '--output-format', 'json']
    },

    parse(raw, { required = [] } = {}) {
      return parseRun(raw, readCursor, required)
    },

    // Each call reports its own usage, not a running total, so the current usage is the turn's.
    usageDelta(previous, current) {
      return current
    },

    version() {
      return readVersion(exec, command)
    },
  }
}

module.exports = { createCursor }
