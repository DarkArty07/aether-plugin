'use strict'

// Harness of the host contracts (spec 074 task 2, R23): the only thing a contract replaces is the model's CLI. A fake
// CLI lives in a folder of its own that is the whole PATH of the process under test, with links to the few system
// tools it needs, so no real CLI can be reached by name.

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const HELP = path.join(__dirname, 'help')
const FAKE = path.join(__dirname, 'fakes', 'fake-cli.js')
const TOOLS = ['git', 'sh', 'bash', 'env']

// The captured help of a CLI and the version in its name: tests/hosts/help/<cli>-<version>.txt, one per CLI.
function helpFile(name) {
  const re = new RegExp(`^${name}-(\\d+(?:\\.\\d+)*)\\.txt$`)
  const found = fs.readdirSync(HELP).filter((f) => re.test(f))
  if (found.length !== 1) throw new Error(`expected one captured help of ${name} in ${HELP}, found ${found.length}`)
  return { file: path.join(HELP, found[0]), version: re.exec(found[0])[1] }
}

const which = (tool) => execFileSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim()

function sandbox() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aether-fake-')))
  process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }))
  const binDir = path.join(root, 'bin')
  fs.mkdirSync(binDir)
  fs.mkdirSync(path.join(root, 'home'))
  fs.symlinkSync(process.execPath, path.join(binDir, 'node'))
  for (const tool of TOOLS) fs.symlinkSync(which(tool), path.join(binDir, tool))
  return binDir
}

// Installs a fake `name` that answers from `script` (see fakes/fake-cli.js). Pass the binDir of an earlier fake to
// put both CLIs on one PATH. `env(extra)` is the whole environment for the process under test.
function fakeCli(name, script, { binDir = sandbox() } = {}) {
  const help = helpFile(name)
  const executable = path.join(binDir, name)
  fs.writeFileSync(path.join(binDir, `${name}.json`), JSON.stringify({ help: help.file, version: help.version, script }))
  fs.writeFileSync(executable, `#!${process.execPath}\nrequire(${JSON.stringify(FAKE)}).main(${JSON.stringify(binDir)}, ${JSON.stringify(name)})\n`, { mode: 0o755 })
  const log = path.join(binDir, `${name}.calls.jsonl`)
  return {
    binDir,
    executable,
    version: help.version,
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
    env: (extra = {}) => ({ PATH: binDir, HOME: path.join(path.dirname(binDir), 'home'), ...extra }),
  }
}

module.exports = { fakeCli, helpFile }
