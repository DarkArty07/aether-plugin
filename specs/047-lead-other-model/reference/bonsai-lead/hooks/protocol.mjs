export const EFFORT_MAP = {
  low: 'low',
  medium: 'medium',
  high: 'xhigh',
  xhigh: 'xhigh',
  max: 'xhigh',
}

export function mapEffort(effort) {
  if (typeof effort === 'string' && Object.prototype.hasOwnProperty.call(EFFORT_MAP, effort)) {
    return EFFORT_MAP[effort]
  }
  return 'xhigh'
}

// Bonsai 2 corre sin proyector de visión: una imagen o un PDF en el historial haría fallar cada petición.
function mediaPlaceholder(type) {
  return type === 'document'
    ? '[Documento omitido: Bonsai 2 no lee archivos adjuntos. Pide su contenido como texto o delega su lectura.]'
    : '[Imagen omitida: Bonsai 2 no ve imágenes. Pide una descripción en texto o delega a un agente que pueda verla.]'
}

// Claude Code le dice al modelo cuál es; aquí el modelo es Bonsai, no el de la sesión.
const MODEL_LINE = /You are powered by the model named (.+?)\. The exact model ID is (\S+?)\.(?=\s|$|<)/g
export const BONSAI_MODEL_LINE =
  'You are powered by the model named Bonsai 2 27B, running locally on the owner\'s GPU with the AtomicChat adapter. The exact model ID is bonsai.'

export function fixModelLine(text) {
  return text.replace(MODEL_LINE, BONSAI_MODEL_LINE)
}

// tool_result admite texto o bloques; el servidor local solo entiende texto.
function toolResultContent(content) {
  if (!Array.isArray(content)) return typeof content === 'string' ? content : String(content ?? '')
  const out = []
  for (const c of content) {
    if (!c || typeof c !== 'object') continue
    if (c.type === 'text') out.push({ type: 'text', text: String(c.text ?? '') })
    else if (c.type === 'tool_reference') out.push({ type: 'text', text: `Herramienta cargada: ${c.tool_name}` })
    else if (c.type === 'image' || c.type === 'document') out.push({ type: 'text', text: mediaPlaceholder(c.type) })
    else out.push({ type: 'text', text: `[Bloque ${c.type} omitido]` })
  }
  return out.length > 0 ? out : ''
}

// llama-server responde 400 (exceed_context_size_error) cuando la petición no cabe en su ventana;
// el mismo texto puede llegar como evento de error dentro de la respuesta.
export function isContextExceeded(status, text) {
  return status !== 503 && /exceed_context_size|exceeds? the available context|context (size|length|window) (exceeded|is too)/i.test(String(text || ''))
}

// Herramientas MCP que ToolSearch ya cargó en esta conversación.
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

// Como Claude Code: las herramientas MCP quedan detrás de ToolSearch hasta que el modelo las carga.
export function selectTools(tools, messages) {
  const loaded = loadedToolNames(messages)
  return (Array.isArray(tools) ? tools : []).filter((t) => !t.mcp || loaded.has(t.name))
}

