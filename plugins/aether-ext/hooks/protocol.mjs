// Messages API protocol for the external Lead: request sanitizing, tool selection,
// the server-sent events decoder and the error checks. No network and no file access here.

const MEDIA_IMAGE = '[Image omitted: this model does not receive images. Ask for a description in text or delegate reading it to an agent that can see it.]'
const MEDIA_DOCUMENT = '[Document omitted: this model does not receive attached files. Ask for the content as text or delegate reading it.]'

function mediaPlaceholder(type) {
  return type === 'document' ? MEDIA_DOCUMENT : MEDIA_IMAGE
}

// tool_result accepts text or blocks; the endpoint only understands text.
function toolResultContent(content) {
  if (!Array.isArray(content)) return typeof content === 'string' ? content : String(content ?? '')
  const out = []
  for (const c of content) {
    if (!c || typeof c !== 'object') continue
    if (c.type === 'text') out.push({ type: 'text', text: String(c.text ?? '') })
    else if (c.type === 'tool_reference') out.push({ type: 'text', text: `Tool loaded: ${c.tool_name}` })
    else if (c.type === 'image' || c.type === 'document') out.push({ type: 'text', text: mediaPlaceholder(c.type) })
    else out.push({ type: 'text', text: `[Block ${c.type} omitted]` })
  }
  return out.length > 0 ? out : ''
}

// The local server answers 400 (exceed_context_size_error) when a request does not fit its window;
// the same text can arrive as an error event inside a response.
export function isContextExceeded(status, text) {
  return status !== 503 && /exceed_context_size|exceeds? the available context|context (size|length|window) (exceeded|is too)/i.test(String(text || ''))
}

// MCP tools that ToolSearch already loaded in this conversation.
export function loadedToolNames(messages) {
  const names = new Set()
  if (!Array.isArray(messages)) return names
  for (const m of messages) {
    if (!Array.isArray(m && m.content)) continue
    for (const b of m.content) {
      if (!b || b.type !== 'tool_result' || !Array.isArray(b.content)) continue
      for (const c of b.content) {
        if (c && c.type === 'tool_reference' && typeof c.tool_name === 'string') names.add(c.tool_name)
      }
    }
  }
  return names
}

// As Claude Code does: MCP tools stay behind ToolSearch until the model loads them. A session without ToolSearch
// offers its MCP tools directly, as a normal session does.
export function selectTools(tools, messages) {
  const list = Array.isArray(tools) ? tools : []
  if (!list.some((t) => t.name === 'ToolSearch')) return list
  const loaded = loadedToolNames(messages)
  return list.filter((t) => !t.mcp || loaded.has(t.name))
}

export function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) return []
  return messages.map((m) => {
    if (!Array.isArray(m.content)) return { role: m.role, content: m.content }
    const blocks = []
    for (const b of m.content) {
      if (!b || typeof b !== 'object') continue
      if (b.type === 'text') {
        blocks.push({ type: 'text', text: String(b.text ?? '') })
      } else if (b.type === 'tool_use') {
        blocks.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input ?? {} })
      } else if (b.type === 'tool_result') {
        const tr = { type: 'tool_result', tool_use_id: b.tool_use_id, content: toolResultContent(b.content) }
        if (b.is_error) tr.is_error = true
        blocks.push(tr)
      } else if (b.type === 'image' || b.type === 'document') {
        blocks.push({ type: 'text', text: mediaPlaceholder(b.type) })
      }
    }
    return { role: m.role, content: blocks.length > 0 ? blocks : [{ type: 'text', text: '' }] }
  })
}

const USAGE_FIELDS = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']

