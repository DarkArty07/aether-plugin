'use strict'

// External Claude Code harness adapter, for a host that is not Claude (spec 074, plan §3): a lane only when the host's
// port lists it among its external harnesses. Taken from aether-agy 67bc838, lib/harness/claude.js.
// Runs headless `claude -p ... --output-format json` and parses structured output + usage.
// Family: harness.

const fs = require('node:fs')
const { isObject: isPlainObject } = require('../common.js')
const { commandInstalled } = require('../lane-process.js')
const { accountIn } = require('../account-refusal.js')
const { defaultExec, extractJsonObject, parseObject, quotaLine, readVersion, stringsIn, unknownQuota, usageOf } = require('./structured.js')

function readSchemaArg(schemaFile) {
  if (!schemaFile) return null
  try {
    const raw = fs.readFileSync(schemaFile, 'utf8')
    return JSON.stringify(JSON.parse(raw))
  } catch {
    return String(schemaFile)
  }
}

function usageFromClaude(data) {
  const u = isPlainObject(data?.usage) ? data.usage : {}
  const input = Number.isFinite(u.input_tokens) ? u.input_tokens : 0
  const output = Number.isFinite(u.output_tokens) ? u.output_tokens : 0
  const cacheRead = Number.isFinite(u.cache_read_input_tokens) ? u.cache_read_input_tokens : 0
  return usageOf({
    input,
    output,
    thinking: 0,
    cacheRead,
    total: input + output,
  })
}

function createClaude({ command = 'claude', groups = {}, exec = defaultExec, env = process.env } = {}) {
  return {
    name: 'claude',
    quotaCost: 'none',
    schemaInPrompt: false,

    installed() {
      return commandInstalled(command, env)
    },

    quota() {
      return unknownQuota(groups)
    },

    modelArg: ({ model }) => model,

    argv({ model, level, schemaFile, prompt, conversation = null, editsCode = false }) {
      const args = [
        command,
        '-p',
        prompt,
        '--model',
        model,
        '--output-format',
        'json',
        '--permission-mode',
        'bypassPermissions',
      ]
      if (level) args.push('--effort', level)
      const schemaText = readSchemaArg(schemaFile)
      if (schemaText) args.push('--json-schema', schemaText)
      if (conversation) args.push('--resume', conversation)
      if (!editsCode) args.push('--tools', 'Read,Grep,Glob')
      return args
    },

    parse({ stdout, stderr, exitCode }, { conversation = null, required = [] } = {}) {
      const data = parseObject(stdout) || extractJsonObject(stdout)
      const usage = usageFromClaude(data)
      const conv = typeof data?.session_id === 'string' && data.session_id !== '' ? data.session_id : null
      const responseText = typeof data?.result === 'string' ? data.result : ''
      const structured = isPlainObject(data?.structured_output)
        ? data.structured_output
        : responseText.trim() !== ''
          ? extractJsonObject(responseText)
          : null

      const allText = [stderr || '', responseText, ...stringsIn(data)].join('\n')
      const quotaHit = quotaLine(allText)
      const accountHit = accountIn(allText)

      let reason = null
      if (exitCode !== 0) {
        reason = quotaHit ? `quota: ${quotaHit.slice(0, 200)}` : `exit ${exitCode}`
      } else if (!data) {
        reason = 'unreadable output'
      } else if (data.is_error === true) {
        if (quotaHit) reason = `quota: ${quotaHit.slice(0, 200)}`
        else if (accountHit) reason = `account: ${accountHit.slice(0, 200)}`
        else reason = responseText ? responseText.slice(0, 300) : 'claude error'
      } else if (!isPlainObject(structured) || required.some((key) => !Object.hasOwn(structured, key))) {
        reason = 'no structured output'
      } else if (conversation && conv !== conversation) {
        reason = `conversation ${conv} instead of ${conversation}`
      }

      return {
        clean: reason === null,
        reason,
        structured: reason === null ? structured : null,
        usage,
        conversation: conv,
        response: responseText,
        error: data?.is_error ? responseText : '',
      }
    },

    usageDelta(_previous, current) {
      return current
    },

    version() {
      return readVersion(exec, command)
    },
  }
}

module.exports = { createClaude }
