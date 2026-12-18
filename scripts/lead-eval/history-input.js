'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { open, readdir, stat } = require('node:fs/promises')

const ID = /^[A-Za-z0-9-]{1,128}$/
const MAX_LINE_BYTES = 16 * 1024 * 1024
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024
const MAX_DOCUMENT_BYTES = 1024 * 1024
const NEWLINE = 10

// Public errors are fixed descriptions so the CLI can report them without exposing input paths.
class HistoryError extends Error {}

async function list(dir) {
  return (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : Number(a.name > b.name))
}

async function readDocument(file) {
  const handle = await open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > MAX_DOCUMENT_BYTES) throw new HistoryError('Metadata must be a regular JSON file of at most 1 MiB.')
    const buffer = Buffer.alloc(info.size + 1)
    const { bytesRead } = await handle.read(buffer)
    if (bytesRead !== info.size) throw new HistoryError('Metadata changed during the read.')
    return JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'))
  } finally {
    await handle.close()
  }
}

function selectorIds(options) {
  const { sessions, manifest, usageDirs, markerDirs } = options
  return Boolean(manifest || sessions.length || usageDirs.length || markerDirs.length)
}

async function selectSessions(options) {
  if (!selectorIds(options)) return null
  const { sessions, manifest, usageDirs, markerDirs } = options
  const ids = new Set()
  function add(list) {
    if (!Array.isArray(list) || list.some((id) => !ID.test(typeof id === 'string' ? id : ''))) {
      throw new HistoryError('Session selectors must contain valid Claude Code session IDs.')
    }
    for (const id of list) ids.add(id)
  }
  add(sessions)
  if (manifest) {
    const document = await readDocument(manifest)
    add(Array.isArray(document) ? document : document?.sessions)
  }
  for (const dir of markerDirs) {
    for (const entry of await list(dir)) {
      const id = path.basename(entry.name, '.json')
      if (!entry.isFile() || !entry.name.endsWith('.json') || !ID.test(id)) continue
      const marker = await readDocument(path.join(dir, entry.name)).catch((error) => {
        if (!(error instanceof SyntaxError) && !(error instanceof HistoryError) && error.code !== 'ENOENT') throw error
        return null
      })
      if (marker?.session === id && Number.isFinite(marker.startedAt)) ids.add(id)
    }
  }
  for (const dir of usageDirs) {
    for (const entry of await list(dir)) {
      if (!entry.isDirectory() || !ID.test(entry.name)) continue
      const folder = path.join(dir, entry.name)
      for (const part of await list(folder)) {
        if (!part.isFile() || !/^\d+\.json$/.test(part.name)) continue
        const usage = await readDocument(path.join(folder, part.name)).catch((error) => {
          if (!(error instanceof SyntaxError) && !(error instanceof HistoryError) && error.code !== 'ENOENT') throw error
          return null
        })
        if (usage?.session === entry.name && Array.isArray(usage.entries)) {
          ids.add(entry.name)
          break
        }
      }
    }
  }
  return ids
}

// A session normally has one <id>.jsonl. When a copied transcript is present, use the largest copy.
// Equal-size files retain the first sorted path. Subagent transcripts and symlinks never enter the set.
async function findTranscripts(root, selected, coverage) {
  const files = new Map()
  async function visit(dir, depth) {
    for (const entry of await list(dir)) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory() && entry.name !== 'subagents' && !entry.name.startsWith('.')) {
        if (depth < 2) await visit(file, depth + 1)
        else coverage.skippedDirectories++
      }
      if (!entry.isFile() || !entry.name.endsWith('.jsonl') || entry.name.startsWith('agent-')) continue
      const id = path.basename(entry.name, '.jsonl')
      if (!ID.test(id)) continue
      coverage.candidateFiles++
      if (selected && !selected.has(id)) continue
      const earlier = files.get(id)
      if (!earlier) files.set(id, file)
      else {
        coverage.duplicateFiles++
        const [first, next] = await Promise.all([stat(earlier), stat(file)])
        if (next.size > first.size) files.set(id, file)
      }
    }
  }
  await visit(root, 0)
  return files
}

async function* records(file, quality) {
  // Read one extra byte to detect a file that reaches the limit with more data remaining.
  const stream = fs.createReadStream(file, { end: MAX_FILE_BYTES, flags: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW })
  let parts = []
  let bytes = 0
  let fileBytes = 0
  let oversized = false

  function append(part) {
    if (oversized || !part.length) return
    bytes += part.length
    if (bytes > MAX_LINE_BYTES) {
      oversized = true
      quality.oversizedLines++
      parts = []
    } else {
      parts.push(part)
    }
  }

  function finishLine() {
    let parsed
    if (parts.length) {
      const line = (parts.length === 1 ? parts[0] : Buffer.concat(parts, bytes)).toString('utf8').trim()
      if (line) {
        try {
          parsed = JSON.parse(line)
        } catch {
          quality.invalidLines++
        }
      }
    }
    parts = []
    bytes = 0
    oversized = false
    return parsed
  }

  for await (const chunk of stream) {
    const limit = Math.min(chunk.length, MAX_FILE_BYTES - fileBytes)
    const usable = chunk.subarray(0, limit)
    let start = 0
    for (let end = usable.indexOf(NEWLINE); end !== -1; end = usable.indexOf(NEWLINE, start)) {
      append(usable.subarray(start, end))
      const record = finishLine()
      if (record && typeof record === 'object' && !Array.isArray(record)) yield record
      start = end + 1
    }
    append(usable.subarray(start))
    fileBytes += limit
    if (limit < chunk.length) {
      quality.truncatedFiles++
      return
    }
  }
  const record = finishLine()
  if (record && typeof record === 'object' && !Array.isArray(record)) yield record
}

module.exports = { HistoryError, findTranscripts, readDocument, records, selectSessions }
