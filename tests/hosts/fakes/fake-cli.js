'use strict'

// The program behind a fake model CLI (spec 074 task 2). It refuses every flag the captured help of the real version
// does not list, records each call, and answers from a script. It calls no model and no network.
//
// Script: one reply, or a list consumed in order (the last one repeats). A reply is one of
//   { stdout?, stderr?, exit? }   printed as they are
//   { json }                      the value as one line of JSON on stdout
//   { quota: true, message? }     the CLI's quota refusal on stderr, exit 1
//   { timeout: true }             no answer: the process stays until its caller ends it

const fs = require('node:fs')
const path = require('node:path')

// Synthetic refusals, in the words lib/quota-refusal.js reads for agy and each CLI's plain form for the others.
const QUOTA = {
  agy: 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h0m0s.',
  codex: "You've hit your usage limit.",
  claude: 'Claude usage limit reached.',
}

const SECTION = /^\$ (\S+)(.*)$/

// The sections of a capture file, by the command path before --help or --version: '' is the root, 'exec resume' one
// subcommand. Each holds the flags its help declares; a section that ran --version allows --version.
function parseHelp(text) {
  const sections = new Map()
  const section = (name) => {
    if (!sections.has(name)) sections.set(name, new Set(['--help']))
    return sections.get(name)
  }
  let current = null
  for (const line of text.split('\n')) {
    const header = SECTION.exec(line)
    if (header) {
      const words = header[2].trim().split(/\s+/).filter(Boolean)
      const flags = words.filter((w) => w.startsWith('-'))
      current = section(words.filter((w) => !w.startsWith('-')).join(' '))
      for (const flag of flags) current.add(flag)
      continue
    }
    // A declaration is indented by two to six spaces and ends where its description starts; a deeper line that
    // begins with a dash is the description of the flag above.
    if (!current || !/^ {2,6}-/.test(line)) continue
    const declared = line.trim().split(/\s{2,}/)[0]
    for (const flag of declared.match(/(?<![\w-])--?[A-Za-z][\w-]*/g) || []) current.add(flag)
  }
  return sections
}

// The flags of argv that the help of the command they belong to does not declare. A word extends the command path when
// the capture has a section for it, so flags before a subcommand are read against its parent.
function unknownFlags(sections, argv) {
  let command = ''
  const unknown = []
  for (const token of argv) {
    if (token === '--') break
    if (token.startsWith('-') && token !== '-') {
      const flag = token.split('=')[0]
      if (!(sections.get(command) || new Set()).has(flag)) unknown.push(flag)
      continue
    }
    const longer = command ? `${command} ${token}` : token
    if (sections.has(longer)) command = longer
  }
  return unknown
}

function readStdin() {
  if (process.stdin.isTTY) return ''
  try {
    return fs.readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

function main(dir, name) {
  const config = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'))
  const log = path.join(dir, `${name}.calls.jsonl`)
  const argv = process.argv.slice(2)
  const before = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
  const rejected = unknownFlags(parseHelp(fs.readFileSync(config.help, 'utf8')), argv)
  const call = { argv, cwd: process.cwd(), env: { ...process.env }, stdin: readStdin(), ...(rejected.length ? { rejected } : {}) }
  fs.appendFileSync(log, `${JSON.stringify(call)}\n`)

  if (rejected.length) {
    process.stderr.write(`fake ${name} ${config.version}: unknown flag: ${rejected.join(' ')}\n`)
    process.exitCode = 2
    return
  }
  const script = Array.isArray(config.script) ? config.script : [config.script || {}]
  const reply = script[Math.min(before.filter((c) => !c.rejected).length, script.length - 1)]
  if (reply.timeout) {
    setInterval(() => {}, 1 << 30)
    return
  }
  if (reply.quota) {
    process.stderr.write(`${reply.message || QUOTA[name] || 'usage limit reached'}\n`)
    process.exitCode = 1
    return
  }
  if (reply.json !== undefined) process.stdout.write(`${JSON.stringify(reply.json)}\n`)
  if (reply.stdout) process.stdout.write(reply.stdout)
  if (reply.stderr) process.stderr.write(reply.stderr)
  process.exitCode = reply.exit || 0
}

module.exports = { main, parseHelp, unknownFlags, QUOTA }
