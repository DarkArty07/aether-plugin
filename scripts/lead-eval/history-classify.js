'use strict'

const path = require('node:path').posix
const { commandSegments, dropWrappers, nameOf, redirectTargets } = require('../../plugins/aether/lib/bash-parse.js')

const CATEGORIES = ['read', 'edit', 'script', 'test', 'document', 'orchestration', 'other', 'uncertain']
const SCRIPT_SCOPES = ['temporary', 'repository', 'inline', 'external', 'unknown']
const READ = new Set(['Read', 'Grep', 'Glob'])
const EDIT = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const ORCHESTRATE = new Set(['Agent', 'Task', 'TaskCreate', 'TaskUpdate', 'TaskGet', 'TaskList', 'TaskOutput', 'TaskStop', 'TeamCreate', 'TeamDelete', 'SendMessage', 'Workflow', 'Skill', 'EnterPlanMode', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree', 'AskUserQuestion', 'TodoWrite', 'ScheduleWakeup', 'ToolSearch', 'SendUserFile', 'Monitor', 'ReadNotifications', 'ListAgents', 'SendFeedback', 'CronCreate', 'CronDelete', 'CronList', 'PushNotification', 'RemoteTrigger'])
// Research outside the repository: a read, but external, so it stays out of the source-read budget.
const WEB = new Set(['WebSearch', 'WebFetch'])
const SCRIPT_ENGINES = /^(?:bash|sh|zsh|node|deno|bun|python(?:[23](?:\.\d+)?)?|ruby|perl|php|tsx|ts-node)$/
const TEST_RUNNER = /^(?:pytest|jest|vitest|mocha|ava|tap|bats|playwright|rspec)$/
const SCRIPT_FILE = /\.(?:sh|bash|zsh|js|cjs|mjs|ts|cts|mts|py|rb|pl|php|lua|ps1)$/i
const SHELL_READ = new Set(['cat', 'head', 'tail', 'less', 'more', 'sed', 'awk', 'jq', 'cut', 'wc', 'ls', 'tree', 'stat', 'diff', 'file'])
const SHELL_SEARCH = new Set(['rg', 'grep', 'egrep', 'fgrep', 'find', 'fd', 'ag'])
const PACKAGE = new Set(['npm', 'npx', 'pnpm', 'yarn', 'bun'])
const OTHER = new Set(['curl', 'wget', 'make', 'cmake', 'cargo', 'go', 'docker', 'pip', 'pip3', 'echo', 'printf', 'date', 'pwd', 'which', 'command', 'sort', 'uniq', 'tr', 'sleep', 'true', 'false', 'mktemp', 'realpath'])
const CATEGORY_ORDER = ['orchestration', 'test', 'edit', 'script', 'read', 'document', 'other', 'uncertain']
const MAX_COMMAND_CHARS = 128 * 1024

function pathKind(file, cwd) {
  if (typeof file !== 'string' || file.trim() === '' || /[$`*?]/.test(file)) return 'unknown'
  const location = file.replaceAll('\\', '/')
  const root = typeof cwd === 'string' && cwd.startsWith('/') ? cwd : ''
  const absolute = path.resolve(root || '/', location)
  const inRepo = root && (absolute === root || absolute.startsWith(root === '/' ? root : root + '/'))
  const relative = inRepo ? path.relative(root, absolute) : location
  if (/(?:^|\/)scratchpads?(?:\/|$)/.test(absolute)) return 'temporary'
  if (absolute === '/dev/null' || /(?:^|\/)(?:\.aether|\.specify|\.claude)(?:\/|$)/.test(relative)) return 'state'
  if (/(?:^|\/)(?:docs|specs)(?:\/|$)|\.(?:md|mdx|rst|adoc)$/i.test(relative)) return 'document'
  if (/(?:^|\/)(?:tests?|__tests__)(?:\/|$)|[.-](?:test|spec)\.[^/]+$/i.test(relative)) return 'test'
  if (inRepo) return 'repository'
  if (/^\/(?:tmp|var\/tmp|private\/tmp|dev\/shm)(?:\/|$)|^\/var\/folders\/[^/]+\/[^/]+\/T(?:\/|$)/.test(absolute)) return 'temporary'
  return path.isAbsolute(location) || /^\.{2}(?:\/|$)|^~/.test(location) ? 'external' : 'repository'
}

function fingerprint(category, tool, command, target = 'unknown', action = 'unknown', scriptScope = null) {
  return { category, tool, command, target, action, scriptScope }
}

function fileActivity(tool, command, action, file, cwd) {
  const target = pathKind(file, cwd)
  if (target === 'document' || target === 'state') return fingerprint('document', tool, command, target, action)
  if (action === 'edit' && target === 'temporary' && SCRIPT_FILE.test(file)) {
    return fingerprint('script', tool, command, target, action, 'temporary')
  }
  return fingerprint(action, tool, command, target, action)
}

function argsOf(words) {
  const args = []
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (/^(?:\d*[<>]+&?|\d*>\|)$/.test(word)) {
      i++
      continue
    }
    if (/^\d*[<>]/.test(word) || word.startsWith('-')) continue
    args.push(word)
  }
  return args
}

function testCommand(name, args) {
  return TEST_RUNNER.test(name) ||
    (PACKAGE.has(name) && args.some((arg) => /^(?:test(?::[\w-]+)?|vitest|jest|mocha|playwright)$/.test(arg))) ||
    (name === 'node' && args.includes('--test')) ||
    (/^python[23]?$/.test(name) && args.includes('-m') && args.some((arg) => /^(?:pytest|unittest)$/.test(arg))) ||
    (['make', 'cargo', 'go', 'uv'].includes(name) && args.some((arg) => /^(?:test|check|pytest)$/.test(arg)))
}

function scriptActivity(name, invocation, args, cwd) {
  const executable = SCRIPT_ENGINES.test(name) ? args[0] : invocation[0]
  if (SCRIPT_ENGINES.test(name) && invocation.slice(1).some((word) => ['-c', '-e', '--eval', '-p', '-'].includes(word))) {
    return fingerprint('script', 'shell', 'interpreter', 'unknown', 'execute', 'inline')
  }
  const target = pathKind(executable, cwd)
  const scope = executable === undefined ? 'inline'
    : SCRIPT_SCOPES.includes(target) ? target : ['test', 'document', 'state'].includes(target) ? 'repository' : 'unknown'
  return fingerprint('script', 'shell', 'interpreter', target, 'execute', scope)
}


function segmentActivity(segment, words, cwd) {
  const name = nameOf(words[0])
  const args = words.slice(1)
  const argsWithPaths = argsOf(args)
  if (/^aether-(?:plan|wt|lane|exam|autonomy|delegate|report|observe|memory|lessons|voice|continuity|skill[\w-]*)$/.test(name) ||
      (SCRIPT_ENGINES.test(name) && argsWithPaths.some((arg) => /(?:^|\/)aether-(?:plan|wt|lane|exam|autonomy|delegate|report|observe|memory|lessons|voice|continuity|skill[\w-]*)$/.test(arg))) ||
      ['gh', 'claude', 'agy', 'codex', 'grok', 'cursor-agent', 'muse'].includes(name)) {
    return fingerprint('orchestration', 'shell', 'coordination', 'unknown', 'control')
  }
  if (testCommand(name, args)) return fingerprint('test', 'shell', 'test-runner', 'unknown', 'execute')
  const outputs = redirectTargets(segment).filter((target) => target !== '/dev/null')
  if (name === 'tee') outputs.push(...argsWithPaths)
  if (name === 'sed' && args.some((arg) => /^-i|^--in-place(?:=|$)/.test(arg))) outputs.push(...argsWithPaths.slice(1))
  if (['cp', 'mv', 'install', 'touch', 'mkdir', 'rm', 'rmdir', 'truncate', 'chmod'].includes(name)) {
    outputs.push(...(['cp', 'mv', 'install', 'truncate'].includes(name) ? argsWithPaths.slice(-1) : argsWithPaths))
  }
  const writes = outputs.map((file) => fileActivity('shell', 'write-command', 'edit', file, cwd))
  const specificWrites = writes.filter(({ target }) => !['temporary', 'unknown'].includes(target))
  if (specificWrites.length) return choose(specificWrites)
  const temporaryScript = writes.find((activity) => activity.scriptScope === 'temporary')
  if (temporaryScript) return temporaryScript
  if (name === 'git') {
    if (argsWithPaths.some((arg) => ['show', 'grep', 'diff', 'blame'].includes(arg))) {
      return fingerprint('read', 'shell', 'version-control', 'repository', 'read')
    }
    return fingerprint('orchestration', 'shell', 'version-control', 'unknown', 'control')
  }
  if (SHELL_SEARCH.has(name) || SHELL_READ.has(name)) {
    const files = argsWithPaths.filter((arg) => /^(?:[.~]?\/|\.\.)|\/|\.[A-Za-z\d]{1,10}$/.test(arg))
    if (files.length) return choose(files.map((file) => fileActivity('shell', SHELL_SEARCH.has(name) ? 'search' : 'read-command', 'read', file, cwd)))
    return fingerprint('read', 'shell', SHELL_SEARCH.has(name) ? 'search' : 'read-command', 'unknown', 'read')
  }
  if (SCRIPT_ENGINES.test(name) || SCRIPT_FILE.test(words[0]) || /(?:^|\/)scripts\//.test(words[0])) return scriptActivity(name, words, argsWithPaths, cwd)
  if (writes.length && ['tee', 'cp', 'mv', 'install', 'touch', 'mkdir', 'rm', 'rmdir', 'truncate', 'chmod'].includes(name)) return choose(writes)
  if (OTHER.has(name) || PACKAGE.has(name)) return fingerprint('other', 'shell', 'known-command', 'unknown', 'execute')
  return fingerprint('uncertain', 'shell', 'unrecognized', 'unknown', 'unknown')
}

function choose(activities) {
  return activities.reduce((best, next) => CATEGORY_ORDER.indexOf(next.category) < CATEGORY_ORDER.indexOf(best.category) ? next : best)
}

function shellActivity(input, cwd) {
  const command = input?.command
  if (typeof command !== 'string' || command.length > MAX_COMMAND_CHARS) return fingerprint('uncertain', 'shell', 'unrecognized')
  const activities = []
  for (const segment of commandSegments(command)) {
    const words = dropWrappers(segment)
    if (!words.length) continue
    if (nameOf(words[0]) === 'cd') {
      const file = argsOf(words.slice(1))[0]
      if (file && cwd?.startsWith('/')) cwd = path.resolve(cwd, file)
      continue
    }
    activities.push(segmentActivity(segment, words, cwd))
  }
  return activities.length ? choose(activities) : fingerprint('uncertain', 'shell', 'unrecognized')
}

// Every attempted call has one primary category. Compound shell calls contribute once.
function classifyCall({ name, input }, cwd) {
  if (READ.has(name)) {
    const file = name === 'Read' ? input?.file_path : input?.path ?? '.'
    return typeof file === 'string' && file !== ''
      ? fileActivity('native-read', name === 'Read' ? 'file' : 'search', 'read', file, cwd)
      : fingerprint('uncertain', 'native-read', 'file')
  }
  if (EDIT.has(name)) {
    const file = name === 'NotebookEdit' ? input?.notebook_path : input?.file_path
    return typeof file === 'string' && file !== ''
      ? fileActivity('native-edit', 'file', 'edit', file, cwd)
      : fingerprint('uncertain', 'native-edit', 'file')
  }
  if (name === 'Bash') return shellActivity(input, cwd)
  if (ORCHESTRATE.has(name)) return fingerprint('orchestration', 'native-coordination', 'coordination', 'unknown', 'control')
  if (WEB.has(name)) return fingerprint('read', 'native-web', name === 'WebSearch' ? 'search' : 'fetch', 'external', 'read')
  return fingerprint('uncertain', 'other-tool', 'unrecognized')
}

module.exports = { CATEGORIES, SCRIPT_SCOPES, classifyCall }
