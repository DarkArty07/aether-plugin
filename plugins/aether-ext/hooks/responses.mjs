// Pure Responses-endpoint pieces: the request body, the history converter and the SSE decoder.
// Loaded by the hook, so it imports nothing but ./protocol.mjs and uses no Node built-in, no network and no files.

export const RESPONSES_MODEL = 'gpt-6.3-astra'
const TARGET_OWNER = 'aether-router'

const IMAGE_FORMATS = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']
// The types a notice names for a URL. An image type here is not a promise that the model takes it: IMAGE_FORMATS is.
const IMAGE_MIME_BY_EXTENSION = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['bmp', 'image/bmp'],
  ['svg', 'image/svg+xml'],
  ['tif', 'image/tiff'],
  ['tiff', 'image/tiff'],
  ['avif', 'image/avif'],
  ['heic', 'image/heic'],
])
const DOCUMENT_MIME_BY_EXTENSION = new Map([
  ['pdf', 'application/pdf'],
  ['txt', 'text/plain'],
  ['md', 'text/markdown'],
  ['csv', 'text/csv'],
  ['json', 'application/json'],
  ['html', 'text/html'],
])
const TEXT_TYPE = /^(?:text\/|application\/json$)/

export function isCompatibleRow(models, id) {
  return Array.isArray(models) && models.some((row) => row && row.id === id && row.owned_by === TARGET_OWNER)
}

export function buildResponsesBody({ model, instructions, input, tools, effort }) {
  const body = {
    model,
    instructions,
    input,
    store: false,
    stream: true,
    reasoning: typeof effort === 'string' && effort.length > 0 ? { effort } : {},
    include: ['reasoning.encrypted_content'],
  }
  if (tools && tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: 'function',
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema,
      strict: false,
    }))
  }
  return body
}

// Converts the Messages-shaped history into Responses input items.
// Each message becomes an entry; the entries whose call or result has no partner are dropped at the end.
export function toResponsesInput(messages, { images, opaque = [] }) {
  const opaqueByIndex = new Map(opaque.map((entry) => [entry.index, entry.items]))
  const entries = []
  messages.forEach((message, index) => {
    if (message.role === 'assistant' && opaqueByIndex.has(index)) {
      entries.push({ items: opaqueByIndex.get(index), notices: [], kind: null })
    } else if (message.role === 'user') {
      entries.push(...userEntries(message.content, images, index))
    } else if (message.role === 'assistant') {
      entries.push(...assistantEntries(message.content))
    }
  })

  const callIds = new Set()
  const outputIds = new Set()
  for (const entry of entries) {
    for (const item of entry.items) {
      if (item.type === 'function_call') callIds.add(item.call_id)
      if (item.type === 'function_call_output') outputIds.add(item.call_id)
    }
  }
  const kept = entries.filter((entry) => {
    if (entry.kind === 'call') return outputIds.has(entry.callId)
    if (entry.kind === 'output') return callIds.has(entry.callId)
    return true
  })
  return {
    input: kept.flatMap((entry) => entry.items),
    notices: [...new Set(kept.flatMap((entry) => entry.notices))],
  }
}

function userEntries(content, images, messageIndex) {
  if (typeof content === 'string') return [messageEntry([{ type: 'input_text', text: content }], [])]
  const entries = []
  let group = null
  const flush = () => {
    if (group && group.parts.length > 0) entries.push(messageEntry(group.parts, group.notices))
    group = null
  }
  for (const [blockIndex, block] of (Array.isArray(content) ? content : []).entries()) {
    if (block.type === 'tool_result') {
      flush()
      entries.push(outputEntry(block, images, messageIndex, blockIndex))
      continue
    }
    const converted = convertBlock(block, images, `${messageIndex + 1}.${blockIndex + 1}`)
    if (converted.parts.length === 0) continue
    if (!group) group = { parts: [], notices: [] }
    group.parts.push(...converted.parts)
    group.notices.push(...converted.notices)
  }
  flush()
  return entries
}

function messageEntry(parts, notices) {
  return { items: [{ type: 'message', role: 'user', content: parts }], notices, kind: null }
}

