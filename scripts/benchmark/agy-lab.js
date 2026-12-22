'use strict'

// A provider-wide allow rule for aether_delegate would enable new model calls.
// Limit this hook to the read operations of the installed Aether server in the
// exact disposable project. All other tool calls keep AGY's normal policy.
const fs = require('node:fs')
const path = require('node:path')

function decision(input, cwd) {
  if (!cwd || input?.hookEventName !== 'PreToolUse' || input.cwd !== cwd) return {}
  const { name, args } = input.toolCall || {}
  let tool, params = args
  if (name === 'call_mcp_tool') {
    if (args?.ServerName !== 'aether-agy_aether') return {}
    tool = args.ToolName
    try { params = typeof args.Arguments === 'string' ? JSON.parse(args.Arguments) : args.Arguments } catch { return {} }
  } else if (name === 'mcp_aether-agy_aether_aether_delegate') tool = 'aether_delegate'
  else if (name === 'mcp_aether-agy_aether_aether_config') tool = 'aether_config'
  else if (name === 'mcp_aether-agy_aether_aether_wt') tool = 'aether_wt'
  if (params?.cwd !== undefined && params.cwd !== cwd) return {}
  if ((tool === 'aether_delegate' && ['list', 'status'].includes(params?.action)) ||
      (tool === 'aether_wt' && params?.action === 'list') ||
      (tool === 'aether_config' && ['list', 'get', 'path'].includes(params?.action))) {
    return { decision: 'auto_approve' }
  }
  return {}
}

// Never merge with or replace an existing hooks file. The path is in the
// benchmark HOME, outside the fixture, and must not resolve through a symlink.
function install({ env, cwd }) {
  const dir = path.join(env.HOME, '.gemini/config')
  const file = path.join(dir, 'hooks.json')
  if (fs.realpathSync(path.dirname(dir)) !== path.dirname(dir)) throw Error('Expected isolated AGY profile')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (fs.realpathSync(dir) !== dir) throw Error('Expected isolated AGY configuration')
  const quote = s => "'" + s.replaceAll("'", "'\\''") + "'"
  const command = [process.execPath, __filename, cwd].map(quote).join(' ')
  const hook = { 'aether-benchmark': { PreToolUse: [{
    matcher: '^(mcp_aether-agy_aether_aether_(delegate|config|wt)|call_mcp_tool)$',
    hooks: [{ type: 'command', command, timeout: 5 }],
  }] } }
  const body = JSON.stringify(hook)
  fs.writeFileSync(file, body, { flag: 'wx', mode: 0o600 })
  return () => {
    if (fs.realpathSync(file) !== file || fs.readFileSync(file, 'utf8') !== body) throw Error('AGY lab hook changed')
    fs.unlinkSync(file)
  }
}

if (require.main === module) {
  let result = {}
  try { result = decision(JSON.parse(fs.readFileSync(0, 'utf8')), process.argv[2]) } catch {}
  process.stdout.write(JSON.stringify(result))
}

module.exports = { decision, install }