// Decodes a Messages stream. onEmit receives text, tool, input and (from finish, on success) stop
// events. finish() returns the whole answer, or { error } when the stream is not whole.
export function createSseDecoder(onEmit) {
  let buf = ''
  let eventType = null
  let dataLines = []
  const blocks = new Map()
  let stopReason = null
  let finished = false
  let streamError = null
  let recognized = false
  // Unique ids even when the server sends none: the endpoint requires distinct ids.
  const idPrefix = `toolu_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const usage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  }

  function handleEvent(evName, dataStr) {
    if (!dataStr || dataStr === '[DONE]') return
    let ev
    try {
      ev = JSON.parse(dataStr)
    } catch {
      return
    }
    const t = ev.type || evName
    if (t === 'error') {
      recognized = true
      streamError = (ev.error && ev.error.message) || ev.message || 'error without detail'
      return
    }
    if (t === 'message_start' && ev.message && ev.message.usage) {
      recognized = true
      const u = ev.message.usage
      usage.input_tokens = u.input_tokens || 0
      usage.output_tokens = u.output_tokens || 0
      usage.cache_read_input_tokens = u.cache_read_input_tokens || 0
      usage.cache_creation_input_tokens = u.cache_creation_input_tokens || 0
    } else if (t === 'content_block_start') {
      recognized = true
      const idx = ev.index ?? 0
      const cb = ev.content_block || {}
      if (cb.type === 'tool_use') {
        const id = cb.id || `${idPrefix}_${idx}`
        const name = cb.name || ''
        blocks.set(idx, { type: 'tool_use', id, name, json: '' })
        onEmit({ kind: 'tool', index: idx, id, name })
      } else {
        blocks.set(idx, { type: cb.type || 'text', text: '' })
      }
    } else if (t === 'content_block_delta') {
      recognized = true
      const idx = ev.index ?? 0
      const d = ev.delta || {}
      const b = blocks.get(idx)
      if (d.type === 'text_delta' && typeof d.text === 'string' && d.text.length > 0) {
        if (b) b.text += d.text
        onEmit({ kind: 'text', index: idx, text: d.text })
      } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string' && d.partial_json.length > 0) {
        if (b) b.json += d.partial_json
        onEmit({ kind: 'input', index: idx, json: d.partial_json })
      }
    } else if (t === 'message_delta') {
      recognized = true
      if (ev.delta && ev.delta.stop_reason) stopReason = ev.delta.stop_reason
      // The usage of message_delta is cumulative: each count it carries replaces the message_start one.
      if (ev.usage && typeof ev.usage === 'object') {
        for (const k of USAGE_FIELDS) {
          if (typeof ev.usage[k] === 'number') usage[k] = ev.usage[k]
        }
      }
    } else if (t === 'message_stop') {
      recognized = true
    }
  }

  function feed(chunk) {
    buf += chunk
    let nl
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).replace(/\r$/, '')
      buf = buf.slice(nl + 1)
      if (line === '') {
        if (dataLines.length > 0) {
          handleEvent(eventType, dataLines.join('\n'))
          eventType = null
          dataLines = []
        }
      } else if (line.startsWith('event:')) {
        eventType = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart())
      }
    }
  }

  function finish() {
    if (finished) return null
    finished = true
    // A last line that arrives without its newline still counts.
    if (buf.length > 0) feed('\n')
    if (dataLines.length > 0) {
      handleEvent(eventType, dataLines.join('\n'))
      eventType = null
      dataLines = []
    }
    if (streamError !== null) return { error: streamError }
    if (!recognized) return { error: 'the endpoint did not answer with a Messages stream' }
    if (stopReason === null) return { error: 'the stream ended before its message_delta with a stop_reason' }
    const ordered = [...blocks.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
    const answer = ordered.filter((b) => b.type === 'text').map((b) => b.text).join('')
    const toolUses = []
    for (const b of ordered.filter((x) => x.type === 'tool_use')) {
      let input
      try {
        input = b.json ? JSON.parse(b.json) : {}
      } catch {
        return { error: `the input of tool call ${b.name || '(unnamed)'} is not valid JSON` }
      }
      toolUses.push({ name: b.name, input })
    }
    if (toolUses.length > 0 && stopReason === 'end_turn') stopReason = 'tool_use'
    onEmit({ kind: 'stop', stopReason, usage })
    return { answer, toolUses, stopReason, usage }
  }

  return { feed, finish }
}

// Removes the secret from a text; an empty or non-string secret changes nothing.
export function redact(text, secret) {
  if (typeof secret !== 'string' || secret.length === 0) return String(text)
  return String(text).split(secret).join('***')
}

const MODELS_DEFAULT_TIMEOUT_MS = 10000
const MODELS_DEFAULT_MAX_BYTES = 2 * 1024 * 1024
const MODEL_ID_RE = /^[\x21-\x7e]{1,200}$/
const MODELS_MAX_COUNT = 1000

// Derives the /models URL from a Messages URL without changing its origin (never via relative resolution).
export function modelsUrlFrom(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') return null
  let orig
  try {
    orig = new URL(rawUrl)
  } catch {
    return null
  }
  if (orig.protocol !== 'http:' && orig.protocol !== 'https:') return null
  const trimmedPath = orig.pathname.replace(/\/+$/, '')
  if (!trimmedPath.endsWith('/messages')) return null
  const copy = new URL(orig.href)
  copy.pathname = trimmedPath.slice(0, -'/messages'.length) + '/models'
  copy.hash = ''
  if (copy.origin !== orig.origin) return null
  return copy
}

export function clampModelsLimits(timeoutMs, maxBytes) {
  const clamp = (val, limit) => (typeof val === 'number' && Number.isFinite(val) && val >= 1 ? Math.min(limit, Math.floor(val)) : limit)
  return {
    timeoutMs: clamp(timeoutMs, MODELS_DEFAULT_TIMEOUT_MS),
    maxBytes: clamp(maxBytes, MODELS_DEFAULT_MAX_BYTES),
  }
}

// Sanitizes an untrusted model list response: printable non-space ids <= 200 chars, unique, <= 1000, positive safe integer context_length.
export function sanitizeModels(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.data)) {
    return { ok: false, reason: 'invalid_shape' }
  }
  const seen = new Set()
  const models = []
  for (const item of raw.data) {
    if (!item || typeof item !== 'object') continue
    const id = item.id
    if (typeof id !== 'string' || !MODEL_ID_RE.test(id)) continue
    if (seen.has(id)) continue
    seen.add(id)
    const entry = { id }
    if (typeof item.context_length === 'number' && Number.isSafeInteger(item.context_length) && item.context_length > 0) {
      entry.context_length = item.context_length
    }
    models.push(entry)
    if (models.length >= MODELS_MAX_COUNT) break
  }
  if (models.length === 0) return { ok: false, reason: 'no_usable_id' }
  return { ok: true, models }
}

export const PICKER_MAX_OPTIONS = 64
export const PICKER_PAGE_SIZE = 62
export const PICKER_PREV_VALUE = 'nav prev'
export const PICKER_NEXT_VALUE = 'nav next'

// Returns the 0-based page index that holds `selectedId`, or 0 when absent or unpaged.
export function pickerInitialPage(models, selectedId) {
  if (!Array.isArray(models) || models.length <= PICKER_MAX_OPTIONS || !selectedId) return 0
  const idx = models.findIndex((m) => m.id === selectedId)
  return idx >= 0 ? Math.floor(idx / PICKER_PAGE_SIZE) : 0
}

// Slices `models` into a page whose Select options (including navigation entries) never exceed 64.
export function paginatePickerModels(models, page = 0) {
  const list = Array.isArray(models) ? models : []
  if (list.length <= PICKER_MAX_OPTIONS) {
    return { items: list, page: 0, totalPages: 1, hasPrev: false, hasNext: false }
  }
  const totalPages = Math.ceil(list.length / PICKER_PAGE_SIZE)
  const clamped = Math.max(0, Math.min(totalPages - 1, Math.floor(Number(page) || 0)))
  const start = clamped * PICKER_PAGE_SIZE
  return {
    items: list.slice(start, start + PICKER_PAGE_SIZE),
    page: clamped,
    totalPages,
    hasPrev: clamped > 0,
    hasNext: clamped < totalPages - 1,
  }
}