function outputEntry(block, images, messageIndex, blockIndex) {
  const { output, notices } = toolResultOutput(block.content, images, messageIndex, blockIndex)
  return {
    items: [{ type: 'function_call_output', call_id: block.tool_use_id, output }],
    notices,
    kind: 'output',
    callId: block.tool_use_id,
  }
}

function toolResultOutput(content, images, messageIndex, blockIndex) {
  if (typeof content === 'string') return { output: content, notices: [] }
  const parts = []
  const notices = []
  for (const [index, block] of (Array.isArray(content) ? content : []).entries()) {
    if (!block || typeof block !== 'object') continue
    let converted
    if (block.type === 'tool_reference') {
      converted = textOf(`Tool loaded: ${block.tool_name}`)
    } else if (!['text', 'image', 'document'].includes(block.type)) {
      const notice = `[Block ${block.type} omitted]`
      converted = { parts: [{ type: 'input_text', text: notice }], notices: [notice] }
    } else {
      converted = convertBlock(block, images, `${messageIndex + 1}.${blockIndex + 1}.${index + 1}`)
    }
    if (parts.length && (block.type === 'tool_reference' || !['text', 'image', 'document'].includes(block.type))) {
      parts.push({ type: 'input_text', text: '\n' })
    }
    parts.push(...converted.parts)
    notices.push(...converted.notices)
    if (block.type === 'tool_reference' && index < content.length - 1 && ['text', 'image', 'document'].includes(content[index + 1]?.type)) {
      parts.push({ type: 'input_text', text: '\n' })
    }
  }
  if (parts.some((part) => part.type === 'input_image')) return { output: parts, notices }
  return { output: parts.map((part) => part.text).join(''), notices }
}

function assistantEntries(content) {
  if (typeof content === 'string') {
    return content.length > 0 ? [{ items: [{ role: 'assistant', content }], notices: [], kind: null }] : []
  }
  let text = ''
  const calls = []
  for (const block of Array.isArray(content) ? content : []) {
    if (block.type === 'text' && typeof block.text === 'string') text += block.text
    if (block.type === 'tool_use') {
      calls.push({
        items: [{ type: 'function_call', call_id: block.id, name: block.name, arguments: JSON.stringify(block.input ?? {}) }],
        notices: [],
        kind: 'call',
        callId: block.id,
      })
    }
  }
  const entries = text.length > 0 ? [{ items: [{ role: 'assistant', content: text }], notices: [], kind: null }] : []
  return entries.concat(calls)
}

// A user-side block becomes input parts (and the notices that say what was not sent). Thinking and tool_use are not user content.
function convertBlock(block, images, position) {
  if (block.type === 'text') return { parts: [{ type: 'input_text', text: typeof block.text === 'string' ? block.text : '' }], notices: [] }
  if (block.type === 'image') return convertImage(block, images)
  if (block.type === 'document') return convertDocument(block, position)
  return { parts: [], notices: [] }
}

function convertImage(block, images) {
  const source = block.source || {}
  if (images && source.type === 'url' && typeof source.url === 'string') {
    return { parts: [{ type: 'input_image', image_url: source.url }], notices: [] }
  }
  if (images && source.type === 'base64' && IMAGE_FORMATS.includes(source.media_type)) {
    return { parts: [{ type: 'input_image', image_url: `data:${source.media_type};base64,${source.data}` }], notices: [] }
  }
  const type = source.media_type || typeOfUrl(source.url, IMAGE_MIME_BY_EXTENSION) || 'unknown'
  // The format is the reason only for a model that receives images; without that capability no format would do.
  const reason = images ? 'only png, jpeg, gif and webp images reach this model' : 'this model does not receive images'
  const notice = `[aether-ext notice: an image of type ${type} was not sent: ${reason}.]`
  return { parts: [{ type: 'input_text', text: notice }], notices: [notice] }
}

