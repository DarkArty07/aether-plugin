// Continuity of the opaque state of the model: the encrypted reasoning items, the messages with their phase and
// the function calls that the model returned on a turn, kept in memory only and handed back to the model on the
// next request when the history it sees is exactly the one the turn was produced on.
//
// Pure: no I/O, no logs, no network. Its only import is normalizeToolInput, which is pure too.
import { normalizeToolInput } from './tool-input.mjs'

const HIDDEN_BLOCKS = new Set(['thinking', 'redacted_thinking'])
const EPHEMERAL_KEYS = new Set(['cache_control'])

// The value with its object keys sorted and the ephemeral keys left out, so that equal data gives equal text.
function stable(value) {
  if (Array.isArray(value)) return value.map(stable)
  if (value === null || typeof value !== 'object') return value
  const out = {}
  for (const key of Object.keys(value).sort()) {
    if (!EPHEMERAL_KEYS.has(key)) out[key] = stable(value[key])
  }
  return out
}

// One visible row of the history: role and content, without the hidden thinking blocks.
function rowKey(message) {
  const content = Array.isArray(message.content)
    ? message.content.filter((block) => !HIDDEN_BLOCKS.has(block?.type))
    : message.content
  return JSON.stringify(stable({ role: message.role, content }))
}

// The exact canonical representation of the visible rows of a history.
export function fingerprint(messages) {
  return JSON.stringify(messages.map(rowKey))
}

function newNode() {
  return { children: new Map() }
}

// The rows of a history form a trie: a node is one prefix, shared by every history that starts with it. A turn
// keeps only its node, so no history is copied per turn.
function grow(node, key) {
  let next = node.children.get(key)
  if (next === undefined) {
    next = newNode()
    node.children.set(key, next)
  }
  return next
}

function lookup(node, key) {
  return node.children.get(key) ?? null
}

function textOf(message) {
  if (typeof message.content === 'string') return message.content
  if (!Array.isArray(message.content)) return ''
  return message.content
    .filter((block) => block?.type === 'text')
    .map((block) => block.text)
    .join('')
}

function visibleCalls(message) {
  if (!Array.isArray(message.content)) return []
  return message.content
    .filter((block) => block?.type === 'tool_use')
    .map((block) => ({ id: block.id, name: block.name, input: block.input }))
}

// The comparable form of a call's arguments: the form the host receives after normalizeToolInput.
function argsKey(name, input) {
  return String(JSON.stringify(stable(normalizeToolInput(name, input))))
}

// The stored arguments are the text the model wrote; an unreadable text never matches.
function storedArgsKey(name, args) {
  let input
  try {
    input = typeof args === 'string' ? JSON.parse(args) : args
  } catch {
    return null
  }
  return argsKey(name, input)
}

function storedCalls(items) {
  return items
    .filter((item) => item?.type === 'function_call')
    .map((item) => ({ id: item.call_id, name: item.name, key: storedArgsKey(item.name, item.arguments) }))
}

function storedText(items) {
  return items
    .filter((item) => item?.type === 'message')
    .flatMap((item) => (Array.isArray(item.content) ? item.content : []))
    .filter((part) => part?.type === 'output_text')
    .map((part) => part.text)
    .join('')
}

// The tool_result ids answered by the user rows that follow an assistant message, before the next one.
function answeredIds(messages, index) {
  const ids = new Set()
  for (let i = index + 1; i < messages.length && messages[i].role !== 'assistant'; i++) {
    if (messages[i].role !== 'user' || !Array.isArray(messages[i].content)) continue
    for (const block of messages[i].content) {
      if (block?.type === 'tool_result') ids.add(block.tool_use_id)
    }
  }
  return ids
}

function sameCalls(stored, visible) {
  if (stored.length !== visible.length) return false
  return stored.every((call, i) => call.id === visible[i].id
    && call.name === visible[i].name
    && call.key !== null
    && call.key === argsKey(visible[i].name, visible[i].input))
}

function findTurn(turns, messages, index) {
  const message = messages[index]
  const calls = visibleCalls(message)
  const text = textOf(message)
  const answered = answeredIds(messages, index)
  return turns.find((turn) => turn.text === text
    && sameCalls(turn.calls, calls)
    && turn.callIds.every((id) => answered.has(id)))
}

export function createContinuity() {
  let bound = null
  let root = newNode()
  // prefix node -> the turns that were produced right after that prefix
  let byNode = new Map()

  function forget() {
    root = newNode()
    byNode = new Map()
  }

  return {
    // The first call only fixes the model and the origin; a later change of either clears everything.
    bind({ model, origin }) {
      if (bound !== null && (bound.model !== model || bound.origin !== origin)) forget()
      bound = { model, origin }
    },

    record(messages, items) {
      let node = root
      for (const message of messages) node = grow(node, rowKey(message))
      const calls = storedCalls(items)
      const turn = {
        callIds: calls.map((call) => call.id),
        calls,
        text: storedText(items),
        items,
      }
      const list = byNode.get(node) ?? []
      list.push(turn)
      byNode.set(node, list)
    },

    match(messages) {
      const matched = []
      const used = new Set()
      let node = root
      for (let index = 0; index < messages.length; index++) {
        if (node !== null && messages[index].role === 'assistant') {
          const turns = byNode.get(node)
          const turn = turns && findTurn(turns, messages, index)
          if (turn) {
            matched.push({ index, items: turn.items })
            used.add(turn)
          }
        }
        if (node !== null) node = lookup(node, rowKey(messages[index]))
      }
      // A turn that matched no assistant message of this history is dropped for good.
      const kept = new Map()
      for (const [prefix, turns] of byNode) {
        const list = turns.filter((turn) => used.has(turn))
        if (list.length > 0) kept.set(prefix, list)
      }
      byNode = kept
      if (byNode.size === 0) root = newNode()
      return matched
    },

    clear() {
      forget()
    },
  }
}