export function sanitizeMessages(messages, turnThinking = []) {
  if (!Array.isArray(messages)) return []
  const cleaned = messages.map((m) => {
    if (!Array.isArray(m.content)) {
      return { role: m.role, content: typeof m.content === 'string' ? fixModelLine(m.content) : m.content }
    }
    const blocks = []
    for (const b of m.content) {
      if (!b || typeof b !== 'object') continue
      if (b.type === 'text') {
        blocks.push({ type: 'text', text: fixModelLine(String(b.text ?? '')) })
      } else if (b.type === 'tool_use') {
        blocks.push({ type: 'tool_use', id: b.id, name: b.name, input: b.input ?? {} })
      } else if (b.type === 'tool_result') {
        const tr = { type: 'tool_result', tool_use_id: b.tool_use_id, content: toolResultContent(b.content) }
        if (b.is_error) tr.is_error = true
        blocks.push(tr)
      } else if (b.type === 'thinking' && typeof b.thinking === 'string') {
        blocks.push({ type: 'thinking', thinking: b.thinking })
      } else if (b.type === 'image' || b.type === 'document') {
        blocks.push({ type: 'text', text: mediaPlaceholder(b.type) })
      }
    }
    return { role: m.role, content: blocks.length > 0 ? blocks : [{ type: 'text', text: '' }] }
  })

  if (!Array.isArray(turnThinking) || turnThinking.length === 0) return cleaned

  // Un pensamiento por paso del turno actual: los últimos mensajes del asistente son esos pasos,
  // así que se alinean desde el final y no dependen de cómo vengan los mensajes del usuario.
  let t = turnThinking.length - 1
  for (let i = cleaned.length - 1; i >= 0 && t >= 0; i--) {
    if (cleaned[i].role !== 'assistant') continue
    const thought = turnThinking[t]
    t -= 1
    if (typeof thought === 'string' && thought.length > 0) {
      const blocks = cleaned[i].content
      if (Array.isArray(blocks) && !blocks.some((b) => b.type === 'thinking')) {
        cleaned[i] = { ...cleaned[i], content: [{ type: 'thinking', thinking: thought }, ...blocks] }
      }
    }
  }
  return cleaned
}

export function createSseDecoder(modelName, onEmit) {
  let buf = ''
  let eventType = null
  let dataLines = []
  const blocks = new Map()
  let stopReason = 'end_turn'
  let finished = false
  let streamError = null
  // Ids únicos aunque el servidor no mande uno: Anthropic los exige distintos al compactar o con /bonsai off.
  const idPrefix = `toolu_bonsai_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const usage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    model: modelName,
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
      streamError = (ev.error && ev.error.message) || ev.message || 'error sin detalle'
      return
    }
    if (t === 'message_start' && ev.message && ev.message.usage) {
      const u = ev.message.usage
      usage.input_tokens = u.input_tokens || 0
      usage.cache_read_input_tokens = u.cache_read_input_tokens || 0
      usage.cache_creation_input_tokens = u.cache_creation_input_tokens || 0
    } else if (t === 'content_block_start') {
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
      const idx = ev.index ?? 0
      const d = ev.delta || {}
      const b = blocks.get(idx)
      if (d.type === 'thinking_delta' && typeof d.thinking === 'string' && d.thinking.length > 0) {
        if (b) b.text += d.thinking
        onEmit({ kind: 'thinking', index: idx, text: d.thinking })
      } else if (d.type === 'text_delta' && typeof d.text === 'string' && d.text.length > 0) {
        if (b) b.text += d.text
        onEmit({ kind: 'text', index: idx, text: d.text })
      } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string' && d.partial_json.length > 0) {
        if (b) b.json += d.partial_json
        onEmit({ kind: 'input', index: idx, json: d.partial_json })
      }
    } else if (t === 'message_delta') {
      if (ev.delta && ev.delta.stop_reason) stopReason = ev.delta.stop_reason
      if (ev.usage && typeof ev.usage.output_tokens === 'number') {
        usage.output_tokens = ev.usage.output_tokens
      }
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
    if (dataLines.length > 0) {
      handleEvent(eventType, dataLines.join('\n'))
      eventType = null
      dataLines = []
    }
    const ordered = [...blocks.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
    const thinking = ordered.filter((b) => b.type === 'thinking').map((b) => b.text).join('')
    const answer = ordered.filter((b) => b.type === 'text').map((b) => b.text).join('')
    const toolUses = ordered
      .filter((b) => b.type === 'tool_use')
      .map((b) => {
        let parsed = {}
        try {
          parsed = b.json ? JSON.parse(b.json) : {}
        } catch {
          parsed = {}
        }
        return { name: b.name, input: parsed }
      })
    if (toolUses.length > 0 && stopReason === 'end_turn') stopReason = 'tool_use'
    if (streamError) return { error: streamError, answer, thinking, toolUses, stopReason, usage }
    onEmit({ kind: 'stop', stopReason, usage })
    return { answer, thinking, toolUses, stopReason, usage }
  }

  return { feed, finish }
}