function convertDocument(block, position) {
  const source = block.source || {}
  if (source.type === 'text') return textOf(typeof source.data === 'string' ? source.data : '')
  if (source.type === 'content') {
    if (typeof source.content === 'string') return textOf(source.content)
    if (Array.isArray(source.content) && source.content.every((part) => part && part.type === 'text' && typeof part.text === 'string')) return textOf(source.content.map((part) => part.text).join(''))
    const parts = []
    const notices = []
    for (const [index, part] of (Array.isArray(source.content) ? source.content : [source.content]).entries()) {
      if (part && part.type === 'text' && typeof part.text === 'string') {
        parts.push({ type: 'input_text', text: part.text })
      } else {
        const notice = `[aether-ext notice: part ${position}.${index + 1} of the document "${block.title || block.name || 'untitled'}" was not sent: only text documents reach this model.]`
        parts.push({ type: 'input_text', text: notice })
        notices.push(notice)
      }
    }
    return { parts, notices }
  }
  const name = block.title || block.name || 'untitled'
  const mediaType = source.media_type || typeOfUrl(source.url, DOCUMENT_MIME_BY_EXTENSION) || 'application/octet-stream'
  // The type of a text document is right for this model: when only its URL came, what is missing is its content.
  const onlyUrl = source.type === 'url' && TEXT_TYPE.test(mediaType)
  const reason = onlyUrl ? 'only its URL was given, without its content' : 'only text documents reach this model'
  const notice = `[aether-ext notice: the document "${name}" (${mediaType}) was not sent: ${reason}.]`
  return { parts: [{ type: 'input_text', text: notice }], notices: [notice] }
}

function textOf(text) {
  return { parts: [{ type: 'input_text', text }], notices: [] }
}

