#!/usr/bin/env node
'use strict'

// npm run assemble (spec 074, R21): the artifacts of the other hosts in dist/, and the Codex package with its
// SHA-256. The package is reproducible: entries in a fixed order, no time, owner or machine in any header, so the
// same tree gives the same bytes. Written here because the repository has no dependencies.
//
//   node scripts/pack.js [--out <dir>]     (default: dist/)

const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { assemble, walk, sha256, ROOT } = require('./assemble.js')

const PACKAGE = 'codex.tar.gz'
const BLOCK = 512

// Every folder of hosts/ with a manifest is a host to build.
const hostIds = () => fs.readdirSync(path.join(ROOT, 'hosts')).filter((name) => fs.existsSync(path.join(ROOT, 'hosts', name, 'host.json'))).sort()

// A ustar header. A path over 100 bytes is split at a slash into the prefix field.
function header(name, size, mode) {
  let prefix = ''
  let rest = name
  while (Buffer.byteLength(rest) > 100) {
    const at = rest.indexOf('/')
    if (at === -1) throw Error(`path too long for the package: ${name}`)
    prefix = prefix ? `${prefix}/${rest.slice(0, at)}` : rest.slice(0, at)
    rest = rest.slice(at + 1)
  }
  if (Buffer.byteLength(prefix) > 155) throw Error(`path too long for the package: ${name}`)
  const block = Buffer.alloc(BLOCK)
  const octal = (value, at, length) => block.write(value.toString(8).padStart(length - 1, '0') + '\0', at, length, 'ascii')
  block.write(rest, 0, 100)
  octal(mode, 100, 8)
  octal(0, 108, 8)
  octal(0, 116, 8)
  octal(size, 124, 12)
  octal(0, 136, 12)
  block.fill(' ', 148, 156)
  block.write('0', 156, 1)
  block.write('ustar\u000000', 257, 8, 'ascii')
  block.write(prefix, 345, 155)
  const sum = block.reduce((total, byte) => total + byte, 0)
  block.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
  return block
}

// The folder as a .tar.gz whose entries sit under `name/`.
function tarball(dir, name) {
  const parts = []
  for (const file of walk(dir)) {
    const content = fs.readFileSync(path.join(dir, file))
    const mode = fs.statSync(path.join(dir, file)).mode & 0o111 ? 0o755 : 0o644
    parts.push(header(`${name}/${file}`, content.length, mode), content, Buffer.alloc((BLOCK - (content.length % BLOCK)) % BLOCK))
  }
  parts.push(Buffer.alloc(BLOCK * 2))
  return zlib.gzipSync(Buffer.concat(parts), { level: 9 })
}

function pack(out) {
  const built = hostIds().map((host) => ({ host, ...assemble(host, path.join(out, host)) }))
  const archive = tarball(path.join(out, 'codex'), 'aether-codex')
  fs.writeFileSync(path.join(out, PACKAGE), archive)
  fs.writeFileSync(path.join(out, `${PACKAGE}.sha256`), `${sha256(archive)}  ${PACKAGE}\n`)
  return { built, sha: sha256(archive) }
}

function main(argv) {
  if (argv.length && !(argv.length === 2 && argv[0] === '--out')) {
    console.error('usage: node scripts/pack.js [--out <dir>]')
    return 2
  }
  try {
    const out = path.resolve(argv[1] || path.join(ROOT, 'dist'))
    const { built, sha } = pack(out)
    for (const { host, lock, files } of built) console.log(`assembled ${host} ${lock.version}: ${files.length} files in ${path.join(out, host)}`)
    console.log(`package ${path.join(out, PACKAGE)} sha256 ${sha}`)
    return 0
  } catch (error) {
    console.error(`pack: ${error.message}`)
    return 1
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2))

module.exports = { pack, tarball }