// The type that a table gives to the extension of a URL, or undefined.
function typeOfUrl(url, types) {
  const match = typeof url === 'string' ? /\.([a-z0-9]+)(?:[?#]|$)/i.exec(url) : null
  return match ? types.get(match[1].toLowerCase()) : undefined
}

// Decoder for the Responses event stream. Same feed/finish contract as createSseDecoder in protocol.mjs.
export function createResponsesDecoder(onEmit) {
  let buffer = ''
  let eventName = null
  let dataLines = []
  const outputs = new Map()
  const indexesById = new Map()
  const sequences = new Set()
  let nextOutput = 0
  let emittedText = ''
  let usage = null
  let terminal = false
  let failure = null

  function outputAt(index) {
    if (!outputs.has(index)) {
      outputs.set(index, { item: null, reasoning: false, type: null, claimed: false, parts: new Map(), nextPart: 0 })
    }
    return outputs.get(index)
  }

  function partAt(output, index) {
    if (!output.parts.has(index)) output.parts.set(index, { pending: '', sent: '', final: undefined })
    return output.parts.get(index)
  }

  function emitPart(index, part, final = part.final) {
    if (final !== undefined && !final.startsWith(part.sent)) {
      failure ||= 'the completed message differs from the streamed text'
      return
    }
    const remaining = final === undefined ? part.pending : final.slice(part.sent.length)
    part.pending = ''
    if (remaining) {
      onEmit({ kind: 'text', index, text: remaining })
      emittedText += remaining
      part.sent += remaining
    }
  }

  function flushOutput(index, output) {
    const { item } = output
    if (item) {
      if (item.type === 'message' && Array.isArray(item.content)) {
        item.content.forEach((part, i) => emitPart(index, partAt(output, i), partText(part)))
      } else if (item.type === 'function_call') {
        onEmit({ kind: 'tool', index, id: item.call_id, name: item.name })
        onEmit({ kind: 'input', index, json: item.arguments ?? '' })
      }
      return true
    }
    if (output.reasoning) return true
    while (output.parts.has(output.nextPart)) {
      const part = output.parts.get(output.nextPart)
      emitPart(index, part)
      if (part.final === undefined) break
      output.nextPart++
    }
    return false
  }

  function flushReady() {
    // An absent index or an unfinished visible item can still precede buffered text.
    while (outputs.has(nextOutput) && flushOutput(nextOutput, outputs.get(nextOutput))) nextOutput++
  }

  function take(index, item, added = false) {
    if (!validIndex(index) || !item || typeof item !== 'object') return
    if (item.id && indexesById.has(item.id) && indexesById.get(item.id) !== index) return
    const output = outputAt(index)
    if (output.item) return
    if (item.id) {
      indexesById.set(item.id, index)
      output.claimed = true
    }
    if (added) {
      output.type = item.type
      output.reasoning = item.type === 'reasoning'
    } else output.item = item
  }

  // An unknown terminal item completes the output at its own position only when nothing observed there says otherwise.
  function fits(index, item, lower, upper) {
    if (index < lower || index >= upper) return false
    const output = outputs.get(index)
    if (!output) return true
    if (output.item || output.claimed) return false
    if (output.type) return output.type === item.type
    return output.parts.size === 0 || item.type === 'message'
  }

  // The terminal frame may repeat or leave out streamed items. Each item goes to the index its id already has,
  // else to its own free position, else, when it has an id of its own, to the one free place the observed
  // outputs leave for it. False when the evidence settles no place, so nothing is guessed.
  function reconcile(items) {
    const seen = new Set()
    const entries = []
    items.forEach((item, position) => {
      if (!item || typeof item !== 'object' || (item.id && seen.has(item.id))) return
      if (item.id) seen.add(item.id)
      entries.push({ item, position, known: item.id && indexesById.has(item.id) ? indexesById.get(item.id) : null })
    })
    let upper = Infinity
    for (let i = entries.length - 1; i >= 0; i--) {
      entries[i].upper = upper
      if (entries[i].known !== null) upper = entries[i].known
    }
    const observed = [...outputs.keys()].sort((a, b) => a - b)
    let first = 0
    let lower = 0
    for (const entry of entries) {
      while (first < observed.length && observed[first] < lower) first++
      let index = entry.known
      if (index === null && fits(entry.position, entry.item, lower, entry.upper)) index = entry.position
      else if (index === null && entry.item.id) index = freeSlot(observed, first, lower, entry.upper)
      if (index === null || index < lower) return false
      take(index, entry.item)
      lower = index + 1
    }
    return true
  }

  function updatePart(type, event) {
    const index = event.output_index
    const contentIndex = event.content_index ?? 0
    if (!validIndex(index) || !validIndex(contentIndex) || index < nextOutput) return
    if (indexesById.has(event.item_id) && indexesById.get(event.item_id) !== index) return
    const isDelta = type.endsWith('.delta')
    const sequence = event.sequence_number
    if (isDelta && (typeof event.delta !== 'string' || !event.delta || sequences.has(sequence))) return
    const output = outputAt(index)
    if (output.item || output.reasoning) return
    if (event.item_id && !indexesById.has(event.item_id)) {
      indexesById.set(event.item_id, index)
      output.claimed = true
    }
    const part = partAt(output, contentIndex)
    if (part.final !== undefined) return
    if (isDelta) {
      if (Number.isInteger(sequence)) sequences.add(sequence)
      part.pending += event.delta
    } else {
      const text = type === 'response.content_part.done' ? partText(event.part) :
        type === 'response.refusal.done' ? event.refusal : event.text
      part.final = typeof text === 'string' ? text : part.sent + part.pending
    }
  }

  function handleEvent(name, data) {
    if (!data || data === '[DONE]') return
    let event
    try {
      event = JSON.parse(data)
      if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error()
    } catch {
      failure ||= 'the stream contained invalid JSON'
      return
    }
    const type = event.type || name
    const response = event.response || {}
    const status = type === 'response.completed' || type === 'response.done' ? response.status : undefined
    if (status === 'failed' || status === 'incomplete' || status === 'cancelled') {
      failure ||= failureMessage(`response.${status}`, event)
    } else if (type === 'response.failed' || type === 'response.incomplete' || type === 'response.cancelled' ||
        type === 'response.error' || type === 'error') {
      failure ||= failureMessage(type, event)
    }
    // A failure outranks a terminal frame already received.
    if (failure || terminal) return

    if (type === 'response.output_text.delta' || type === 'response.refusal.delta' ||
        type === 'response.output_text.done' || type === 'response.refusal.done' ||
        type === 'response.content_part.done') {
      updatePart(type, event)
    } else if (type === 'response.output_item.added' || type === 'response.output_item.done') {
      take(event.output_index, event.item, type === 'response.output_item.added')
    } else if (type === 'response.completed' || type === 'response.done') {
      terminal = true
      usage = response.usage || null
      if (Array.isArray(response.output) && !reconcile(response.output)) {
        failure ||= 'the completed response does not match the streamed items'
      }
      return
    }
    flushReady()
  }

  function feedLine(line) {
    const text = line.endsWith('\r') ? line.slice(0, -1) : line
    if (text === '') {
      if (dataLines.length > 0) handleEvent(eventName, dataLines.join('\n'))
      eventName = null
      dataLines = []
    } else if (text.startsWith('event:')) {
      eventName = fieldValue(text, 6)
    } else if (text.startsWith('data:')) {
      dataLines.push(fieldValue(text, 5))
    }
  }

  return {
    feed(text) {
      buffer += text
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        feedLine(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
      }
    },
    finish() {
      if (buffer) { feedLine(buffer); buffer = '' }
      if (dataLines.length) feedLine('')
      if (failure !== null) return { error: failure }
      if (!terminal) return { error: 'the stream ended before response.completed' }
      // Streamed text, or an announced message or call, without its completed item would be lost.
      for (const output of outputs.values()) {
        if (!output.item && (output.parts.size > 0 || output.type === 'message' || output.type === 'function_call')) {
          return { error: 'the completed response lacks an item the stream began' }
        }
      }
      const completed = [...outputs.entries()]
        .filter(([, output]) => output.item)
        .sort(([a], [b]) => a - b)
      const ordered = completed.map(([, output]) => output.item)
      const toolUses = []
      for (const item of ordered) {
        if (item.type !== 'function_call') continue
        let input
        try {
          input = parseArguments(item.arguments)
        } catch {
          return { error: `the arguments of the call ${item.name} are not JSON` }
        }
        toolUses.push({ name: item.name, input })
      }
      const stopReason = toolUses.length > 0 ? 'tool_use' : 'end_turn'
      const answer = ordered.filter((item) => item.type === 'message').map(messageText).join('')
      // The terminal frame resolves any gaps. Visit only observed indexes.
      for (const [index, output] of completed) {
        if (index >= nextOutput) flushOutput(index, output)
      }
      if (failure || answer !== emittedText) return { error: failure || 'the completed response differs from the streamed text' }
      const cached = (usage && usage.input_tokens_details && usage.input_tokens_details.cached_tokens) || 0
      const tokens = {
        input_tokens: ((usage && usage.input_tokens) || 0) - cached,
        cache_read_input_tokens: cached,
        cache_creation_input_tokens: 0,
        output_tokens: (usage && usage.output_tokens) || 0,
      }
      onEmit({ kind: 'stop', stopReason, usage: null })
      return { answer, toolUses, stopReason, usage: tokens, items: ordered }
    },
  }
}

function fieldValue(line, prefixLength) {
  const value = line.slice(prefixLength)
  return value.startsWith(' ') ? value.slice(1) : value
}

function parseArguments(text) {
  if (text === undefined || text === '') return {}
  return JSON.parse(text)
}

function validIndex(index) {
  return Number.isSafeInteger(index) && index >= 0
}

// The start of the one free run that the sorted observed indexes leave between lower and upper, or null when
// there is none or more than one: the place of a new item among the observed ones is never a guess.
// Visits only observed indexes, so sparse indexes cost nothing.
function freeSlot(observed, from, lower, upper) {
  let start = lower
  let found = null
  for (let i = from; i < observed.length && observed[i] < upper; i++) {
    if (observed[i] > start) {
      if (found !== null) return null
      found = start
    }
    start = observed[i] + 1
  }
  if (start < upper) {
    if (found !== null) return null
    found = start
  }
  return validIndex(found) ? found : null
}

function partText(part) {
  if (part?.type === 'output_text' && typeof part.text === 'string') return part.text
  if (part?.type === 'refusal' && typeof part.refusal === 'string') return part.refusal
  return ''
}

function messageText(item) {
  return Array.isArray(item.content) ? item.content.map(partText).join('') : ''
}

function failureMessage(type, event) {
  if (type === 'error' || type === 'response.error') return event.error?.message || event.message || 'error without detail'
  if (type === 'response.failed') {
    return (event.response && event.response.error && event.response.error.message) || 'response failed without detail'
  }
  if (type === 'response.cancelled') return 'response cancelled'
  const reason = event.response && event.response.incomplete_details && event.response.incomplete_details.reason
  return reason ? `response incomplete: ${reason}` : 'response incomplete'
}
